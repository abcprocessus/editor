import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { STAFF_COOKIE, staffAuthStatus } from '@/lib/staff-auth'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Технический режим — вход',
  robots: { index: false, follow: false },
}

/** Password-only login form for the staff surface. Plain HTML form — no JS. */
export default async function StaffLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const { error } = await searchParams
  const status = staffAuthStatus((await cookies()).get(STAFF_COOKIE)?.value)
  if (status === 'open' || status === 'authorized') redirect('/staff')

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div className="w-full max-w-sm rounded-lg border border-border p-6">
        <h1 className="font-semibold text-lg">Технический режим</h1>
        <p className="mt-1 text-muted-foreground text-sm">
          Внутренняя страница для сотрудников — введите пароль доступа.
        </p>
        {status === 'unconfigured' ? (
          <p
            className="mt-4 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-amber-700 text-sm dark:text-amber-400"
            data-testid="staff-login-unconfigured"
          >
            Доступ не настроен: на сервере не задан STAFF_PASSWORD.
          </p>
        ) : (
          <form action="/api/staff/login" className="mt-4 flex flex-col gap-3" method="post">
            <input
              className="rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
              data-testid="staff-login-password"
              name="password"
              placeholder="Пароль"
              required
              type="password"
            />
            {error === 'wrong' && (
              <p className="text-destructive text-sm" data-testid="staff-login-error">
                Неверный пароль.
              </p>
            )}
            <button
              className="rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground text-sm hover:opacity-90"
              data-testid="staff-login-submit"
              type="submit"
            >
              Войти
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
