import assert from 'node:assert/strict';
import { gstLine } from '../src/services/gst.js';
import { purchaseLineTotal, purchasePayload } from '../src/services/purchaseOrders.js';
assert.deepEqual(gstLine('118', 2, '10', '18'), {gross:236, discount:23.6, total:212.4, taxable:180, gst:32.4});
assert.deepEqual(gstLine('112', 1, 0, 12), {gross:112, discount:0, total:112, taxable:100, gst:12});
assert.equal(gstLine('.14', 1, 0, 12).gst, .02);
assert.equal(gstLine('.05', 1, 0, 18).gst, .01);
assert.equal(gstLine('118', 1, 100, 18).gst, 0);
assert.equal(gstLine('100', 1, 0, 0).total, 100);
for (const rate of [-1, 100.01, 5.001, '', 'NaN']) assert.equal(gstLine(100, 1, 0, rate), null);
const deal = {medicine_id:1, quantity:'10', free_quantity:'1', unit_price:'100', discount_percent:'10', gst_rate:'12'};
assert.equal(purchaseLineTotal(deal), 100800);
assert.equal(purchaseLineTotal({...deal, free_quantity:'99'}), 100800); // Free stock is never billed.
assert.equal(purchaseLineTotal({...deal, quantity:'20', free_quantity:'2'}), 201600);
assert.equal(purchaseLineTotal({...deal, discount_percent:'100'}), 0);
for (const changes of [{free_quantity:-1}, {free_quantity:1.5}, {discount_percent:101}, {gst_rate:5.001}, {quantity:2147483647, free_quantity:1}]) assert.throws(() => purchaseLineTotal({...deal,...changes}));
const payload = purchasePayload({request_id:'id', supplier_id:'1', notes:'', items:[deal]}, 'INR');
assert.deepEqual(payload.items[0], {medicine_id:1, quantity:10, free_quantity:1, discount_percent:'10.00', gst_rate:'12.00', unit_price:'100.00'});
// Summing paise preserves inclusive totals for mixed rates and discounted lines.
const lines = [gstLine('105',1,0,5),gstLine('112',1,0,12),gstLine('1.10',1,0,0)];
assert.equal(lines.reduce((n,l)=>n+Math.round(l.taxable*100),0),20110);
assert.equal(lines.reduce((n,l)=>n+Math.round(l.gst*100),0),1700);
assert.equal(lines.reduce((n,l)=>n+Math.round(l.total*100),0),21810);
console.log('GST and purchase deals passed: inclusive tax, paise rounding, mixed rates, discount limits and unbilled free units.');
