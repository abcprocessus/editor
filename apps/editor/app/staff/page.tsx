import { existsSync } from 'node:fs'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { StaffHandoff } from '@/components/staff-handoff'
import { StaffOpenConfig } from '@/components/staff-open-config'
import { equipmentPackageById } from '@/lib/equipment-packages'
import { CONTACT_CHANNEL_LABELS_RU } from '@/lib/offer-contact'
import {
  formatOfferDateRu,
  maskEmail,
  maskPhone,
  readOffers,
  type StoredOffer,
} from '@/lib/offer-inbox'
import { formatByn, kpPdfPath, recomputeOfferPriceByn } from '@/lib/offer-kp'
import { buildOfferSpec } from '@/lib/offer-spec'
import { STAFF_COOKIE, staffAuthStatus } from '@/lib/staff-auth'
import { readHandoffReceipts } from '@/lib/stroypilot-connector'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Технический режим — заявки',
  robots: { index: false, follow: false },
}

/** KP-consistent price for the table: server recompute when possible, else the client's number. */
function tablePriceByn(offer: StoredOffer): number {
  return recomputeOfferPriceByn(offer.config)?.priceByn ?? offer.priceByn
}

const CELL = 'border-border/60 border-b px-3 py-2 align-top'
const HEAD_CELL = 'border-border border-b px-3 py-2 text-left font-semibold'

/**
 * «Технический режим» — internal RU page for employees: the offers inbox as a
 * table (newest first, phones masked), a server-rendered specification for the
 * offer selected via `?offer=<id>`, CSV export, and a jump into the full
 * editor with the client's configuration.
 */
