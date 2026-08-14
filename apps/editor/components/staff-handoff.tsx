'use client'

import { useState } from 'react'

type HandoffResponse = {
  already?: boolean
  receipt?: { quoteNumber?: unknown }
  details?: unknown
}

/**
 * «CRM» cell on `/staff` — hand the offer off to StroyPilot.
 *
 * Already-handed-off offers render the CRM estimate number instead of the
 * button (the server passes `initialQuoteNumber` from offers/handoffs.jsonl).
 * The confirm step is inline DOM (not `window.confirm`) so it is testable and
 * consistent across browsers. A 409 from the API still carries the stored
 * receipt — the cell settles on the estimate number either way.
 */
export function StaffHandoff({
  offerId,
  shortId,
  initialQuoteNumber,
}: {
  offerId: string
  shortId: string
  initialQuoteNumber: string | null
}) {
  const [quoteNumber, setQuoteNumber] = useState<string | null>(initialQuoteNumber)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (quoteNumber) {
    return (
      <span className="whitespace-nowrap font-medium text-sm" data-testid="staff-handoff-quote">
        Смета {quoteNumber}
      </span>
    )
  }

  const handleConfirm = async () => {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/offers/${offerId}/handoff`, { method: 'POST' })
      const data = (await response.json().catch(() => ({}))) as HandoffResponse
      // 201 = handed off now, 409 = was handed off earlier — both carry the receipt.
      if ((response.status === 201 || response.status === 409) && data.receipt) {
        setQuoteNumber(
          typeof data.receipt.quoteNumber === 'string' ? data.receipt.quoteNumber : '—',
        )
        return
      }
      setError(typeof data.details === 'string' ? data.details : `ошибка ${response.status}`)
    } catch {
      setError('нет связи с сервером')
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {confirming ? (
        <div className="flex flex-col gap-1.5" data-testid="staff-handoff-confirm">
          <span className="whitespace-nowrap text-xs">Передать заявку №{shortId} в CRM?</span>
          <div className="flex items-center gap-1.5">
            <button
              className="whitespace-nowrap rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground text-xs transition-colors hover:bg-primary/90 disabled:opacity-50"
              data-testid="staff-handoff-yes"
              disabled={busy}
              onClick={handleConfirm}
              type="button"
            >
              {busy ? 'Передаём…' : 'Да, передать'}
            </button>
            <button
              className="whitespace-nowrap rounded-md border border-border px-2.5 py-1 font-medium text-xs transition-colors hover:bg-accent/40 disabled:opacity-50"
              disabled={busy}
              onClick={() => setConfirming(false)}
              type="button"
            >
              Отмена
            </button>
          </div>
        </div>
      ) : (
        <button
          className="whitespace-nowrap rounded-md border border-border bg-background px-2.5 py-1 font-medium text-xs transition-colors hover:bg-accent/40"
          data-testid="staff-handoff-button"
          onClick={() => setConfirming(true)}
          type="button"
        >
          Передать в СтройПилот
        </button>
      )}
      {error && <p className="max-w-52 text-[11px] text-red-400">{error}</p>}
    </div>
  )
}
