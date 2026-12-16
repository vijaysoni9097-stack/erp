import { useCallback, useEffect, useState } from 'react'
import { loadProductOffers, productOfferHref, readCachedProductOffers } from '../services/productOffers'
import '../styles/ProductOffers.css'

export default function Offers() {
  const [offers, setOffers] = useState(() => readCachedProductOffers())
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await loadProductOffers()
      setOffers(result.items)
      setStatus(result.offline
        ? 'Offline: showing saved offers still within their date range.'
        : result.cached ? 'Offers updated and saved for offline viewing.' : 'Offers updated; offline storage is unavailable.')
    } catch {
      setOffers([])
      setStatus('')
      setError('Offers could not be loaded. Connect to the internet and retry.')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const intervalId = window.setInterval(() => void refresh(), 5 * 60 * 1000)
    return () => window.clearInterval(intervalId)
  }, [refresh])

  return <section className="offers-page">
    <header className="offers-heading">
      <div><p className="offers-eyebrow">Pre-clinic · Engineer Square</p><h1>Offers & updates</h1>
        <p>Announcements from Engineer Square for Pre-clinic users.</p></div>
      <button type="button" className="offers-refresh" onClick={() => void refresh()} disabled={loading}>{loading ? 'Checking…' : 'Refresh offers'}</button>
    </header>
    <p className="offers-status" role="status" aria-live="polite">{status || (loading ? 'Checking for offers.' : '')}</p>
    {error && <p className="offers-error" role="alert">{error}</p>}
    {!loading && !error && !offers.length && <p className="offers-empty">No current offers. Check again later.</p>}
    <div className="offers-grid">{offers.map(offer => <article className="offer-card" key={offer.id}>
      <span className="offer-badge">Offer</span><h2>{offer.title}</h2><p className="offer-dates">{offer.startDate} – {offer.endDate}</p>
      <p className="offer-message">{offer.message}</p>
      {offer.ctaLabel && offer.ctaLink && <a className="offer-cta" href={productOfferHref(offer.ctaLink)} target="_blank" rel="noopener noreferrer">{offer.ctaLabel} <span aria-hidden="true">↗</span></a>}
    </article>)}</div>
  </section>
}
