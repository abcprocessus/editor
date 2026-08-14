import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import { Suspense } from 'react'
import { ClientMode } from '@/components/client-mode'

// «Structure & Light» body face — self-hosted by next/font at build time (no
// runtime CDN); `.client-theme` reads the variable with a system fallback.
const inter = Inter({
  subsets: ['latin', 'cyrillic'],
  variable: '--font-inter',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Конфигуратор дома',
  description: 'Соберите свой модульный дом: размер, модули, внешний вид — и получите предложение.',
}

export default function ClientPage() {
  return (
    <div className={inter.variable}>
      <Suspense fallback={null}>
        <ClientMode />
      </Suspense>
    </div>
  )
}
