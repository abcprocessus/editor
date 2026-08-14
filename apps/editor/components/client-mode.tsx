'use client'

// Node registry bootstrap is loaded once at the root via `<ClientBootstrap>`
// in `app/layout.tsx` — no per-page side-effect import here.
import {
  initSpaceDetectionSync,
  initSpatialGridSync,
  sceneRegistry,
  spatialGridManager,
  useScene,
} from '@pascal-app/core'
import {
  applySceneGraphToEditor,
  loadSceneFromLocalStorage,
  saveSceneToLocalStorage,
  useEditor,
} from '@pascal-app/editor'
import { Viewer } from '@pascal-app/viewer'
import { OrbitControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { Boxes, Check, LayoutGrid, Minus, Package, Paintbrush, Plus, Ruler, X } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { type FormEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Vector3 } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { BASE_MODELS, type BaseModel, windowPriceByn } from '@/lib/base-models'
import {
  applyCatalogPrices,
  catalogPricesSyncedAt,
  catalogPricesVersion,
  subscribeCatalogPrices,
} from '@/lib/catalog-prices'
import {
  addClientModule,
  addClientWindow,
  applyEquipmentPackage,
  applyFacadeColor,
  buildClientBaseModel,
  type ClientPanelId,
  clientAreaM2,
  currentFacadeColorId,
  FACADE_COLORS,
  listClientWindows,
  MODULE_SIZE_PRESETS,
  type ModuleSizePresetId,
  moduleWallBySide,
  removeClientModule,
  removeClientWindow,
  setClientWindowPositionX,
  useClientMode,
  WALL_SIDE_LABELS,
  WALL_SIDE_ORDER,
} from '@/lib/client-mode'
import { EQUIPMENT_PACKAGES } from '@/lib/equipment-packages'
import {
  CONTACT_CHANNEL_LABELS_RU,
  CONTACT_CHANNELS,
  type ContactChannel,
} from '@/lib/offer-contact'
import {
  currentEquipmentPackageId,
  derivePocConfig,
  listPocModules,
  type PocWallSide,
  pocStats,
} from '@/lib/poc-config'
import { cn } from '@/lib/utils'

const AUTOSAVE_DEBOUNCE_MS = 800

/**
 * Re-render on catalog price changes (the once-per-load `/api/catalog` fetch).
 * The returned version also invalidates `useMemo(pocStats)` caches — prices
 * live outside the scene store, so `nodes` alone can't see them change.
 */
function useCatalogPricesVersion(): number {
  return useSyncExternalStore(subscribeCatalogPrices, catalogPricesVersion, catalogPricesVersion)
}

/** ISO sync timestamp → «дд.мм.гггг» for the offer summary. */
function formatSyncDateRu(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`
}

function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
}

function pluralRu(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/**
 * `?disable=postFx` is read at post-processing module load, so it only takes
 * full effect on a page load; mirroring it into the live prop keeps the flag
 * honest across client-side navigations.
 */
function isLightPreviewQuery(searchParams: URLSearchParams): boolean {
  const disable = searchParams.get('disable') ?? ''
  return disable.split(',').some((part) => part.trim() === 'postFx')
}

/**
 * Orbit/zoom for client mode. The editor injects its own camera controls into
 * `<Viewer>`; a bare viewer has only a static camera looking down −Z, so
 * without this rig the house sits off-screen and the canvas reads as empty.
 * Auto-frames the module bounds whenever the footprint changes (add/remove
 * module), preserving the user's current orbit direction.
 */
function ClientCameraRig() {
  const controlsRef = useRef<OrbitControlsImpl | null>(null)
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  const nodes = useScene((s) => s.nodes)

  const frame = useMemo(() => {
    const modules = listPocModules(nodes)
    if (modules.length === 0) return null
    let minX = Number.POSITIVE_INFINITY
    let minZ = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxZ = Number.NEGATIVE_INFINITY
    for (const module of modules) {
      minX = Math.min(minX, module.rect.minX)
      maxX = Math.max(maxX, module.rect.maxX)
      minZ = Math.min(minZ, module.rect.minZ)
      maxZ = Math.max(maxZ, module.rect.maxZ)
    }
    return {
      centerX: (minX + maxX) / 2,
      centerZ: (minZ + maxZ) / 2,
      sizeM: Math.max(maxX - minX, maxZ - minZ),
    }
  }, [nodes])

  const frameKey = frame
    ? `${frame.centerX.toFixed(2)}|${frame.centerZ.toFixed(2)}|${frame.sizeM.toFixed(2)}`
    : 'empty'

  // biome-ignore lint/correctness/useExhaustiveDependencies: frameKey is the memoized frame's identity — reframe only when the footprint actually changes.
  useEffect(() => {
    const target = frame ? new Vector3(frame.centerX, 1.2, frame.centerZ) : new Vector3(0, 1.2, 0)
    const distance = frame ? Math.min(90, Math.max(14, frame.sizeM * 1.9)) : 20
    const controls = controlsRef.current
    const currentOffset = controls ? camera.position.clone().sub(controls.target) : null
    const direction =
      currentOffset && currentOffset.lengthSq() > 0.01
        ? currentOffset.normalize()
        : new Vector3(1, 0.75, 1).normalize()
    camera.position.copy(target.clone().add(direction.multiplyScalar(distance)))
    if (controls) {
      controls.target.copy(target)
      controls.update()
    } else {
      camera.lookAt(target)
    }
    invalidate()
  }, [frameKey, camera, invalidate])

  return (
    <OrbitControls
      enableDamping={false}
      enablePan={false}
      makeDefault
      maxDistance={140}
      maxPolarAngle={Math.PI * 0.49}
      minDistance={5}
      ref={controlsRef}
    />
  )
}

const PANEL_BUTTONS: { id: ClientPanelId; label: string; icon: typeof Ruler }[] = [
  { id: 'size', label: 'Размер', icon: Ruler },
  { id: 'modules', label: 'Модули', icon: Boxes },
  { id: 'layout', label: 'Планировка', icon: LayoutGrid },
  { id: 'facade', label: 'Внешний вид', icon: Paintbrush },
  { id: 'equipment', label: 'Комплектация', icon: Package },
]

const PANEL_TITLES: Record<ClientPanelId, string> = {
  size: 'Размер модуля',
  modules: 'Модули',
  layout: 'Планировка',
  facade: 'Внешний вид',
  equipment: 'Комплектация',
}

/**
 * CLIENT MODE — «LEGO, а не CAD». Full-viewport 3D of the customer's house
 * (the same localStorage scene the technical editor at `/` works on) with no
 * editor chrome: a summary bar, five big configurator buttons, and simple
 * panels on top of a plain `<Viewer>`. Orbit/zoom come from the viewer's own
 * camera; `selectionManager="custom"` with no children means clicks select
 * nothing.
 */
export function ClientMode() {
  const searchParams = useSearchParams()
  const lightPreview = isLightPreviewQuery(searchParams)
  const [loaded, setLoaded] = useState(false)
  const [offerOpen, setOfferOpen] = useState(false)
  const [startedFromScratch, setStartedFromScratch] = useState(false)

  // The editor runtime the `<Editor>` component would normally own: spatial
  // grid (wall insertion queries it) + space detection (auto slab/ceiling for
  // closed wall loops). Mounted before the scene loads, same as `<Editor>`.
  useEffect(() => {
    const unsubscribeSpatialGrid = initSpatialGridSync()
    const unsubscribeSpaceDetection = initSpaceDetectionSync(useScene, useEditor)
    return () => {
      unsubscribeSpatialGrid()
      unsubscribeSpaceDetection?.()
      spatialGridManager.clear()
    }
  }, [])

  // POC debug handle — scripted E2E checks peek at the registered scene
  // groups. Dev-only; stripped from production bundles.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    ;(window as unknown as Record<string, unknown>).__clientDebug = { sceneRegistry, useScene }
  }, [])

  // Load the shared localStorage scene (the technical editor's autosave), then
  // keep writing changes back so both modes stay on the same house.
  useEffect(() => {
    applySceneGraphToEditor(loadSceneFromLocalStorage())
    setLoaded(true)
  }, [])

  // Mirrored StroyPilot prices — fetched once per page load; on any failure
  // the registry keeps its fallback constants and the configurator still works.
  useEffect(() => {
    let cancelled = false
    fetch('/api/catalog')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { syncedAt?: unknown; items?: unknown } | null) => {
        if (cancelled || !data) return
        if (typeof data.syncedAt !== 'string' || !Array.isArray(data.items)) return
        applyCatalogPrices(
          data.items.filter(
            (item): item is { code: string; salePriceByn: number } =>
              typeof item === 'object' &&
              item !== null &&
              typeof (item as { code?: unknown }).code === 'string' &&
              typeof (item as { salePriceByn?: unknown }).salePriceByn === 'number',
          ),
          data.syncedAt,
        )
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!loaded) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = useScene.subscribe((state, previous) => {
      if (
        state.nodes === previous.nodes &&
        state.materials === previous.materials &&
        state.collections === previous.collections
      ) {
        return
      }
      clearTimeout(timer)
      timer = setTimeout(() => {
        const { nodes, rootNodeIds, collections, materials, installedPlugins } = useScene.getState()
        saveSceneToLocalStorage({
          nodes,
          rootNodeIds: rootNodeIds as string[],
          collections,
          materials,
          installedPlugins,
        })
      }, AUTOSAVE_DEBOUNCE_MS)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [loaded])

  const nodes = useScene((s) => s.nodes)
  const priceVersion = useCatalogPricesVersion()
  // biome-ignore lint/correctness/useExhaustiveDependencies: priceVersion invalidates the price part of pocStats — prices live outside the scene store.
  const stats = useMemo(() => pocStats(nodes), [nodes, priceVersion])
  const areaM2 = useMemo(() => clientAreaM2(nodes), [nodes])
  const activePanel = useClientMode((s) => s.activePanel)
  const togglePanel = useClientMode((s) => s.togglePanel)
  const setActivePanel = useClientMode((s) => s.setActivePanel)

  return (
    <div className="client-theme relative h-screen w-screen overflow-hidden bg-background text-foreground">
      <div className="absolute inset-0">
        {loaded && (
          <Viewer
            defaultRender={{ shading: 'solid' }}
            disablePostFx={lightPreview}
            selectionManager="custom"
          >
            <ClientCameraRig />
          </Viewer>
        )}
      </div>

      <div className="pointer-events-none absolute top-3 right-3 left-3 z-40 flex items-start justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 shadow-sm">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-primary" />
          <span className="font-bold text-[13px] tracking-[0.08em]">МОДУЛЬ ДОМ</span>
        </div>
        <Link
          className="pointer-events-auto rounded-lg border border-border bg-card px-3 py-2 font-medium text-muted-foreground text-xs shadow-sm transition-colors hover:text-foreground"
          href="/"
        >
          Режим специалиста
        </Link>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {activePanel && <ClientPanel onClose={() => setActivePanel(null)} panel={activePanel} />}

        <div className="pointer-events-auto flex w-full max-w-xl justify-center">
          <div className="grid w-full grid-cols-5 gap-1 rounded-xl border border-border bg-card p-1.5 shadow-sm sm:w-auto">
            {PANEL_BUTTONS.map(({ id, label, icon: Icon }) => (
              <button
                className={cn(
                  'flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 transition-colors sm:px-3.5',
                  activePanel === id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
                data-testid={`client-tab-${id}`}
                key={id}
                onClick={() => togglePanel(id)}
                type="button"
              >
                <Icon className="h-5 w-5" />
                <span className="font-medium text-[10px] leading-tight sm:text-xs">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
          <div className="min-w-0" data-testid="client-summary">
            <p className="text-muted-foreground text-xs">
              Ваш дом:{' '}
              <span className="text-foreground">
                {formatNumber(areaM2)} м² · {stats.modules}{' '}
                {pluralRu(stats.modules, 'модуль', 'модуля', 'модулей')}
              </span>
            </p>
            <p className="whitespace-nowrap font-bold text-base">
              от {stats.priceByn.toLocaleString('ru-RU')} BYN
            </p>
          </div>
          <button
            className="rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground text-sm shadow-sm transition-colors hover:bg-primary/90"
            data-testid="client-offer"
            onClick={() => setOfferOpen(true)}
            type="button"
          >
            Получить предложение
          </button>
        </div>
      </div>

      {loaded && stats.modules === 0 && !startedFromScratch && (
        <ModelChooser onStartFromScratch={() => setStartedFromScratch(true)} />
      )}

      {offerOpen && <OfferModal onClose={() => setOfferOpen(false)} />}
    </div>
  )
}

/** Schematic plan footprint of a base model — scaled CSS blocks, no 3D. */
function ModelSchematic({ model }: { model: BaseModel }) {
  const boxW = 128
  const boxH = 72
  let minX = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const module of model.modules) {
    minX = Math.min(minX, module.origin[0])
    maxX = Math.max(maxX, module.origin[0] + module.size[0])
    minZ = Math.min(minZ, module.origin[1])
    maxZ = Math.max(maxZ, module.origin[1] + module.size[1])
  }
  const scale = Math.min(boxW / (maxX - minX), boxH / (maxZ - minZ))
  const offsetX = (boxW - (maxX - minX) * scale) / 2
  const offsetZ = (boxH - (maxZ - minZ) * scale) / 2
  return (
    <div className="relative shrink-0" style={{ width: boxW, height: boxH }}>
      {model.modules.map((module) => (
        <div
          className="absolute rounded-[3px] border border-primary/60 bg-primary/15"
          key={`${module.origin[0]}:${module.origin[1]}`}
          style={{
            left: offsetX + (module.origin[0] - minX) * scale,
            top: offsetZ + (module.origin[1] - minZ) * scale,
            width: module.size[0] * scale,
            height: module.size[1] * scale,
          }}
        />
      ))}
    </div>
  )
}

/**
 * Start screen on an empty scene: pick a base model (built via
 * `insertModule`) or «Начать с нуля» to stay with the blank canvas.
 */
function ModelChooser({ onStartFromScratch }: { onStartFromScratch: () => void }) {
  return (
    <div className="absolute inset-0 z-50 overflow-y-auto bg-background">
      <div className="absolute top-3 left-3 flex items-center gap-2 px-1.5 py-2 sm:top-5 sm:left-5">
        <span className="h-2.5 w-2.5 rounded-[3px] bg-primary" />
        <span className="font-bold text-[13px] tracking-[0.08em]">МОДУЛЬ ДОМ</span>
      </div>
      <div
        className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-4 py-14 sm:px-8"
        data-testid="client-model-chooser"
      >
        <h1 className="text-center font-bold text-2xl tracking-tight sm:text-3xl">
          Выберите ваш дом
        </h1>
        <p className="mt-2 max-w-md text-center text-muted-foreground text-sm">
          Готовая модель — это отправная точка: её можно будет менять как угодно.
        </p>
        <div className="mt-8 grid w-full gap-4 sm:grid-cols-3">
          {BASE_MODELS.map((model) => (
            <div
              className="flex flex-col rounded-xl border border-border bg-card p-4 shadow-sm"
              key={model.id}
            >
              <div className="flex h-24 items-center justify-center rounded-lg bg-muted">
                <ModelSchematic model={model} />
              </div>
              <p className="mt-3 font-semibold text-base">{model.title}</p>
              <p className="mt-0.5 text-muted-foreground text-xs">{model.subtitle}</p>
              <p className="mt-2 font-semibold text-primary text-sm">
                от {model.priceFromByn.toLocaleString('ru-RU')} BYN
              </p>
              <button
                className="mt-3 rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground text-sm shadow-sm transition-colors hover:bg-primary/90"
                data-testid={`client-model-${model.id}`}
                onClick={() => buildClientBaseModel(model)}
                type="button"
              >
                Собрать этот
              </button>
            </div>
          ))}
        </div>
        <button
          className="mt-6 font-medium text-muted-foreground text-sm underline-offset-4 transition-colors hover:text-foreground hover:underline"
          data-testid="client-model-scratch"
          onClick={onStartFromScratch}
          type="button"
        >
          Начать с нуля
        </button>
      </div>
    </div>
  )
}

function ClientPanel({ panel, onClose }: { panel: ClientPanelId; onClose: () => void }) {
  return (
    <div className="pointer-events-auto w-full max-w-xl rounded-xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-border border-b px-4 py-3">
        <h2 className="font-semibold text-sm">{PANEL_TITLES[panel]}</h2>
        <button
          aria-label="Закрыть"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onClose}
          type="button"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="max-h-[40vh] overflow-y-auto p-4">
        {panel === 'modules' && <ModulesPanel />}
        {panel === 'size' && <SizePanel />}
        {panel === 'facade' && <FacadePanel />}
        {panel === 'layout' && <LayoutPanel />}
        {panel === 'equipment' && <EquipmentPanel />}
      </div>
    </div>
  )
}

function ModulesPanel() {
  const nodes = useScene((s) => s.nodes)
  const modules = useMemo(() => listPocModules(nodes), [nodes])
  const sizePreset = useClientMode((s) => s.sizePreset)
  const preset = MODULE_SIZE_PRESETS[sizePreset]

  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-xs">
        Модулей: <span className="font-semibold text-foreground">{modules.length}</span>
      </p>
      {modules.map((module, index) => (
        <div
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2.5"
          key={module.id}
        >
          <div className="min-w-0">
            <p className="font-medium text-sm">
              Модуль {formatNumber(module.widthM)}×{formatNumber(module.lengthM)}
            </p>
            <p className="text-muted-foreground text-xs">
              №{index + 1} · {formatNumber(module.areaM2)} м²
            </p>
          </div>
          <button
            aria-label={`Убрать модуль ${index + 1}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
            data-testid={`client-module-remove-${index}`}
            onClick={() => removeClientModule(module.id)}
            type="button"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      ))}
      <button
        className="flex items-center justify-center gap-2 rounded-lg border border-border border-dashed px-3 py-3 font-medium text-sm transition-colors hover:bg-accent/40"
        data-testid="client-module-add"
        onClick={() => addClientModule()}
        type="button"
      >
        <Plus className="h-4 w-4" />
        Добавить модуль ({preset.label})
      </button>
    </div>
  )
}

