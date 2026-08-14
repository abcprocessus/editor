#!/usr/bin/env node
/**
 * Pull the StroyPilot catalog into the local mirror the app prices from:
 * apps/editor/data/catalog-mirror.json  {syncedAt, items:[{code,name,unit,salePriceByn,taxRate}]}.
 *
 * Usage:  node scripts/pull-catalog.mjs
 * Env:    STROYPILOT_URL      (default http://localhost:8797)
 *         STROYPILOT_EMAIL    (default owner@configurator.local)
 *         STROYPILOT_PASSWORD (default configurator-poc-2026)
 *
 * The mirror file is committed, so the configurator works without the CRM
 * running; re-run this script after price changes in the CRM.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const BASE_URL = (process.env.STROYPILOT_URL ?? 'http://localhost:8797').replace(/\/+$/, '')
const EMAIL = process.env.STROYPILOT_EMAIL ?? 'owner@configurator.local'
const PASSWORD = process.env.STROYPILOT_PASSWORD ?? 'configurator-poc-2026'

const MIRROR_DIR = fileURLToPath(new URL('../data/', import.meta.url))
const MIRROR_FILE = fileURLToPath(new URL('../data/catalog-mirror.json', import.meta.url))

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // non-JSON error body — keep the raw text for the error message
  }
  if (!response.ok) {
    const detail = data?.error ?? text.slice(0, 300)
    throw new Error(`${method} ${path} → ${response.status}: ${detail}`)
  }
  return data
}

async function authenticate() {
  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: { email: EMAIL, password: PASSWORD },
    })
    return login.token
  } catch (error) {
    console.log(`[pull] вход не удался (${error.message}), пробуем bootstrap…`)
    const bootstrap = await api('/auth/bootstrap', {
      method: 'POST',
      body: {
        organization: 'Конфигуратор модульных домов',
        country: 'BY',
        email: EMAIL,
        password: PASSWORD,
      },
    })
    return bootstrap.token
  }
}

async function main() {
  const token = await authenticate()
  const items = (await api('/catalog/items', { token })) ?? []

  const mirror = {
    syncedAt: new Date().toISOString(),
    items: items
      .map((row) => ({
        code: String(row.code ?? ''),
        name: String(row.name ?? ''),
        unit: String(row.unit ?? ''),
        salePriceByn: Number(row.salePrice ?? 0),
        taxRate: Number(row.taxRate ?? 20),
      }))
      .filter((row) => row.code)
      .sort((a, b) => a.code.localeCompare(b.code, 'ru')),
  }

  await mkdir(MIRROR_DIR, { recursive: true })
  await writeFile(MIRROR_FILE, `${JSON.stringify(mirror, null, 2)}\n`, 'utf8')
  console.log(`[pull] записано ${mirror.items.length} позиций → ${MIRROR_FILE}`)
  for (const item of mirror.items) {
    console.log(`[pull]   ${item.code}: ${item.salePriceByn} BYN/${item.unit}`)
  }
}

main().catch((error) => {
  console.error(`[pull] ошибка: ${error.message}`)
  process.exit(1)
})
