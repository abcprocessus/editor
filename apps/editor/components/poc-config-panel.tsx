'use client'

import { useScene } from '@pascal-app/core'
import { ChevronDown, ChevronUp, Download, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { applyPocConfig, derivePocConfig, type PocConfig, pocStats } from '@/lib/poc-config'

/**
 * POC configuration panel — bottom-right overlay. Live module/window counts
 * with the demo price, plus config JSON export ("Скачать JSON") and import
 * ("Загрузить JSON", replaces the current modules).
 */
export function PocConfigPanel() {
  const [open, setOpen] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const nodes = useScene((s) => s.nodes)
  const stats = useMemo(() => pocStats(nodes), [nodes])

  const handleDownload = () => {
    const config = derivePocConfig(useScene.getState().nodes)
    const blob = new Blob([JSON.stringify(config)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'module-config.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as PocConfig
      applyPocConfig(parsed)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось загрузить файл')
    }
  }

  return (
    <div className="pointer-events-auto w-56 rounded-lg border border-border bg-background/90 text-xs shadow-xl backdrop-blur">
      <button
        className="flex w-full items-center justify-between px-3 py-2 font-semibold hover:bg-accent/40"
        onClick={() => setOpen((v) => !v)}
        type="button"
      >
        <span>Конфигурация</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-border/60 border-t px-3 py-2">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Модулей:</span>
            <span className="font-mono tabular-nums" data-testid="poc-modules">
              {stats.modules}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Окон:</span>
            <span className="font-mono tabular-nums" data-testid="poc-windows">
              {stats.windows}
            </span>
          </div>
          <div className="flex items-center justify-between font-semibold">
            <span>Цена:</span>
            <span className="font-mono tabular-nums" data-testid="poc-price">
              {stats.priceByn.toLocaleString('ru-RU')} BYN
            </span>
          </div>
          <div className="mt-1 flex gap-2">
            <button
              className="flex flex-1 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 py-1.5 font-medium hover:bg-accent/40"
              onClick={handleDownload}
              type="button"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать JSON
            </button>
            <button
              className="flex flex-1 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 py-1.5 font-medium hover:bg-accent/40"
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              <Upload className="h-3.5 w-3.5" />
              Загрузить JSON
            </button>
          </div>
          <input
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void handleFile(file)
            }}
            ref={fileInputRef}
            type="file"
          />
          {error && <p className="text-[11px] text-red-400">{error}</p>}
        </div>
      )}
    </div>
  )
}
