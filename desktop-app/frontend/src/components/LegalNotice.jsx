import '../styles/LegalNotice.css';
import { useEffect, useState } from 'react';
import { loadProductOffers, productOfferHref, readCachedProductOffers } from '../services/productOffers';

export const LEGAL_NOTICE = 'Licensed software. Use requires a valid license. Unauthorized use, copying, or distribution, or unlawful handling of personal data, may result in legal action under applicable law. (c) EngineerSquare.';

export default function LegalNotice({ workspace = false }) {
  const [offer, setOffer] = useState(() => workspace ? readCachedProductOffers()[0] || null : null);
  const [offerStatus, setOfferStatus] = useState(() => workspace && !readCachedProductOffers().length ? 'Loading offers…' : '');

  useEffect(() => {
    if (!workspace) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const result = await loadProductOffers();
        if (active) {
          setOffer(result.items[0] || null);
          setOfferStatus(result.items.length ? '' : 'No current offers from Engineer Square.');
        }
      } catch {
        if (active) {
          setOffer(null);
          setOfferStatus('Offers unavailable · check Offers & updates.');
        }
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 5 * 60 * 1000);
    return () => { active = false; window.clearInterval(interval); };
  }, [workspace]);

  return <footer className={`legal-notice${workspace ? ' legal-notice--workspace' : ''}`}>
    {offer && <div className="legal-notice-offer">
      <strong>Offer: {offer.title}</strong>
      <span>{offer.message}</span>
      {offer.ctaLabel && offer.ctaLink && <a href={productOfferHref(offer.ctaLink)} target="_blank" rel="noopener noreferrer">{offer.ctaLabel}</a>}
    </div>}
    {workspace && !offer && <div className="legal-notice-offer legal-notice-offer-status" role="status" aria-live="polite">{offerStatus}</div>}
    <div>{LEGAL_NOTICE}</div>
  </footer>;
}

export function StandaloneLayout({ children }) {
  return <div className="standalone-layout"><div className="standalone-content">{children}</div><LegalNotice /></div>;
}
