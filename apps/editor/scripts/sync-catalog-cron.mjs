#!/usr/bin/env node
/**
 * Catalog mirror autosync — run `scripts/pull-catalog.mjs` on a fixed interval
 * so the configurator's prices follow the StroyPilot CRM without manual pulls.
 * The app picks a fresh mirror up by mtime, no restart needed.
 *
 * Usage:  node scripts/sync-catalog-cron.mjs [--once]
 * Env:    SYNC_INTERVAL_MIN   minutes between successful syncs (default 360)
 *         STROYPILOT_URL/EMAIL/PASSWORD — passed through to pull-catalog.mjs
 *
 * Logs exactly one line per attempt. On failure the retry backs off
 * exponentially (1, 2, 4, … minutes, capped at the sync interval) and resets
 * after the next success. `--once` runs a single pull and exits with its
 * status — used by deploy checks and manual verification.
 */

import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PULL_SCRIPT = fileURLToPath(new URL('./pull-catalog.mjs', import.meta.url))

const parsedInterval = Number.parseInt(process.env.SYNC_INTERVAL_MIN ?? '', 10)
const INTERVAL_MIN = Number.isFinite(parsedInterval) && parsedInterval > 0 ? parsedInterval : 360
const ONCE = process.argv.includes('--once')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const stamp = () => new Date().toISOString()

/** One pull run. Resolves to the item count, throws with a one-line reason. */
async function syncOnce() {
  const { stdout } = await execFileAsync(process.execPath, [PULL_SCRIPT], {
    env: process.env,
    timeout: 120_000,
  })
  const match = stdout.match(/записано (\d+) позиций/)
  if (!match) throw new Error('pull-catalog завершился без строки «записано N позиций»')
  return Number(match[1])
}

function failureReason(error) {
  // pull-catalog prints its own `[pull] ошибка: …` line to stderr — surface it.
  const stderrLine = (error.stderr ?? '').split('\n').find((line) => line.includes('ошибка'))
  return (stderrLine ?? error.message ?? 'unknown').trim().slice(0, 300)
}

async function main() {
  if (ONCE) {
    const items = await syncOnce()
    console.log(`[sync] ${stamp()} ok · items=${items} · single run (--once)`)
    return
  }

  console.log(`[sync] ${stamp()} start · interval=${INTERVAL_MIN}m · crm=${process.env.STROYPILOT_URL ?? 'http://localhost:8797'}`)
  let failures = 0
  for (;;) {
    let waitMin = INTERVAL_MIN
    try {
      const items = await syncOnce()
      failures = 0
      console.log(`[sync] ${stamp()} ok · items=${items} · next in ${INTERVAL_MIN}m`)
    } catch (error) {
      failures += 1
      waitMin = Math.min(INTERVAL_MIN, 2 ** (failures - 1))
      console.error(
        `[sync] ${stamp()} fail #${failures} · ${failureReason(error)} · retry in ${waitMin}m`,
      )
    }
    await sleep(waitMin * 60_000)
  }
}

main().catch((error) => {
  console.error(`[sync] ${stamp()} fatal · ${failureReason(error)}`)
  process.exit(1)
})
