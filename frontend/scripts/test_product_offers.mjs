import assert from 'node:assert/strict'
import { cacheProductOffers, loadProductOffers, productOfferHref, readCachedProductOffers } from '../src/services/productOffers.js'

class MemoryStorage {
  values = new Map()
  getItem(key) { return this.values.get(key) ?? null }
  setItem(key, value) { this.values.set(key, value) }
}

const today = new Date().toISOString().slice(0, 10)
const offer = {
  id: 'offer-1',
  title: 'Clinic update',
  message: 'Display-only announcement.',
  startDate: today,
  endDate: today,
  targetApps: ['pharma-erp'],
  ctaLabel: 'Learn more',
  ctaLink: '/pricing',
}
const storage = new MemoryStorage()

const online = await loadProductOffers(async () => new Response(JSON.stringify({ items: [offer] }), { status: 200 }), storage)
assert.deepEqual(online.items, [offer])
assert.equal(online.offline, false)
assert.equal(productOfferHref('/pricing'), 'https://www.engineersquare.in/pricing')

const offline = await loadProductOffers(async () => { throw new Error('offline') }, storage)
assert.deepEqual(offline.items, [offer])
assert.equal(offline.offline, true)

assert.equal(cacheProductOffers([{ ...offer, endDate: '2000-01-01' }], storage), true)
assert.deepEqual(readCachedProductOffers(storage), [])

await assert.rejects(() => loadProductOffers(async () => new Response(JSON.stringify({
  items: [{ ...offer, ctaLink: 'javascript:alert(1)' }],
}), { status: 200 }), new MemoryStorage()), /invalid/i)
console.log('Product offer cache and validation checks passed.')