function SizePanel() {
  const sizePreset = useClientMode((s) => s.sizePreset)
  const setSizePreset = useClientMode((s) => s.setSizePreset)

  return (
    <div className="flex flex-col gap-2">
      {(Object.keys(MODULE_SIZE_PRESETS) as ModuleSizePresetId[]).map((id) => {
        const preset = MODULE_SIZE_PRESETS[id]
        const active = sizePreset === id
        return (
          <button
            className={cn(
              'flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors',
              active ? 'border-primary bg-accent' : 'border-border bg-card hover:bg-accent/40',
            )}
            data-testid={`client-size-${id}`}
            key={id}
            onClick={() => setSizePreset(id)}
            type="button"
          >
            <div>
              <p className="font-medium text-sm">{preset.label}</p>
              <p className="text-muted-foreground text-xs">{preset.hint}</p>
            </div>
            <span
              className={cn(
                'h-4 w-4 shrink-0 rounded-full border-2',
                active ? 'border-primary bg-primary' : 'border-border',
              )}
            />
          </button>
        )
      })}
      <p className="mt-1 text-muted-foreground text-xs">
        Размер применяется к новым модулям. Изменение размера уже добавленных модулей — скоро.
      </p>
    </div>
  )
}

/**
 * «Планировка» — for now the windows step: pick a module, pick a compass
 * side, add the preset window; each window row gets a live position slider
 * and a remove button. Interior layout items stay stubbed below.
 */
