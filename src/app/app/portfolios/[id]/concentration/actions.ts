'use server'
import { AppError } from '@/server/errors'
import { whatIfPortfolio } from '@/server/analysis'
import { userPrincipal } from '@/server/principal'
import { isRedirect } from '@/app/_lib'
import { requireViewer } from '@/server/session'

type Result = Awaited<ReturnType<typeof whatIfPortfolio>>
export interface WhatIfState { error?: string; result?: Result }

export async function whatIfAction(_p: WhatIfState, fd: FormData): Promise<WhatIfState> {
  try {
    const v = await requireViewer()
    const p = userPrincipal(v.user, v.ws.id, v.ws.role)
    const kind = String(fd.get('kind') ?? 'sell_pct')
    const symbol = String(fd.get('symbol') ?? '').trim().toUpperCase()
    const amount = Number(String(fd.get('amount') ?? '').replace(/,/g, ''))
    const price = String(fd.get('price') ?? '').trim()
    if (!symbol || !Number.isFinite(amount) || amount <= 0) return { error: 'Choose a symbol and a positive amount.' }
    const trade = kind === 'sell_pct' ? { action: 'sell_pct', symbol, pct: amount } : kind === 'sell' ? { action: 'sell', symbol, quantity: amount } : { action: 'buy', symbol, quantity: amount, ...(price ? { price: Number(price) } : {}) }
    return { result: await whatIfPortfolio(p, String(fd.get('portfolio')), { trades: [trade] }) }
  } catch (e) {
    if (isRedirect(e)) throw e
    return { error: e instanceof AppError ? e.message : 'Something went wrong on our side.' }
  }
}
