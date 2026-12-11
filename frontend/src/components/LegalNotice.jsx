import '../styles/LegalNotice.css';

export const LEGAL_NOTICE = 'Licensed software. Use requires a valid license. Unauthorized use, copying, or distribution, or unlawful handling of personal data, may result in legal action under applicable law. (c) EngineerSquare.';

export default function LegalNotice({ workspace = false }) {
  return <footer className={`legal-notice${workspace ? ' legal-notice--workspace' : ''}`}>{LEGAL_NOTICE}</footer>;
}

export function StandaloneLayout({ children }) {
  return <div className="standalone-layout"><div className="standalone-content">{children}</div><LegalNotice /></div>;
}
