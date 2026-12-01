import { useId, useRef, useState } from 'react';
import { api } from '../services/api';

export default function ReceiveStock({ onReceived, medicines = [], orderId, label = 'Review Delivery' }) {
  const titleId = useId();
  const dialog = useRef(null);
  const lock = useRef(false);
  const request = useRef(null);
  const [orders, setOrders] = useState([]);
  const [order, setOrder] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [details, setDetails] = useState({});
  const [closeOrder, setCloseOrder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  async function load() {
    setLoading(true); setError('');
    try { const { data } = await api.get('/purchase-orders/pending-receipt'); setOrders(data); if (orderId) { const selected = data.find(item => item.id === orderId); if (selected) selectOrder(orderId, data); else setError('This order is not awaiting delivery. Refresh its status first.'); } }
    catch { setError('Could not load pending orders. Please retry.'); }
    finally { setLoading(false); }
  }
  function open() {
    setOrder(null); setUncertain(false); request.current = null;
    dialog.current.showModal(); load();
  }
  function selectOrder(value, list = orders) {
    const selected = list.find(item => item.id === Number(value));
    setOrder(selected || null); setCloseOrder(false); setError(''); request.current = null;
    setDetails(Object.fromEntries((selected?.items || []).map(item => { const medicine = medicines.find(m => m.id === item.medicine_id); return [item.id, { free_quantity: String(item.remaining_free_quantity || 0), gst_rate: String(item.gst_rate || 0), hsn_code: item.hsn_code || '', batch_number: item.batch_number, expiry_date: item.expiry_date || medicine?.expiry_date || '', unit: item.unit || medicine?.unit || 'number', purchase_price: item.unit_price != null ? (Number(item.unit_price) * item.quantity * (1 - Number(item.discount_percent || 0) / 100) / (item.quantity + Number(item.free_quantity || 0))).toFixed(2) : item.purchase_price ?? '', selling_price: item.selling_price ?? medicine?.selling_price ?? '', ...(!item.medicine_id ? { medicine_id: null, medicine_name: item.medicine_name, generic_name: '' } : {}) }]; })));
    setQuantities(Object.fromEntries((selected?.items || []).map(item => [item.id, String(item.remaining_quantity)])));
  }
  function changeDetail(id, key, value) {
    request.current = null;
    setDetails(previous => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  }
  function linkMedicine(item, value) {
    request.current = null;
    const medicine = medicines.find(m => m.id === Number(value));
    setDetails(previous => ({ ...previous, [item.id]: { ...previous[item.id],
      medicine_id: medicine?.id ?? null,
      ...(medicine ? { batch_number: medicine.batch_number, expiry_date: medicine.expiry_date,
        unit: medicine.unit, purchase_price: medicine.purchase_price, selling_price: medicine.selling_price } : {}) } }));
  }
  async function submit(event) {
    event.preventDefault();
    if (lock.current || !order) return;
    const items = order.items.map(item => ({ order_item_id: item.id, quantity: Number(quantities[item.id]),
      free_quantity: Number(details[item.id]?.free_quantity || 0),
      ...(Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) > 0 ? {...details[item.id], free_quantity: Number(details[item.id]?.free_quantity || 0), hsn_code: details[item.id]?.hsn_code || null} : {}) }));
    if (items.some(item => !Number.isInteger(item.quantity) || item.quantity < 0 || item.quantity > 2147483647 || !Number.isInteger(item.free_quantity) || item.free_quantity < 0 || item.quantity + item.free_quantity > 2147483647) || !items.some(item => item.quantity + item.free_quantity > 0)) {
      setError('Enter whole quantities of zero or more, with at least one unit received.'); return;
    }
    request.current ||= { request_id: crypto.randomUUID(), items, close_order: closeOrder };
    lock.current = true; setBusy(true); setError('');
    try {
      await api.post(`/purchase-orders/${order.id}/receipts`, request.current);
      window.dispatchEvent(new Event('erp:data-saved'));
      dialog.current.close(); onReceived(`Stock received against PO #${order.id}. Medicine quantities updated.`);
    } catch (err) {
      const detail = err.response?.data?.detail;
      setUncertain(!err.response || err.response.status >= 500);
      if (err.response && err.response.status < 500) request.current = null;
      setError(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map(item => item.msg).join(' ') : 'Receipt could not be confirmed. Retry the same receipt safely, or close and refresh before starting another.');
    } finally { lock.current = false; setBusy(false); }
  }
  return <><button type="button" className="primary-btn" onClick={open}>{label}</button>
    <dialog ref={dialog} className="stock-adjust-dialog delivery-review-dialog" aria-labelledby={titleId} onCancel={event => { if (lock.current) event.preventDefault(); }}>
      <form onSubmit={submit}><h2 id={titleId}>Admin Delivery Review</h2>
        {loading ? <p role="status">Loading pending orders…</p> : <label>Pending purchase order<select value={order?.id || ''} disabled={busy || uncertain || Boolean(orderId)} onChange={event => selectOrder(event.target.value)}><option value="">Select a PO</option>{orders.map(item => <option key={item.id} value={item.id}>PO #{item.id} · {item.supplier_name}</option>)}</select></label>}
        {!loading && !orders.length && !error && <p>No purchase orders are pending receipt.</p>}
        {order && <><p>Check each delivered medicine against the supplier bill. Enter actual paid and free units separately, batch, expiry and prices per unit. Net purchase cost spreads the discounted paid cost over all units, excluding GST. Use zero for undelivered items. For new items, confirm the name or link an existing catalog medicine. Salts can be completed later in Medicines. Confirming adds sellable stock automatically.</p><div style={{ overflowX: 'auto' }}><table className="inventory-table"><thead><tr><th>Medicine / batch</th><th>Ordered</th><th>Already received</th><th>Receive now</th><th>Delivery details</th></tr></thead><tbody>{order.items.map(item => <tr key={item.id}><td>{item.medicine_name}<small style={{ display: 'block' }}>{item.sku ? `${item.sku} · ${item.batch_number}` : 'New item · complete or link below'}</small></td><td>{item.quantity} paid + {item.free_quantity || 0} free {item.unit}<small style={{display:'block'}}>{Number(item.discount_percent || 0)}% discount · {Number(item.gst_rate || 0)}% GST</small></td><td>{item.received_quantity} paid + {item.received_free_quantity || 0} free</td><td><label>Paid units received<input aria-label={`Receive ${item.medicine_name}`} type="number" min="0" max="2147483647" step="1" required value={quantities[item.id] ?? ''} disabled={busy || uncertain} onChange={event => { request.current = null; setQuantities(previous => ({ ...previous, [item.id]: event.target.value })); }} /></label><label>Free units received<input aria-label={`Free units received for ${item.medicine_name}`} type="number" min="0" max={item.remaining_free_quantity || 0} step="1" required value={details[item.id]?.free_quantity ?? '0'} disabled={busy || uncertain} onChange={event => changeDetail(item.id, 'free_quantity', event.target.value)} /></label></td><td><div className="delivery-review-fields">{!item.medicine_id && <><label>Catalog item<select aria-label={`Catalog item for ${item.medicine_name}`} value={details[item.id]?.medicine_id || ''} disabled={busy || uncertain || Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) === 0} onChange={event => linkMedicine(item, event.target.value)}><option value="">Create new medicine</option>{medicines.map(m => <option key={m.id} value={m.id}>{m.name} · {m.sku} · {m.batch_number}</option>)}</select></label>{!details[item.id]?.medicine_id && <>{[['medicine_name', 'Confirmed medicine name'], ['generic_name', 'Salts / generic name (optional)']].map(([key, label]) => <label key={key}>{label}<input aria-label={`${label} for ${item.medicine_name}`} required={key === 'medicine_name' && Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) > 0} minLength={key === 'medicine_name' ? 2 : undefined} maxLength={150} value={details[item.id]?.[key] ?? ''} disabled={busy || uncertain || Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) === 0} onChange={event => changeDetail(item.id, key, event.target.value)} /></label>)}</>}</>}{[['batch_number','Batch','text'],['expiry_date','Expiry','date'],['unit','Unit (tablet, bottle, syrup, number…)','text'],['purchase_price','Net cost / unit (after deals, excl. GST)','number'],['selling_price','Selling price / unit (GST inclusive)','number'],['gst_rate','GST rate %','number'],['hsn_code','HSN code (optional)','text']].map(([key,label,type]) => <label key={key}>{label}<input aria-label={`${label} for ${item.medicine_name}`} type={type} required={key !== 'hsn_code' && Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) > 0} max={key === 'gst_rate' ? 100 : undefined} pattern={key === 'hsn_code' ? '[0-9]{4,8}' : undefined} min={type === 'number' ? '0' : undefined} step={type === 'number' ? '0.01' : undefined} maxLength={key === 'unit' ? 30 : key === 'batch_number' ? 80 : undefined} value={details[item.id]?.[key] ?? ''} disabled={busy || uncertain || Number(quantities[item.id]) + Number(details[item.id]?.free_quantity || 0) === 0} onChange={event => { request.current = null; setDetails(previous => ({...previous, [item.id]: {...previous[item.id], [key]: event.target.value}})); }} /></label>)}</div></td></tr>)}</tbody></table></div><label><input type="checkbox" checked={closeOrder} disabled={busy || uncertain} onChange={event => { request.current = null; setCloseOrder(event.target.checked); }} /> Final delivery — close any remaining quantities</label></>}
        {error && <p role="alert">{error}</p>}
        {!order && error && <button type="button" onClick={load} disabled={loading}>Retry loading</button>}
        <div className="stock-adjust-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={() => dialog.current.close()}>Cancel</button><button type="submit" className="primary-btn" disabled={busy || loading || !order}>{busy ? 'Confirming…' : uncertain ? 'Retry same receipt' : 'Approve delivery & add stock'}</button></div>
      </form>
    </dialog></>;
}
