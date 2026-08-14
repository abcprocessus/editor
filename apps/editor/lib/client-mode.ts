'use client'

import {
  type AnyNode,
  type AnyNodeId,
  getLibraryMaterialIdFromRef,
  runAsSingleSceneHistoryStep,
  toLibraryMaterialRef,
  useScene,
  type WallNode,
} from '@pascal-app/core'
import { useViewer } from '@pascal-app/editor'
import { create } from 'zustand'
import type { BaseModel } from './base-models'
import { insertModule } from './module-factory'
import { listPocModules, retirePocModules } from './poc-config'

/**
 * Client-mode ("LEGO") state — the customer-facing configurator shell.
 * Deliberately tiny: which panel is open + the size preset applied to NEW
 * modules. Everything about the house itself lives in the scene graph.
 */

export type ClientPanelId = 'size' | 'modules' | 'layout' | 'facade' | 'equipment'

export type ModuleSizePresetId = '6x3' | '6x24' | '12x24'

export const MODULE_SIZE_PRESETS: Record<
  ModuleSizePresetId,
  { label: string; hint: string; width: number; length: number }
> = {
  '6x3': { label: '6 × 3 м', hint: '18 м² — базовый модуль', width: 6, length: 3 },
  '6x24': { label: '6 × 2,4 м', hint: '14,4 м² — 20-футовый контейнер', width: 6, length: 2.4 },
  '12x24': { label: '12 × 2,4 м', hint: '28,8 м² — 40-футовый контейнер', width: 12, length: 2.4 },
}

type ClientModeState = {
  activePanel: ClientPanelId | null
  sizePreset: ModuleSizePresetId
  setActivePanel: (panel: ClientPanelId | null) => void
  togglePanel: (panel: ClientPanelId) => void
  setSizePreset: (preset: ModuleSizePresetId) => void
}

export const useClientMode = create<ClientModeState>((set) => ({
  activePanel: null,
  sizePreset: '6x3',
  setActivePanel: (activePanel) => set({ activePanel }),
  togglePanel: (panel) =>
    set((state) => ({ activePanel: state.activePanel === panel ? null : panel })),
  setSizePreset: (sizePreset) => set({ sizePreset }),
}))

/**
 * Add a module of the currently selected size preset. If the house already
 * has an agreed facade color, the new module's walls inherit it — "LEGO"
 * consistency: one добавленный кубик не ломает внешний вид.
 */
export function addClientModule(): boolean {
  const facadeColorId = currentFacadeColorId(useScene.getState().nodes)
  const preset = MODULE_SIZE_PRESETS[useClientMode.getState().sizePreset]
  const wallIds = insertModule({ width: preset.width, length: preset.length })
  if (!wallIds || wallIds.length === 0) return false
  if (facadeColorId) {
    const ref = toLibraryMaterialRef(facadeColorId)
    const nodes = useScene.getState().nodes
    const updates = wallIds
      .map((id) => nodes[id])
      .filter(isModuleWall)
      .map((wall) => ({
        id: wall.id as AnyNodeId,
        data: { slots: { ...(wall.slots ?? {}), exterior: ref } } as Partial<AnyNode>,
      }))
    if (updates.length > 0) useScene.getState().updateNodes(updates)
  }
  // `insertModule` leaves the new walls selected (an editor affordance);
  // client mode has no selection UI, and the selected tint would read as a
  // differently-colored module.
  useViewer.getState().resetSelection()
  return true
}

/**
 * Replace the scene's modules with a base model from the catalog. Existing
 * modules (normally none — the chooser only shows on an empty scene) are
 * retired first; non-module junk from technical mode is left alone and never
 * counted, the client derives price/area strictly from `metadata.moduleId`
 * nodes.
 */
export function buildClientBaseModel(model: BaseModel): void {
  retirePocModules(listPocModules(useScene.getState().nodes).map((module) => module.id))
  for (const module of model.modules) {
    insertModule({ origin: module.origin, width: module.size[0], length: module.size[1] })
  }
  useViewer.getState().resetSelection()
}

/** Remove one module — walls, hosted windows/doors, and its slab/ceiling. */
export function removeClientModule(moduleId: string): void {
  retirePocModules([moduleId])
  useViewer.getState().resetSelection()
}

/**
 * Facade palette — flat-color presets from the core material library. The
 * swatch hex mirrors each preset's `previewColor` so the button matches the
 * rendered wall.
 */
export const FACADE_COLORS = [
  { materialId: 'preset-white', label: 'Белый', hex: '#e9e9e9' },
  { materialId: 'preset-midgrey', label: 'Серый', hex: '#8b8a86' },
  { materialId: 'preset-charcoal', label: 'Графит', hex: '#4e5257' },
  { materialId: 'preset-terracotta', label: 'Терракота', hex: '#c86f4c' },
] as const

function isModuleWall(node: AnyNode | undefined): node is WallNode {
  if (node?.type !== 'wall') return false
  const metadata = node.metadata
  const moduleId =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).moduleId
      : undefined
  return typeof moduleId === 'string' && moduleId.length > 0
}

/**
 * Paint the exterior face of every module wall with a library material —
 * writes `node.slots.exterior`, the same slot the editor's paint tool uses,
 * so the viewer's material resolver picks it up directly. Walls between
 * adjacent modules also carry the ref, but their faces are hidden inside the
 * joint, so visually only the facade changes.
 */
export function applyFacadeColor(materialId: string): void {
  const ref = toLibraryMaterialRef(materialId)
  const scene = useScene.getState()
  const updates = Object.values(scene.nodes)
    .filter(isModuleWall)
    .map((wall) => ({
      id: wall.id as AnyNodeId,
      data: {
        slots: { ...(wall.slots ?? {}), exterior: ref },
      } as Partial<AnyNode>,
    }))
  if (updates.length === 0) return
  runAsSingleSceneHistoryStep(useScene, () => {
    useScene.getState().updateNodes(updates)
  })
}

/**
 * The facade color currently on the module walls, if they agree on one of the
 * palette entries — drives the active-swatch highlight and survives reloads
 * (the source of truth is the scene, not UI state).
 */
export function currentFacadeColorId(nodes: Record<AnyNodeId, AnyNode>): string | null {
  let found: string | null = null
  for (const node of Object.values(nodes)) {
    if (!isModuleWall(node)) continue
    const materialId = getLibraryMaterialIdFromRef(node.slots?.exterior) ?? null
    if (found === null) found = materialId
    else if (found !== materialId) return null
  }
  return found
}

/** Total living area, m² — sum of actual module footprints (centerline rects). */
export function clientAreaM2(nodes: Record<AnyNodeId, AnyNode>): number {
  const total = listPocModules(nodes).reduce((sum, module) => sum + module.areaM2, 0)
  return Math.round(total * 10) / 10
}
