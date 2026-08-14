#!/usr/bin/env node
/**
 * Seed the StroyPilot CRM catalog with the configurator's price positions.
 *
 * Usage:  node scripts/seed-stroypilot-catalog.mjs
 * Env:    STROYPILOT_URL      (default http://localhost:8797)
 *         STROYPILOT_EMAIL    (default owner@configurator.local)
 *         STROYPILOT_PASSWORD (default configurator-poc-2026)
 *
 * Auth: tries /auth/login first; on failure bootstraps a fresh org (memory-mode
 * dev CRM allows one bootstrap per process). Idempotent: existing families and
 * item codes are skipped, so re-runs are safe.
 */

const BASE_URL = (process.env.STROYPILOT_URL ?? 'http://localhost:8797').replace(/\/+$/, '')
const EMAIL = process.env.STROYPILOT_EMAIL ?? 'owner@configurator.local'
const PASSWORD = process.env.STROYPILOT_PASSWORD ?? 'configurator-poc-2026'

const ROOT_FAMILY = 'Конфигуратор'
const CHILD_FAMILIES = ['Контейнерные дома', 'Окна и двери', 'Комплектация']

/** The configurator's price positions — codes match apps/editor/lib/catalog-prices.ts. */
const ITEMS = [
  {
    family: 'Контейнерные дома',
    itemType: 'material',
    code: 'МОД-К-63',
    name: 'Модуль контейнерный 6,0×3,0×2,5',
    unit: 'шт',
    salePrice: 9800,
  },
  {
    family: 'Контейнерные дома',
    itemType: 'material',
    code: 'МОД-К-20',
    name: 'Модуль 20ft 6,06×2,44×2,59',
    unit: 'шт',
    salePrice: 9200,
  },
  {
    family: 'Контейнерные дома',
    itemType: 'material',
    code: 'МОД-К-40',
    name: 'Модуль 40ft 12,19×2,44×2,59',
    unit: 'шт',
    salePrice: 17800,
  },
  {
    family: 'Окна и двери',
    itemType: 'material',
    code: 'ОКН-ДВ-1510',
    name: 'Окно двухстворчатое 1500×1000',
    unit: 'шт',
    salePrice: 450,
  },
  {
    family: 'Комплектация',
    itemType: 'work',
    code: 'КМП-WBOX',
    name: 'Комплектация WhiteBox',
    unit: 'м²',
    salePrice: 350,
  },
  {
    family: 'Комплектация',
    itemType: 'work',
    code: 'КМП-КЛЮЧ',
    name: 'Комплектация Под ключ',
    unit: 'м²',
    salePrice: 780,
  },
]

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
    console.log(`[seed] вход не удался (${error.message}), пробуем bootstrap…`)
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

async function ensureFamily(token, families, name, parentId) {
  const existing = families.find((row) => row.name === name && (row.parentId ?? null) === (parentId ?? null))
  if (existing) {
    console.log(`[seed] семейство «${name}» уже есть`)
    return existing
  }
  const created = await api('/catalog/families', {
    method: 'POST',
    token,
    body: parentId ? { name, parentId } : { name },
  })
  families.push(created)
  console.log(`[seed] создано семейство «${name}»`)
  return created
}

async function main() {
  const token = await authenticate()
  console.log(`[seed] авторизованы в ${BASE_URL} как ${EMAIL}`)

  const families = (await api('/catalog/families', { token })) ?? []
  const root = await ensureFamily(token, families, ROOT_FAMILY, null)
  const familyIdByName = new Map()
  for (const childName of CHILD_FAMILIES) {
    const child = await ensureFamily(token, families, childName, root.id)
    familyIdByName.set(childName, child.id)
  }

  const existingItems = (await api('/catalog/items?includeInactive=true', { token })) ?? []
  const existingCodes = new Set(existingItems.map((row) => String(row.code).toLowerCase()))

  let created = 0
  for (const item of ITEMS) {
    if (existingCodes.has(item.code.toLowerCase())) {
      console.log(`[seed] позиция ${item.code} уже есть — пропуск`)
      continue
    }
    await api('/catalog/items', {
      method: 'POST',
      token,
      body: {
        familyId: familyIdByName.get(item.family),
        itemType: item.itemType,
        code: item.code,
        name: item.name,
        unit: item.unit,
        taxRate: 20,
        purchasePrice: 0,
        salePrice: item.salePrice,
        priceChangeReason: 'Черновик из конфигуратора',
      },
    })
    created += 1
    console.log(`[seed] создана позиция ${item.code} «${item.name}» — ${item.salePrice} BYN/${item.unit}`)
  }
  console.log(`[seed] готово: создано ${created}, пропущено ${ITEMS.length - created}`)
}

main().catch((error) => {
  console.error(`[seed] ошибка: ${error.message}`)
  process.exit(1)
})
