import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useCurrency } from '../contexts/CurrencyContext';
import { api } from '../services/api';
import { purchaseDate, purchaseError, purchaseOrderNumber, purchaseStatus, purchaseDraftTotal, purchaseLineTotal } from '../services/purchaseOrders';
import ReceiveStock from '../components/ReceiveStock';
import '../styles/StockManagement.css';
import NewPurchaseOrder from '../components/NewPurchaseOrder';
import '../styles/dashboard.css';
import '../styles/PurchaseOrders.css';

function approvalLine(item, quantity, free) {
  try { const cents = purchaseLineTotal({...item, quantity: quantity ?? item.quantity, free_quantity: free ?? item.free_quantity ?? 0}); return cents === null ? null : cents / 100; } catch { return null; }
}
function approvalTotal(items, quantities, freebies) {
  try { return purchaseDraftTotal(items.map(item => ({...item, quantity: quantities[item.id] ?? item.quantity, free_quantity: freebies[item.id] ?? item.free_quantity ?? 0}))); } catch { return null; }
}

export default function PurchaseOrders({ title = 'Purchase Orders', profile }) {
  const { formatMoney, currency, locale } = useCurrency();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [orders, setOrders] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [showNew, setShowNew] = useState(params.get('new') === '1');
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const canApprove = ['admin', 'superadmin'].includes(profile?.role);
  const [filter, setFilter] = useState(canApprove ? 'pending_approval' : 'all');
  const [quantities, setQuantities] = useState({});
  const [freeQuantities, setFreeQuantities] = useState({});
  const [approving, setApproving] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [page, setPage] = useState(1);
  const detailDialog = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    api.get('/purchase-orders', { signal: controller.signal, timeout: 90000 }).then(({ data }) => {
      if (!Array.isArray(data)) throw new Error('Invalid purchase order list');
      if (!controller.signal.aborted) setOrders(data);
    }).catch(err => { if (!controller.signal.aborted) setError(err.response?.status === 404 ? 'The purchase order service is not available. Restart the updated backend and retry.' : err.response ? purchaseError(err) : 'Could not load purchase orders. Check the service and retry.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogLoading(true); setCatalogError('');
    Promise.all([api.get('/suppliers', { signal: controller.signal, timeout: 90000 }), api.get('/medicines', { signal: controller.signal, timeout: 90000 })])
      .then(([supplierList, catalog]) => { if (!controller.signal.aborted) { setSuppliers(supplierList.data); setMedicines(catalog.data); } })
      .catch(() => { if (!controller.signal.aborted) setCatalogError('Suppliers and medicines could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => { if (params.get('new') === '1') setShowNew(true); }, [params]);
  useEffect(() => { if (selected) { setQuantities(Object.fromEntries(selected.items.map(item => [item.id, item.quantity]))); setFreeQuantities(Object.fromEntries(selected.items.map(item => [item.id, item.free_quantity || 0]))); setApprovalError(''); if (!detailDialog.current.open) detailDialog.current.showModal(); } }, [selected]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return orders.filter(order => (filter === 'all' || order.status === filter) && (!term || [purchaseOrderNumber(order.id), order.supplier_name, ...order.items.flatMap(item => [item.medicine_name, item.sku])].some(value => value.toLowerCase().includes(term))));
  }, [orders, search, filter]);
  const pages = Math.max(1, Math.ceil(filtered.length / 25));
  const currentPage = Math.min(page, pages);
  const now = new Date();
  const thisMonth = orders.filter(order => { const created = purchaseDate(order.created_at); return created.getMonth() === now.getMonth() && created.getFullYear() === now.getFullYear() && order.currency === currency && order.status !== 'cancelled'; });
  const monthTotal = thisMonth.reduce((sum, order) => sum + Math.round(Number(order.total_amount) * 100), 0) / 100;
  const stats = [
    { title: 'Total Orders', value: orders.length.toLocaleString(), icon: 'cart-shopping', tone: 'blue' },
    { title: 'Pending Approval', value: orders.filter(order => order.status === 'pending_approval').length.toLocaleString(), icon: 'hourglass', tone: 'yellow' },
    { title: 'Units Ordered', value: orders.filter(order => order.status !== 'cancelled').reduce((sum, order) => sum + order.items.reduce((n, item) => n + item.quantity + Number(item.free_quantity || 0), 0), 0).toLocaleString(), icon: 'boxes-stacked', tone: 'green' },
    { title: `Priced Orders This Month (${currency})`, value: formatMoney(monthTotal), icon: 'money-bill-wave', tone: 'sky' },
  ];
  const orderMoney = (value, order) => value == null ? 'Not priced' : new Intl.NumberFormat(locale, { style: 'currency', currency: order.currency }).format(Number(value));
  function closeNew() {
    setShowNew(false);
    if (params.has('new')) { const next = new URLSearchParams(params); next.delete('new'); setParams(next, { replace: true }); }
  }
  function created(order) {
    closeNew(); setNotice(`${purchaseOrderNumber(order.id)} created and awaiting approval.`);
    setOrders(previous => [order, ...previous.filter(item => item.id !== order.id)]);
    setSelected(order); setSearch(''); setFilter('all'); setPage(1); setReload(value => value + 1);
  }
  async function approve() {
    if (approving) return;
    if (selected.items.some(item => !/^[1-9]\d*$/.test(String(quantities[item.id])) || Number(quantities[item.id]) > 2147483647)) { setApprovalError('Enter a positive whole quantity for every medicine.'); return; }
    setApproving(true); setApprovalError('');
    try {
      const { data } = await api.post(`/purchase-orders/${selected.id}/approve`, { items: selected.items.map(item => ({ order_item_id: item.id, quantity: Number(quantities[item.id]), free_quantity: Number(freeQuantities[item.id] || 0) })) });
      setOrders(previous => previous.map(order => order.id === data.id ? data : order)); setSelected(data);
      setNotice(`${purchaseOrderNumber(data.id)} approved. Stock changes only when received.`);
    } catch (err) { setApprovalError(purchaseError(err)); } finally { setApproving(false); }
  }
  return <section className="dashboard-page purchase-orders-page">
    <header className="dashboard-header"><div className="purchase-orders-title"><h1>{title}</h1><span className="purchase-orders-count">{loading || error ? '—' : orders.length.toLocaleString()} total orders</span></div><div className="dashboard-buttons"><button type="button" className="stock-btn" disabled={loading} onClick={() => setReload(value => value + 1)}>Refresh</button><button type="button" className="purchase-btn" onClick={() => setShowNew(true)}><i className="fa-solid fa-plus" aria-hidden="true" /> New Purchase Order</button></div></header>
    {canApprove && <div className="purchase-order-workflow"><button type="button" className="filter-button" onClick={() => { setFilter('pending_approval'); setPage(1); }}>Awaiting approval ({orders.filter(order => order.status === 'pending_approval').length})</button><button type="button" className="filter-button" onClick={() => { setFilter('approved'); setPage(1); }}>Awaiting delivery ({orders.filter(order => order.status === 'approved').length})</button><button type="button" className="filter-button" onClick={() => { setFilter('all'); setPage(1); }}>All orders</button></div>}
    {canApprove && <p className="purchase-order-note">Admin approval queue: {orders.filter(order => order.status === 'pending_approval').length} awaiting your review. Open an order to adjust quantities and approve.</p>}
    {notice && <p role="status" className="purchase-order-success">{notice}</p>}
    <section className="dashboard-cards" aria-label="Purchase order summary">{stats.map(stat => <article className="dashboard-card" key={stat.title}><p className="stat-label">{stat.title}</p><div className="stat-value-row"><strong>{loading || error ? '—' : stat.value}</strong></div><span className={`stat-icon ${stat.tone}`}><i className={`fa-solid fa-${stat.icon}`} aria-hidden="true" /></span></article>)}</section>
    {thisMonth.some(order => order.total_amount == null) && <p className="purchase-order-note">Monthly value includes fully priced orders only. Some orders are awaiting prices.</p>}
    <section className="dashboard-panel" aria-labelledby="purchase-order-list-title"><div className="panel-header"><h2 id="purchase-order-list-title">Purchase Order List</h2><div className="purchase-order-list-tools"><input type="search" aria-label="Search purchase orders" placeholder="Search order, supplier or medicine" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /><select aria-label="Filter purchase orders by status" value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }}><option value="all">All statuses</option>{[...new Set(['pending_approval', 'approved', 'partially_received', ...orders.map(order => order.status)])].map(status => <option key={status} value={status}>{purchaseStatus(status)}</option>)}</select></div></div>
      {loading ? <p className="purchase-order-empty" role="status">Loading purchase orders…</p> : error ? <p className="purchase-order-empty purchase-order-error" role="alert">{error} <button type="button" onClick={() => setReload(value => value + 1)}>Retry</button></p> : <><div className="table-scroll"><table className="dashboard-table purchase-orders-table" aria-label="Purchase orders"><thead><tr><th scope="col">PO ID</th><th scope="col">Supplier</th><th scope="col">Medicines</th><th scope="col">Created</th><th scope="col">Expected delivery</th><th scope="col">Status</th><th scope="col" className="purchase-orders-price">Estimated total</th><th scope="col">Action</th></tr></thead><tbody>{filtered.slice((currentPage - 1) * 25, currentPage * 25).map(order => <tr key={order.id}><td><button type="button" className="purchase-order-link" onClick={() => setSelected(order)}>{purchaseOrderNumber(order.id)}</button></td><td>{order.supplier_name}</td><td>{order.items.length} {order.items.length === 1 ? 'medicine' : 'medicines'} · {order.items.reduce((n, item) => n + item.quantity + Number(item.free_quantity || 0), 0)} units</td><td>{purchaseDate(order.created_at).toLocaleDateString()}</td><td>{order.expected_delivery ? new Date(`${order.expected_delivery}T12:00:00`).toLocaleDateString() : 'Not specified'}</td><td><span className={`purchase-order-status ${order.status}`}>{purchaseStatus(order.status)}</span></td><td className="purchase-orders-price"><strong>{orderMoney(order.total_amount, order)}</strong></td><td><button type="button" className="purchase-order-link" onClick={() => setSelected(order)}>{canApprove && order.status === 'pending_approval' ? 'Review & approve' : canApprove && ['approved', 'ordered', 'partially_received'].includes(order.status) ? 'Review delivery' : 'View details'}</button></td></tr>)}{!filtered.length && <tr><td colSpan={8} className="purchase-order-empty">{orders.length ? 'No orders match your search or filter.' : 'No purchase orders yet. Create your first order to get started.'}</td></tr>}</tbody></table></div><div className="purchase-order-pagination"><span>{filtered.length} orders · Page {currentPage} of {pages}</span><div><button type="button" className="filter-button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button><button type="button" className="filter-button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next</button></div></div></>}
    </section>
    <NewPurchaseOrder referenceMedicine={location.state?.referenceMedicine} open={showNew} onClose={closeNew} onCreated={created} suppliers={suppliers} medicines={medicines} loading={catalogLoading} catalogError={catalogError} onRetry={() => setReload(value => value + 1)} />
    <dialog ref={detailDialog} className="purchase-order-dialog" aria-labelledby="purchase-order-detail-title" onClose={() => setSelected(null)} onCancel={() => setSelected(null)}>{selected && <><header className="purchase-order-modal-header"><div><p>Purchase Order</p><h2 id="purchase-order-detail-title">{purchaseOrderNumber(selected.id)}</h2></div><button type="button" className="purchase-order-icon-button" aria-label="Close purchase order details" onClick={() => detailDialog.current.close()}><i className="fa-solid fa-xmark" aria-hidden="true" /></button></header><div className="purchase-order-form-body"><dl className="purchase-order-detail-meta"><div><dt>Supplier</dt><dd>{selected.supplier_name}<small style={{display:'block'}}>GSTIN: {selected.supplier_gstin || 'Not provided'}</small></dd></div><div><dt>Status</dt><dd>{purchaseStatus(selected.status)}</dd></div><div><dt>Created</dt><dd>{purchaseDate(selected.created_at).toLocaleString()}</dd></div><div><dt>Expected delivery</dt><dd>{selected.expected_delivery || 'Not specified'}</dd></div><div><dt>Currency</dt><dd>{selected.currency}</dd></div></dl><div className="table-scroll"><table className="purchase-order-lines"><caption className="visually-hidden">Saved purchase order medicines</caption><thead><tr><th scope="col">Medicine</th><th scope="col">Quantity</th><th scope="col">Unit cost (excl. GST)</th><th scope="col">Deal / GST</th><th scope="col">Amount</th></tr></thead><tbody>{selected.items.map(item => <tr key={item.id}><td><strong>{item.medicine_name}</strong><small>{item.sku ? `${item.sku} · Batch ${item.batch_number}` : 'New item · details at delivery'} · {item.unit}</small></td><td>{canApprove && selected.status === 'pending_approval' ? <input aria-label={`Approved quantity for ${item.medicine_name}`} type="number" min="1" max="2147483647" step="1" value={quantities[item.id] ?? item.quantity} disabled={approving} onChange={event => setQuantities(previous => ({ ...previous, [item.id]: event.target.value }))} /> : item.quantity}</td><td>{orderMoney(item.unit_price, selected)}</td><td><label>Free units{canApprove && selected.status === 'pending_approval' ? <input type="number" min="0" max="2147483647" step="1" aria-label={`Approved free units for ${item.medicine_name}`} value={freeQuantities[item.id] ?? item.free_quantity ?? 0} disabled={approving} onChange={event => setFreeQuantities(previous => ({...previous, [item.id]:event.target.value}))} /> : `: ${item.free_quantity || 0}`}</label><small>{Number(item.discount_percent || 0)}% discount · {Number(item.gst_rate || 0)}% GST</small></td><td>{orderMoney(canApprove && selected.status === 'pending_approval' ? approvalLine(item, quantities[item.id], freeQuantities[item.id]) : item.line_total, selected)}</td></tr>)}</tbody></table></div>{selected.notes && <p className="purchase-order-saved-notes"><strong>Notes</strong>{selected.notes}</p>}<p className="purchase-order-note">{selected.status === 'pending_approval' ? 'Pending with Admin, including orders created by an admin. Review quantities and approve this order first. After delivery, use Review delivery below to enter batch, expiry, unit and prices before stock is added.' : 'Awaiting supplier delivery. An admin must review batch, expiry, units and prices in Stock Management → Review Delivery, then approve delivery to update medicines. Use the Review delivery button below to enter these details here.'}</p></div><footer className="purchase-order-modal-footer">{canApprove && ['approved', 'ordered', 'partially_received'].includes(selected.status) && <ReceiveStock orderId={selected.id} medicines={medicines} label="Review delivery · Batch, expiry & prices" onReceived={message => { setNotice(message); detailDialog.current.close(); setReload(value => value + 1); }} />}{approvalError && <p role="alert" className="purchase-order-error">{approvalError}</p>}{canApprove && selected.status === 'pending_approval' && <button type="button" className="purchase-btn" disabled={approving} onClick={approve}>{approving ? 'Approving…' : 'Save quantities & approve'}</button>}<div><span>Estimated total</span><strong>{orderMoney(canApprove && selected.status === 'pending_approval' ? approvalTotal(selected.items, quantities, freeQuantities) : selected.total_amount, selected)}</strong></div><button type="button" className="filter-button" onClick={() => detailDialog.current.close()}>Close</button></footer></>}</dialog>
  </section>;
}
