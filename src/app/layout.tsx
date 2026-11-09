import type { Metadata } from 'next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import { getSession } from '@/server/session'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'Sentinel: portfolio risk, measured in the open', template: '%s | Sentinel' },
  description: 'A portfolio risk management and analytics engine: exposure, concentration, drawdown, limits and alerts. Simulation; not advice.',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession().catch(() => null)
  const theme = s?.user.theme && s.user.theme !== 'system' ? s.user.theme : undefined
  return (
    <html lang={s?.user.locale ?? 'en'} data-theme={theme} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="bg-bg text-ink antialiased">
        <a href="#main" className="skip">Skip to content</a>
        {children}
      </body>
    </html>
  )
}
