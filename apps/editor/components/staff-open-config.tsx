'use client'

import {
  initSpaceDetectionSync,
  initSpatialGridSync,
  spatialGridManager,
  useScene,
} from '@pascal-app/core'
import {
  applySceneGraphToEditor,
  loadSceneFromLocalStorage,
  saveSceneToLocalStorage,
  useEditor,
} from '@pascal-app/editor'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { applyPocConfig, type PocConfig } from '@/lib/poc-config'

/**
 * «Открыть конфигурацию» — rebuilds the offer's house in the shared
 * localStorage scene and jumps to the full editor at `/`.
 *
 * The editor runtime (spatial grid + space detection) is spun up only for the
 * duration of the click: `insertModule` needs the grid for wall insertion,
 * and space detection must bake the auto slab/ceiling into the saved graph —
 * the editor at `/` deliberately does NOT re-run detection on a scene that
 * merely loaded. Both syncs run synchronously inside store updates, so by the
 * time `applyPocConfig` returns the graph is complete and safe to save.
 */
export function StaffOpenConfig({ config }: { config: PocConfig }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  const handleOpen = () => {
    const stopSpatialGrid = initSpatialGridSync()
    const stopSpaceDetection = initSpaceDetectionSync(useScene, useEditor)
    try {
      // Start from the shared scene (the same graph `/` and `/client` work
      // on) so non-module content survives; `applyPocConfig` replaces the
      // modules and re-attaches the offer's windows.
      applySceneGraphToEditor(loadSceneFromLocalStorage())
      applyPocConfig(config)
      const { nodes, rootNodeIds, collections, materials, installedPlugins } = useScene.getState()
      saveSceneToLocalStorage({
        nodes,
        rootNodeIds: rootNodeIds as string[],
        collections,
        materials,
        installedPlugins,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось открыть конфигурацию')
      return
    } finally {
      stopSpaceDetection?.()
      stopSpatialGrid()
      spatialGridManager.clear()
    }
    router.push('/')
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        className="whitespace-nowrap rounded-md border border-border bg-background px-2.5 py-1 font-medium text-xs transition-colors hover:bg-accent/40"
        data-testid="staff-open-config"
        onClick={handleOpen}
        type="button"
      >
        Открыть конфигурацию
      </button>
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  )
}
