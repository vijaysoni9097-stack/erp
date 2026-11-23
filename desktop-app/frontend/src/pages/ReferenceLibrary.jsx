import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { purchaseError } from '../services/purchaseOrders';
import '../styles/ReferenceLibrary.css';

export default function ReferenceLibrary({ profile }) {
  const [kind, setKind] = useState('medicines');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [adding, setAdding] = useState(null);
  const canOrder = ['pharmacist', 'admin', 'superadmin'].includes(profile?.role);
  const orderPath = profile?.role === 'pharmacist' ? '/orders?new=1' : '/purchase-orders?new=1';
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null);
    const timer = setTimeout(() => {
      api.get(`/reference-library/${kind}`, { params: { search, page, page_size: 25 }, signal: controller.signal })
        .then(({ data: result }) => { if (!controller.signal.aborted) setData(result); })
        .catch(err => { if (!controller.signal.aborted) setError(err.response ? purchaseError(err) : 'Could not load the reference directory. Refresh to retry.'); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [kind, search, page, retry]);

  async function addSupplier(row) {
    if (adding) return;
    setAdding(row.id); setError(''); setNotice('');
    try {
      const { data: result } = await api.post(`/reference-library/suppliers/${row.id}/add`);
      setData(previous => previous ? ({ ...previous, items: previous.items.map(item => item.id === row.id ? { ...item, local_supplier_id: result.supplier.id } : item) }) : previous);
      setNotice(result.already_added ? `${row.name} is already in your suppliers. Its saved details are retained.` : `${row.name} added to your suppliers. You can select it when creating a PO.`);
      window.dispatchEvent(new Event('erp:suppliers-updated'));
    } catch (err) { setError(purchaseError(err)); }
    finally { setAdding(null); }
  }

  const pages = Math.max(1, Math.ceil((data?.total || 0) / 25));
  return <section className="reference-library-page">
    <header className="reference-library-header"><div><p className="eyebrow">Provided catalog</p><h1>Reference Library</h1></div><Link className="secondary-btn" to="/medicines">Shop medicines</Link></header>
    <p className="reference-library-intro">A shared starting point for every shop. Browse supplied medicine and supplier details, then choose what to use in your shop. Receive deliveries to create your own stock.</p>
    <div className="reference-library-tabs" role="group" aria-label="Reference directories">
      {[['medicines', 'Medicine Directory'], ['suppliers', 'Supplier Directory']].map(([value, label]) => <button key={value} type="button" className={`filter-button ${kind === value ? 'active' : ''}`} aria-pressed={kind === value} onClick={() => { setKind(value); setPage(1); setSearch(''); setNotice(''); }}>{label}</button>)}
    </div>
    <section className="reference-library-panel">
      <div className="reference-library-toolbar"><h2>{kind === 'medicines' ? 'Medicine Directory' : 'Supplier Directory'}</h2><input type="search" aria-label="Search reference directory" placeholder={kind === 'medicines' ? 'Search medicine or salts / generic name' : 'Search supplier, contact or location'} maxLength={150} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /><button type="button" className="ghost-btn" disabled={loading} onClick={() => setRetry(value => value + 1)}>Refresh</button></div>
      {error && <p className="reference-library-error" role="alert">{error}</p>}
      {notice && <p className="reference-library-notice" role="status">{notice}</p>}
      {loading ? <p className="reference-library-message" role="status">Loading directory…</p> : data && <>
        <p className="reference-library-meta">{data.total.toLocaleString()} matches · {data.supplied_count.toLocaleString()} supplied references · Snapshot {new Date(data.snapshot_date).toLocaleDateString()}</p>
        <div className="reference-library-scroll" role="region" aria-label="Reference directory results" tabIndex={0}><table>
          <thead><tr>{(kind === 'medicines' ? ['Medicine name', 'Salts / generic name', 'Unit', 'Action'] : ['Supplier', 'Contact', 'Phone / email', 'Address', 'Action']).map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.items.map(row => <tr key={row.id}>{kind === 'medicines' ? <>
            <td><strong>{row.name}</strong></td><td>{row.generic_name || '—'}</td><td>{row.unit}</td><td>{canOrder && <Link className="reference-library-action" to={orderPath} state={{ referenceMedicine: row }}>Use in PO</Link>}</td>
          </> : <>
            <td><strong>{row.name}</strong></td><td>{row.contact_person || '—'}</td><td>{row.phone || '—'}<small>{row.email}</small></td><td>{row.address || '—'}</td><td>{row.local_supplier_id ? <span>In shop suppliers</span> : canOrder && <button type="button" className="reference-library-action" disabled={Boolean(adding)} onClick={() => addSupplier(row)}>{adding === row.id ? 'Adding…' : 'Add to shop suppliers'}</button>}</td>
          </>}</tr>)}{!data.items.length && <tr><td colSpan={kind === 'medicines' ? 4 : 5}>No references match your search.</td></tr>}</tbody>
        </table></div>
        <footer className="reference-library-pagination"><span>Page {page} of {pages}</span><div><button type="button" className="ghost-btn" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="ghost-btn" disabled={page >= pages} onClick={() => setPage(value => value + 1)}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}
