import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ClientMode } from '@/components/client-mode'

export const metadata: Metadata = {
  title: 'Конфигуратор дома',
  description: 'Соберите свой модульный дом: размер, модули, внешний вид — и получите предложение.',
}

export default function ClientPage() {
  return (
    <Suspense fallback={null}>
      <ClientMode />
    </Suspense>
  )
}
