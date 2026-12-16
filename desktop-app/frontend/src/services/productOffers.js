const PRODUCT_ID = 'pharma-erp'
const CACHE_KEY = 'engineersquare.product-offers.pharma-erp.v1'
const OFFERS_URL = import.meta.env?.VITE_ENGINEERSQUARE_OFFERS_URL || 'https://www.engineersquare.in/api/offers'

function isOffer(value) {
  if (!value || typeof value !== 'object') return false
  const { id, title, message, startDate, endDate, targetApps, ctaLabel, ctaLink } = value
  return typeof id === 'string'
    && typeof title === 'string'
    && typeof message === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
    && Array.isArray(targetApps)
    && targetApps.includes(PRODUCT_ID)
    && (ctaLabel === null || typeof ctaLabel === 'string')
    && (ctaLink === null || typeof ctaLink === 'string')
    && (!ctaLink || (ctaLink.startsWith('/') && !ctaLink.startsWith('//')) || /^https:\/\//i.test(ctaLink))
}

function currentOffers(items, now = new Date()) {
  const today = now.toISOString().slice(0, 10)
  return items.filter(item => item.startDate <= today && item.endDate >= today)
}

export function readCachedProductOffers(storage = globalThis.localStorage, now = new Date()) {
  if (!storage) return []
  try {
    const saved = JSON.parse(storage.getItem(CACHE_KEY) || 'null')
    if (saved?.version !== 1 || !Array.isArray(saved.items) || !saved.items.every(isOffer)) return []
    return currentOffers(saved.items, now)
  } catch {
    return []
  }
}

export function cacheProductOffers(items, storage = globalThis.localStorage) {
  if (!storage) return false
  try {
    storage.setItem(CACHE_KEY, JSON.stringify({ version: 1, items }))
    return true
  } catch {
    return false
  }
}

export async function loadProductOffers(fetcher = fetch, storage = globalThis.localStorage, now = new Date()) {
  try {
    let body
    if (globalThis.pharmaDesktop?.offers?.load && fetcher === fetch) {
      body = await globalThis.pharmaDesktop.offers.load()
    } else {
      const url = new URL(OFFERS_URL)
      url.searchParams.set('product', PRODUCT_ID)
      const response = await fetcher(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) throw new Error('Offers service is unavailable.')
      body = await response.json()
    }
    if (!Array.isArray(body?.items) || !body.items.every(isOffer)) throw new Error('Offers response is invalid.')
    const items = currentOffers(body.items, now)
    return { items, offline: false, cached: cacheProductOffers(items, storage) }
  } catch (error) {
    const items = readCachedProductOffers(storage, now)
    if (items.length) return { items, offline: true, cached: true }
    throw error
  }
}

export function productOfferHref(link) {
  return link.startsWith('/') ? new URL(link, 'https://www.engineersquare.in').toString() : link
}
