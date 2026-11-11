/** A stand-alone worker: drains the compute queue and the outbox, then sweeps. Usage: DATABASE_URL=... SECRET_KEY=... npm run worker (Ctrl-C to stop). */
import { runScheduled } from '../src/server/scheduled'

const every = Number(process.env.WORKER_INTERVAL_MS ?? 5000)
let stop = false
process.on('SIGINT', () => { stop = true })
process.on('SIGTERM', () => { stop = true })

while (!stop) {
  try {
    const r = await runScheduled()
    if (r.jobs.done || r.jobs.failed || r.events || r.stale_alerts) console.log(JSON.stringify({ at: new Date().toISOString(), ...r }))
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: (e as Error).message }))
  }
  await new Promise((r) => setTimeout(r, every))
}
process.exit(0)