function LayoutPanel() {
  const nodes = useScene((s) => s.nodes)
  const modules = useMemo(() => listPocModules(nodes), [nodes])
  const [pickedModuleId, setPickedModuleId] = useState<string | null>(null)
  const [side, setSide] = useState<PocWallSide>('north')

  // Fall back to the first module when nothing (or a removed module) is picked.
  const moduleId =
    pickedModuleId && modules.some((module) => module.id === pickedModuleId)
      ? pickedModuleId
      : (modules[0]?.id ?? null)
  const moduleIndex = modules.findIndex((module) => module.id === moduleId)
  const windows = useMemo(
    () => (moduleId ? listClientWindows(nodes, moduleId) : []),
    [nodes, moduleId],
  )
  const sideHasWall = useMemo(
    () => (moduleId ? moduleWallBySide(nodes, moduleId).has(side) : false),
    [nodes, moduleId, side],
  )

  if (!moduleId) {
    return (
      <p className="text-muted-foreground text-sm">
        Сначала добавьте модуль — окна ставятся на его стены.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
          Модуль
        </p>
        <div className="flex flex-wrap gap-1.5">
          {modules.map((module, index) => (
            <button
              className={cn(
                'rounded-lg border px-3 py-1.5 text-sm transition-colors',
                module.id === moduleId
                  ? 'border-primary bg-accent font-medium'
                  : 'border-border hover:bg-accent/40',
              )}
              data-testid={`client-window-module-${index}`}
              key={module.id}
              onClick={() => setPickedModuleId(module.id)}
              type="button"
            >
              №{index + 1} · {formatNumber(module.widthM)}×{formatNumber(module.lengthM)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-1.5 font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
          Стена
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {WALL_SIDE_ORDER.map((wallSide) => (
            <button
              className={cn(
                'rounded-lg border px-1 py-1.5 text-xs transition-colors sm:text-sm',
                wallSide === side
                  ? 'border-primary bg-accent font-medium'
                  : 'border-border hover:bg-accent/40',
              )}
              data-testid={`client-window-side-${wallSide}`}
              key={wallSide}
              onClick={() => setSide(wallSide)}
              type="button"
            >
              {WALL_SIDE_LABELS[wallSide]}
            </button>
          ))}
        </div>
      </div>

      <button
        className="flex items-center justify-center gap-2 rounded-lg border border-border border-dashed px-3 py-2.5 font-medium text-sm transition-colors hover:bg-accent/40 disabled:opacity-50"
        data-testid="client-window-add"
        disabled={!sideHasWall}
        onClick={() => addClientWindow(moduleId, side)}
        type="button"
      >
        <Plus className="h-4 w-4" />
        Окно · {WALL_SIDE_LABELS[side].toLowerCase()} (+{windowPriceByn()} BYN)
      </button>

      {windows.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            Окна модуля №{moduleIndex + 1}
          </p>
          {windows.map((window, index) => (
            <div
              className="rounded-lg border border-border bg-background px-3 py-2.5"
              key={window.id}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium text-sm">
                  Окно {index + 1} — {WALL_SIDE_LABELS[window.side].toLowerCase()}
                </p>
                <button
                  aria-label={`Убрать окно ${index + 1}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
                  data-testid={`client-window-remove-${index}`}
                  onClick={() => removeClientWindow(window.id)}
                  type="button"
                >
                  <Minus className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="w-14 shrink-0 text-muted-foreground text-xs">
                  {formatNumber(Math.round(window.positionX * 10) / 10)} м
                </span>
                <input
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-accent accent-primary"
                  data-testid={`client-window-slider-${index}`}
                  max={window.wallRunM}
                  min={0}
                  onChange={(event) =>
                    setClientWindowPositionX(window.id, Number(event.target.value))
                  }
                  step={0.05}
                  type="range"
                  value={window.positionX}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <StubPanel rows={['Санузел', 'Кухонный блок', 'Межкомнатная перегородка']} />
    </div>
  )
}

function FacadePanel() {
  const nodes = useScene((s) => s.nodes)
  const activeColorId = useMemo(() => currentFacadeColorId(nodes), [nodes])
  const hasModules = useMemo(() => listPocModules(nodes).length > 0, [nodes])

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-4 gap-2">
        {FACADE_COLORS.map((color) => (
          <button
            className={cn(
              'flex flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors',
              activeColorId === color.materialId
                ? 'border-primary bg-accent'
                : 'border-border hover:bg-accent/40',
            )}
            data-testid={`client-facade-${color.materialId}`}
            key={color.materialId}
            onClick={() => applyFacadeColor(color.materialId)}
            type="button"
          >
            <span
              className="h-10 w-10 rounded-full border border-black/10"
              style={{ backgroundColor: color.hex }}
            />
            <span className="text-xs">{color.label}</span>
          </button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        {hasModules
          ? 'Цвет наносится на наружные стены всех модулей.'
          : 'Сначала добавьте модуль — цвет наносится на наружные стены.'}
      </p>
    </div>
  )
}

/**
 * «Комплектация» — radio cards over the equipment packages. The delta shows
 * what the package adds for the CURRENT footprint (pricePerM2 × area); the
 * selection is stamped into the module walls' metadata, so it persists with
 * the scene and feeds both the price bar and the offer config.
 */
function EquipmentPanel() {
  const nodes = useScene((s) => s.nodes)
  const areaM2 = useMemo(() => clientAreaM2(nodes), [nodes])
  const activeId = useMemo(() => currentEquipmentPackageId(nodes), [nodes])
  const hasModules = useMemo(() => listPocModules(nodes).length > 0, [nodes])

  return (
    <div className="flex flex-col gap-2">
      {EQUIPMENT_PACKAGES.map((pkg) => {
        const active = pkg.id === activeId
        const deltaByn = Math.round(pkg.pricePerM2 * areaM2)
        return (
          <button
            className={cn(
              'flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-50',
              active ? 'border-primary bg-accent' : 'border-border bg-card hover:bg-accent/40',
            )}
            data-testid={`client-package-${pkg.id}`}
            disabled={!hasModules}
            key={pkg.id}
            onClick={() => applyEquipmentPackage(pkg.id)}
            type="button"
          >
            <div className="min-w-0">
              <p className="font-medium text-sm">
                {pkg.title}
                <span className="ml-2 whitespace-nowrap font-semibold text-xs">
                  {deltaByn > 0
                    ? `+${deltaByn.toLocaleString('ru-RU')} BYN`
                    : 'входит в базовую цену'}
                </span>
              </p>
              <p className="mt-0.5 text-muted-foreground text-xs">{pkg.description}</p>
            </div>
            <span
              className={cn(
                'h-4 w-4 shrink-0 rounded-full border-2',
                active ? 'border-primary bg-primary' : 'border-border',
              )}
            />
          </button>
        )
      })}
      {!hasModules && (
        <p className="text-muted-foreground text-xs">
          Сначала добавьте модуль — комплектация считается от площади дома.
        </p>
      )}
    </div>
  )
}

/**
 * «Получить предложение» — contact form + config capture. A valid submit
 * POSTs the offer to `/api/offers`; if the network or server fails, the same
 * payload falls back to the original local JSON download so the lead is never
 * lost, and the success state shows either way.
 */
function OfferModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState('')
  const [channel, setChannel] = useState<ContactChannel>('call')
  const [comment, setComment] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ id: string | null; kpUrl: string | null } | null>(null)
  const nodes = useScene((s) => s.nodes)
  const priceVersion = useCatalogPricesVersion()
  // biome-ignore lint/correctness/useExhaustiveDependencies: priceVersion invalidates the price part of pocStats — prices live outside the scene store.
  const stats = useMemo(() => pocStats(nodes), [nodes, priceVersion])
  const areaM2 = useMemo(() => clientAreaM2(nodes), [nodes])
  const pricesSyncedAt = catalogPricesSyncedAt()

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!(name.trim() && phone.trim() && agreed) || sending) return
    const nodes = useScene.getState().nodes
    const offer = {
      contact: {
        name: name.trim(),
        phone: phone.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(city.trim() ? { city: city.trim() } : {}),
        channel,
        ...(comment.trim() ? { comment: comment.trim().slice(0, 500) } : {}),
      },
      config: derivePocConfig(nodes),
      priceByn: pocStats(nodes).priceByn,
    }
    setSending(true)
    try {
      const response = await fetch('/api/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(offer),
      })
      if (!response.ok) throw new Error(`offers API responded ${response.status}`)
      const data = (await response.json()) as { id?: unknown; kpUrl?: unknown }
      setDone({
        id: typeof data.id === 'string' ? data.id : null,
        kpUrl: typeof data.kpUrl === 'string' ? data.kpUrl : null,
      })
    } catch {
      const blob = new Blob([JSON.stringify(offer, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `offer-${Date.now()}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      setDone({ id: null, kpUrl: null })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
      <div
        className={cn(
          'my-auto w-full rounded-xl border border-border bg-card p-5 shadow-lg sm:p-6',
          done ? 'max-w-sm' : 'max-w-sm sm:max-w-2xl',
        )}
      >
        {done ? (
          <div className="py-2 text-center" data-testid="client-offer-done">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100">
              <Check className="h-7 w-7 text-green-600" />
            </div>
            <h2 className="mt-4 font-bold text-xl">Заявка отправлена!</h2>
            <p className="mt-2 text-muted-foreground text-sm">
              Мы свяжемся с вами для уточнения деталей.
            </p>
            {done.id && (
              <p className="mt-1 text-muted-foreground text-xs" data-testid="client-offer-id">
                Заявка №{done.id.slice(0, 8)}
              </p>
            )}
            {done.kpUrl && (
              <a
                className="mt-5 block w-full rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground text-sm shadow-sm transition-colors hover:bg-primary/90"
                data-testid="client-offer-kp"
                href={done.kpUrl}
                rel="noreferrer"
                target="_blank"
              >
                Скачать КП (PDF)
              </a>
            )}
            <button
              className="mt-3 w-full rounded-lg border border-border px-4 py-2.5 font-medium text-muted-foreground text-sm transition-colors hover:bg-accent/40 hover:text-foreground"
              onClick={onClose}
              type="button"
            >
              Закрыть
            </button>
          </div>
        ) : (
          <>
            <h2 className="font-bold text-xl tracking-tight">Получить предложение</h2>
            <p className="mt-1 text-muted-foreground text-sm">
              Менеджер получит вашу конфигурацию и подготовит точный расчёт.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-[240px_1fr]">
              <div className="h-fit rounded-lg border border-border bg-background p-4">
                <p className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                  Ваша конфигурация
                </p>
                <p className="mt-2 text-sm">{formatNumber(areaM2)} м²</p>
                <p className="mt-0.5 text-sm">
                  {stats.modules} {pluralRu(stats.modules, 'модуль', 'модуля', 'модулей')}
                </p>
                <div className="mt-3 border-border border-t pt-3">
                  <p className="text-muted-foreground text-xs">Итоговая стоимость</p>
                  <p className="font-bold text-lg text-primary">
                    от {stats.priceByn.toLocaleString('ru-RU')} BYN
                  </p>
                  {pricesSyncedAt && (
                    <p
                      className="mt-1 text-[11px] text-muted-foreground"
                      data-testid="client-offer-prices-date"
                    >
                      Цены от {formatSyncDateRu(pricesSyncedAt)}
                    </p>
                  )}
                </div>
              </div>
              <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                    Имя
                  </span>
                  <input
                    className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none transition-colors focus:border-primary"
                    data-testid="client-offer-name"
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Как к вам обращаться"
                    required
                    type="text"
                    value={name}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                    Телефон
                  </span>
                  <input
                    className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none transition-colors focus:border-primary"
                    data-testid="client-offer-phone"
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+375 __ ___-__-__"
                    required
                    type="tel"
                    value={phone}
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                      Email <span className="normal-case">(необязательно)</span>
                    </span>
                    <input
                      className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none transition-colors focus:border-primary"
                      data-testid="client-offer-email"
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      type="email"
                      value={email}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                      Город <span className="normal-case">(необязательно)</span>
                    </span>
                    <input
                      className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none transition-colors focus:border-primary"
                      data-testid="client-offer-city"
                      onChange={(event) => setCity(event.target.value)}
                      placeholder="Минск"
                      type="text"
                      value={city}
                    />
                  </label>
                </div>
                <fieldset className="flex flex-col gap-1.5">
                  <legend className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                    Способ связи
                  </legend>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {CONTACT_CHANNELS.map((id) => (
                      <label
                        className={cn(
                          'cursor-pointer rounded-lg border px-3 py-1.5 text-sm transition-colors',
                          channel === id
                            ? 'border-primary bg-accent font-medium'
                            : 'border-border hover:bg-accent/40',
                        )}
                        key={id}
                      >
                        <input
                          checked={channel === id}
                          className="sr-only"
                          data-testid={`client-offer-channel-${id}`}
                          name="contact-channel"
                          onChange={() => setChannel(id)}
                          type="radio"
                          value={id}
                        />
                        {CONTACT_CHANNEL_LABELS_RU[id]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                    Комментарий <span className="normal-case">(необязательно)</span>
                  </span>
                  <textarea
                    className="min-h-16 resize-y rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none transition-colors focus:border-primary"
                    data-testid="client-offer-comment"
                    maxLength={500}
                    onChange={(event) => setComment(event.target.value)}
                    placeholder="Пожелания к дому, участок, сроки…"
                    rows={3}
                    value={comment}
                  />
                </label>
                <label className="flex items-start gap-2 text-muted-foreground text-xs">
                  <input
                    checked={agreed}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                    data-testid="client-offer-consent"
                    onChange={(event) => setAgreed(event.target.checked)}
                    required
                    type="checkbox"
                  />
                  <span>Согласен на обработку персональных данных для подготовки расчёта.</span>
                </label>
                <button
                  className="rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground text-sm shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-60"
                  data-testid="client-offer-submit"
                  disabled={sending}
                  type="submit"
                >
                  {sending ? 'Отправляем…' : 'Получить КП'}
                </button>
                <button
                  className="rounded-lg px-4 py-1.5 font-medium text-muted-foreground text-sm transition-colors hover:text-foreground"
                  onClick={onClose}
                  type="button"
                >
                  Отмена
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function StubPanel({ rows }: { rows: string[] }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="w-fit rounded-full bg-accent px-2.5 py-1 font-medium text-muted-foreground text-xs">
        В разработке
      </span>
      {rows.map((row) => (
        <div
          aria-disabled
          className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2.5 opacity-50"
          key={row}
        >
          <span className="text-sm">{row}</span>
          <span className="text-muted-foreground text-xs">скоро</span>
        </div>
      ))}
    </div>
  )
}