export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ offer?: string }>
}) {
  const authStatus = staffAuthStatus((await cookies()).get(STAFF_COOKIE)?.value)
  if (authStatus === 'unauthorized') redirect('/staff/login')
  if (authStatus === 'unconfigured') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <p className="max-w-md rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-amber-700 text-sm dark:text-amber-400">
          Доступ не настроен: на сервере не задан STAFF_PASSWORD.
        </p>
      </div>
    )
  }

  const { offer: selectedId } = await searchParams
  const offers = await readOffers()
  const handoffReceipts = await readHandoffReceipts()
  const selected = offers.find((offer) => offer.id === selectedId) ?? null
  const selectedSpec = selected ? buildOfferSpec(selected.config, selected.priceByn) : null

  return (
    <div className="min-h-screen bg-background px-4 py-6 text-foreground sm:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-semibold text-xl">Технический режим — заявки</h1>
            <p className="text-muted-foreground text-sm">
              Входящие заявки конфигуратора: спецификация, КП и переход в редактор.
            </p>
          </div>
          <nav className="flex items-center gap-2 text-sm">
            <Link
              className="rounded-md border border-border px-3 py-1.5 hover:bg-accent/40"
              href="/"
            >
              Редактор
            </Link>
            <Link
              className="rounded-md border border-border px-3 py-1.5 hover:bg-accent/40"
              href="/client"
            >
              Клиентский режим
            </Link>
          </nav>
        </header>

        <p
          className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2.5 text-amber-700 text-sm dark:text-amber-400"
          data-testid="staff-banner"
        >
          Внутренняя страница. В production доступ по паролю (STAFF_PASSWORD).
        </p>

        {offers.length === 0 ? (
          <p className="rounded-lg border border-border px-4 py-6 text-center text-muted-foreground text-sm">
            Заявок пока нет — файл offers/offers.jsonl пуст.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm" data-testid="staff-offers-table">
              <thead>
                <tr className="bg-accent/30">
                  <th className={HEAD_CELL}>№</th>
                  <th className={HEAD_CELL}>Дата</th>
                  <th className={HEAD_CELL}>Имя</th>
                  <th className={HEAD_CELL}>Контакты</th>
                  <th className={HEAD_CELL}>Город</th>
                  <th className={HEAD_CELL}>Мод./окон</th>
                  <th className={HEAD_CELL}>Комплектация</th>
                  <th className={HEAD_CELL}>Цена, BYN</th>
                  <th className={HEAD_CELL}>CRM</th>
                  <th className={HEAD_CELL}>Действия</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((offer) => {
                  const isSelected = offer.id === selected?.id
                  const kpExists = existsSync(kpPdfPath(offer.id))
                  return (
                    <tr className={cn(isSelected && 'bg-accent/40')} key={offer.id}>
                      <td className={cn(CELL, 'font-mono text-xs')}>{offer.id.slice(0, 8)}</td>
                      <td className={cn(CELL, 'whitespace-nowrap')}>
                        {formatOfferDateRu(offer.receivedAt)}
                      </td>
                      <td className={CELL}>{offer.contact.name}</td>
                      <td className={cn(CELL, 'whitespace-nowrap font-mono text-xs')}>
                        <span className="block">{maskPhone(offer.contact.phone)}</span>
                        {offer.contact.email && (
                          <span className="block text-muted-foreground">
                            {maskEmail(offer.contact.email)}
                          </span>
                        )}
                        {offer.contact.channel && (
                          <span className="block font-sans text-muted-foreground">
                            {CONTACT_CHANNEL_LABELS_RU[offer.contact.channel]}
                          </span>
                        )}
                      </td>
                      <td className={cn(CELL, 'whitespace-nowrap')}>{offer.contact.city ?? '—'}</td>
                      <td className={cn(CELL, 'whitespace-nowrap')}>
                        {offer.config.modules.length} / {offer.config.openings.length}
                      </td>
                      <td className={CELL}>{equipmentPackageById(offer.config.package).title}</td>
                      <td className={cn(CELL, 'whitespace-nowrap font-semibold')}>
                        {formatByn(tablePriceByn(offer))}
                      </td>
                      <td className={CELL}>
                        <StaffHandoff
                          initialQuoteNumber={handoffReceipts.get(offer.id)?.quoteNumber ?? null}
                          offerId={offer.id}
                          shortId={offer.id.slice(0, 8)}
                        />
                      </td>
                      <td className={CELL}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <Link
                            className="whitespace-nowrap font-medium text-primary underline-offset-2 hover:underline"
                            href={`/staff?offer=${offer.id}`}
                          >
                            Спецификация
                          </Link>
                          {kpExists ? (
                            <a
                              className="whitespace-nowrap font-medium text-primary underline-offset-2 hover:underline"
                              href={`/api/offers/${offer.id}/kp`}
                              rel="noreferrer"
                              target="_blank"
                            >
                              КП PDF
                            </a>
                          ) : (
                            <span className="whitespace-nowrap text-muted-foreground">КП нет</span>
                          )}
                          <StaffOpenConfig config={offer.config} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {selected && selectedSpec && (
          <section
            className="rounded-lg border border-border p-4"
            data-testid="staff-spec"
            id="spec"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-lg">
                  Спецификация — заявка {selected.id.slice(0, 8)}
                </h2>
                <p className="text-muted-foreground text-sm">
                  {formatOfferDateRu(selected.receivedAt)} · {selected.contact.name} ·{' '}
                  {maskPhone(selected.contact.phone)}
                  {selected.contact.email && ` · ${maskEmail(selected.contact.email)}`}
                  {selected.contact.city && ` · ${selected.contact.city}`}
                  {selected.contact.channel &&
                    ` · связь: ${CONTACT_CHANNEL_LABELS_RU[selected.contact.channel]}`}
                </p>
                {selected.contact.comment && (
                  <p className="mt-1 max-w-2xl text-muted-foreground text-sm">
                    Комментарий: {selected.contact.comment}
                  </p>
                )}
              </div>
              <a
                className="rounded-md border border-border bg-background px-3 py-1.5 font-medium text-sm hover:bg-accent/40"
                data-testid="staff-spec-csv"
                download
                href={`/api/offers/${selected.id}/spec`}
              >
                Скачать CSV
              </a>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-accent/30">
                    <th className={HEAD_CELL}>№</th>
                    <th className={HEAD_CELL}>Раздел</th>
                    <th className={HEAD_CELL}>Наименование</th>
                    <th className={HEAD_CELL}>Характеристики</th>
                    <th className={cn(HEAD_CELL, 'text-right')}>Цена, BYN</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedSpec.rows.map((row, index) => (
                    <tr key={`${row.section}-${row.name}`}>
                      <td className={CELL}>{index + 1}</td>
                      <td className={CELL}>{row.section}</td>
                      <td className={CELL}>{row.name}</td>
                      <td className={CELL}>{row.details}</td>
                      <td className={cn(CELL, 'text-right font-mono')}>
                        {row.priceByn === null ? '—' : formatByn(row.priceByn)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {selectedSpec.areaM2 !== null && (
                    <tr>
                      <td className={cn(CELL, 'text-right')} colSpan={4}>
                        Площадь
                      </td>
                      <td className={cn(CELL, 'text-right font-mono')}>
                        {String(selectedSpec.areaM2).replace('.', ',')} м²
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className={cn(CELL, 'text-right font-semibold')} colSpan={4}>
                      Итого
                    </td>
                    <td className={cn(CELL, 'text-right font-mono font-semibold')}>
                      {formatByn(selectedSpec.totalByn)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {selectedSpec.recomputed && selectedSpec.totalByn !== selected.priceByn && (
              <p className="mt-2 text-muted-foreground text-xs">
                Итог пересчитан по составу конфигурации; в заявке клиента было{' '}
                {formatByn(selected.priceByn)} BYN.
              </p>
            )}
            {!selectedSpec.recomputed && (
              <p className="mt-2 text-muted-foreground text-xs">
                Итог из заявки клиента — в конфиге нет размеров модулей, пересчёт невозможен.
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
