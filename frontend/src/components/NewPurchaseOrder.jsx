import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useCurrency } from '../contexts/CurrencyContext';
import { purchaseDraftTotal, purchaseError, purchaseLineTotal, purchasePayload } from '../services/purchaseOrders';

const emptyDraft = () => ({ request_id: crypto.randomUUID(), supplier_id: '', expected_delivery: '', notes: '', items: [] });
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function NewPurchaseOrder({ open, onClose, onCreated, suppliers, medicines, loading, catalogError, onRetry, referenceMedicine }) {
  const { currency, formatMoney: money } = useCurrency();
  const dialog = useRef(null);
  const saveLock = useRef(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [search, setSearch] = useState('');
  const [references, setReferences] = useState([]);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [referenceError, setReferenceError] = useState('');
  const seededReference = useRef(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(null);
  const locked = saving || Boolean(pending);
  const catalog = useMemo(() => new Map(medicines.map(m => [m.id, m])), [medicines]);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return [];
    return medicines.filter(m => !draft.items.some(item => item.medicine_id === m.id) && [m.name, m.sku, m.generic_name, m.batch_number].some(value => value?.toLowerCase().includes(term))).slice(0, 20);
  }, [medicines, draft.items, search]);
  useEffect(() => {
    const controller = new AbortController();
    setReferences([]); setReferenceError('');
    if (!open || search.trim().length < 2) { setReferenceLoading(false); return () => controller.abort(); }
    setReferenceLoading(true);
    const timer = setTimeout(() => {
      api.get('/reference-library/medicines', { params: { search: search.trim(), page_size: 10 }, signal: controller.signal })
        .then(({ data }) => { if (!controller.signal.aborted) setReferences(data.items); })
        .catch(() => { if (!controller.signal.aborted) setReferenceError('Medicine Directory search is unavailable. You can still add an item by name.'); })
        .finally(() => { if (!controller.signal.aborted) setReferenceLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, open]);
  useEffect(() => {
    if (!open || locked || !referenceMedicine || seededReference.current === referenceMedicine) return;
    seededReference.current = referenceMedicine;
    setDraft(previous => previous.items.length >= 100 || previous.items.some(item => item.medicine_name === referenceMedicine.name) ? previous : ({ ...previous,
      items: [...previous.items, { key: crypto.randomUUID(), medicine_name: referenceMedicine.name, unit: referenceMedicine.unit || 'number', quantity: '1', unit_price: '' }] }));
  }, [open, locked, referenceMedicine]);
  let total = null;
  let validAmounts = true;
  try { total = purchaseDraftTotal(draft.items); } catch { validAmounts = false; }

  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    else if (!open && dialog.current.open) dialog.current.close();
  }, [open]);
  const change = (key, value) => { setDraft(previous => ({ ...previous, [key]: value })); setError(''); };
  function addMedicine(medicine) {
    if (locked || draft.items.length >= 100) return;
    setDraft(previous => ({ ...previous, items: [...previous.items, { key: crypto.randomUUID(), medicine_id: medicine.id, unit: medicine.unit || 'number', quantity: '1', free_quantity: '0', discount_percent: '0', gst_rate: medicine.gst_rate || '0', unit_price: Number(medicine.purchase_price).toFixed(2) }] }));
    setSearch(''); setError('');
  }
  function addNewItem(reference = null) {
    const name = (reference?.name || search).trim();
    if (locked || draft.items.length >= 100) return;
    if (name.length < 2 || name.length > 150) { setError('Enter a medicine name between 2 and 150 characters.'); return; }
    if (draft.items.some(item => item.medicine_name?.toLowerCase().replace(/\s+/g, ' ') === name.toLowerCase().replace(/\s+/g, ' '))) { setError('This new item is already on the order.'); return; }
    setDraft(previous => ({ ...previous, items: [...previous.items, { key: crypto.randomUUID(), medicine_name: name, unit: reference?.unit || 'number', quantity: '1', unit_price: '' }] }));
    setSearch(''); setError('');
  }
  function changeItem(id, key, value) {
    setDraft(previous => ({ ...previous, items: previous.items.map(item => item.key === id ? { ...item, [key]: value } : item) }));
    setError('');
  }
  async function save(event) {
    event.preventDefault();
    if (saveLock.current) return;
    let payload;
    try { payload = pending || purchasePayload(draft, currency); }
    catch (err) { setError(err.message); return; }
    saveLock.current = true; setSaving(true); setError('');
    try {
      const { data } = await api.post('/purchase-orders', payload, { timeout: 90000 });
      setPending(null); setDraft(emptyDraft()); setSearch('');
      dialog.current.close(); onCreated(data);
    } catch (err) {
      setError(purchaseError(err));
      if (!err.response || err.response.status >= 500 || err.code === 'ECONNABORTED') setPending(payload);
      else setPending(null);
    } finally { saveLock.current = false; setSaving(false); }
  }
  return <dialog ref={dialog} className="purchase-order-dialog" aria-labelledby="new-purchase-order-title" onClose={onClose} onCancel={event => { if (saveLock.current) event.preventDefault(); else onClose(); }}>
    <form onSubmit={save}>
      <header className="purchase-order-modal-header"><div><p>Procurement</p><h2 id="new-purchase-order-title">New Purchase Order</h2></div><button type="button" disabled={saving} className="purchase-order-icon-button" aria-label="Close new purchase order" onClick={onClose}><i className="fa-solid fa-xmark" aria-hidden="true" /></button></header>
      <div className="purchase-order-form-body">
        <p className="purchase-order-note">Order existing medicines or add a new item by name. Complete batch, expiry and prices when delivery arrives. Estimated unit costs exclude GST. Enter free units separately; discounts apply to paid units before GST.</p>
        {loading ? <p role="status">Loading suppliers and medicines…</p> : catalogError ? <p role="alert">{catalogError} <button type="button" onClick={onRetry}>Retry</button></p> : !suppliers.length ? <p role="status">Add a <Link to="/suppliers" onClick={onClose}>supplier</Link> before creating a purchase order.</p> : null}
        <fieldset disabled={locked || loading || Boolean(catalogError)}>
          <div className="purchase-order-fields">
            <label>Supplier <span aria-hidden="true">*</span><select autoFocus required value={draft.supplier_id} onChange={event => change('supplier_id', event.target.value)}><option value="">Select a supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
            <label>Expected delivery<input type="date" min={localToday()} value={draft.expected_delivery} onChange={event => change('expected_delivery', event.target.value)} /></label>
          </div>
          {draft.supplier_id && <p className="purchase-order-note">Supplier GSTIN: {suppliers.find(supplier => supplier.id === Number(draft.supplier_id))?.gstin || 'Not provided'}</p>}
          <section className="purchase-order-add-items" aria-labelledby="purchase-order-medicines-title"><h3 id="purchase-order-medicines-title">Medicines <span>{draft.items.length} / 100</span></h3><label>Find or add a medicine<input type="search" placeholder="Search catalog or type a new item name" value={search} onChange={event => setSearch(event.target.value)} disabled={locked || draft.items.length >= 100 || loading || Boolean(catalogError)} /></label>
            {search.trim() && <ul className="purchase-order-search-results">{matches.map(medicine => <li key={medicine.id}><button type="button" onClick={() => addMedicine(medicine)}><span><strong>{medicine.name}</strong><small>{medicine.sku} · Batch {medicine.batch_number}</small></span><span>Add <i className="fa-solid fa-plus" aria-hidden="true" /></span></button></li>)}{!matches.length && <li className="purchase-order-note">No matching shop medicines.</li>}
              {references.length > 0 && <li className="purchase-order-note">Medicine Directory · complete delivery details when received</li>}
              {references.map(reference => <li key={reference.id}><button type="button" onClick={() => addNewItem(reference)}><span><strong>{reference.name}</strong><small>{reference.generic_name || 'Provided reference'} · {reference.unit}</small></span><span>Use in PO</span></button></li>)}
              {referenceLoading && <li className="purchase-order-note" role="status">Searching Medicine Directory…</li>}
              {referenceError && <li className="purchase-order-note" role="status">{referenceError}</li>}<li><button type="button" onClick={() => addNewItem()} disabled={search.trim().length < 2 || search.trim().length > 150}><span><strong>Add new item: {search.trim()}</strong><small>Complete its details when receiving delivery</small></span><i className="fa-solid fa-plus" aria-hidden="true" /></button></li></ul>}
          </section>
          {!draft.items.length ? <p className="purchase-order-empty">Search and add at least one medicine to begin.</p> : <div className="table-scroll"><table className="purchase-order-lines"><caption className="visually-hidden">Purchase order medicines</caption><thead><tr><th scope="col">Medicine</th><th scope="col">Paid qty / unit</th><th scope="col">Unit cost ({currency})</th><th scope="col">Deal / GST</th><th scope="col">Amount</th><th scope="col"><span className="visually-hidden">Remove</span></th></tr></thead><tbody>{draft.items.map(item => {
            const medicine = catalog.get(item.medicine_id); const name = medicine?.name || item.medicine_name; let amount = null;
            try { const cents = purchaseLineTotal(item); amount = cents === null ? null : cents / 100; } catch { /* Show no amount until valid. */ }
            return <tr key={item.key}><td><strong>{name}</strong><small>{medicine ? `${medicine.sku} · ${medicine.batch_number}` : 'New item · details at delivery'}</small></td><td><input type="number" aria-label={`Quantity for ${name}`} required min="1" max="2147483647" step="1" value={item.quantity} onChange={event => changeItem(item.key, 'quantity', event.target.value)} /><input aria-label={`Ordering unit for ${name}`} required maxLength={30} value={item.unit} onChange={event => changeItem(item.key, 'unit', event.target.value)} /></td><td><input type="number" aria-label={`Unit cost for ${name}`} placeholder="Optional" min="0" step="0.01" max="9999999999.99" value={item.unit_price} onChange={event => changeItem(item.key, 'unit_price', event.target.value)} /></td><td><div className="purchase-order-deal-fields"><label>Free units<input aria-label={`Free units for ${name}`} type="number" min="0" max="2147483647" step="1" required value={item.free_quantity ?? '0'} onChange={event => changeItem(item.key, 'free_quantity', event.target.value)} /></label><label>Discount %<input aria-label={`Discount for ${name}`} type="number" min="0" max="100" step="0.01" required value={item.discount_percent ?? '0'} onChange={event => changeItem(item.key, 'discount_percent', event.target.value)} /></label><label>GST %<input aria-label={`GST for ${name}`} type="number" min="0" max="100" step="0.01" required value={item.gst_rate ?? '0'} onChange={event => changeItem(item.key, 'gst_rate', event.target.value)} /></label></div></td><td className="purchase-orders-price">{amount === null ? 'Not priced' : money(amount)}</td><td><button type="button" className="purchase-order-icon-button" aria-label={`Remove ${name}`} onClick={() => change('items', draft.items.filter(line => line.key !== item.key))}><i className="fa-solid fa-trash-can" aria-hidden="true" /></button></td></tr>;
          })}</tbody></table></div>}
          <label className="purchase-order-notes">Notes (optional)<textarea maxLength={1000} rows={3} value={draft.notes} onChange={event => change('notes', event.target.value)} placeholder="Delivery instructions or supplier reference" /></label>
        </fieldset>
        {error && <p className="purchase-order-error" role="alert">{error}</p>}
        {pending && <p className="purchase-order-note">The save is awaiting confirmation. Retry this same order to avoid creating a duplicate. You can close this dialog and resume it with New Purchase Order.</p>}
      </div>
      <footer className="purchase-order-modal-footer"><div><span>Estimated total</span><strong>{total === null ? 'Not fully priced' : money(total)}</strong></div><button type="button" className="filter-button" disabled={saving} onClick={onClose}>{pending ? 'Close for now' : 'Cancel'}</button><button type="submit" className="purchase-order-save" disabled={saving || (!pending && (loading || Boolean(catalogError) || !draft.items.length || !draft.supplier_id || !validAmounts || !/^[A-Z]{3}$/.test(currency)))}>{saving ? 'Saving…' : pending ? 'Retry / confirm order' : 'Create Purchase Order'}</button></footer>
    </form>
  </dialog>;
}
