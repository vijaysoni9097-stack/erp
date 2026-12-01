"""GST-inclusive billing and supplier deal stock/accounting regressions."""
from datetime import date, timedelta
from decimal import Decimal
import unittest
from uuid import uuid4
from sqlalchemy import create_engine, inspect
import test_auth as auth
from test_auth import SessionLocal
import test_checkout as checkout
import test_purchase_orders as purchase
from app.models import Medicine, PharmacistProfile, Supplier
from app.migrations import migrate_gst_and_purchase_deals
from app.services.gst import inclusive_gst


class GstDealTests(unittest.TestCase):
    setUp = auth.AuthTests.setUp
    login = auth.AuthTests.login
    headers = auth.AuthTests.headers
    seed = checkout.CheckoutTests.seed
    payload = checkout.CheckoutTests.payload

    def test_inclusive_gst_discount_payment_and_immutable_invoice(self):
        mid = self.seed(stock=10)
        with SessionLocal() as db:
            m = db.get(Medicine, mid)
            m.selling_price = Decimal('118'); m.gst_rate = Decimal('18'); m.hsn_code = '3004'
            db.commit()
        headers = self.headers()
        p = self.payload(mid)
        p['items'][0]['discount_percent'] = '10'
        p['payment'] = dict(method='upi', tendered='212.40', confirmed=True, reference='GST-test')
        response = self.client.post('/api/v1/sales/checkout', headers=headers, json=p)
        self.assertEqual(response.status_code, 201, response.text)
        invoice = response.json()
        for key, expected in [('subtotal', '180.00'), ('tax_amount', '32.40'), ('total_amount', '212.40')]:
            self.assertEqual(Decimal(invoice[key]), Decimal(expected))
        line = invoice['items'][0]
        self.assertEqual(Decimal(line['discount_amount']), Decimal('23.60'))
        self.assertEqual(Decimal(line['gst_amount']), Decimal('32.40'))
        self.assertEqual(line['hsn_code'], '3004')
        self.assertEqual(Decimal(invoice['payment']['amount']), Decimal('212.40'))
        with SessionLocal() as db:
            m = db.get(Medicine, mid); m.gst_rate = 5; m.hsn_code = '9999'; db.commit()
        replay = self.client.post('/api/v1/sales/checkout', headers=headers, json=p).json()
        self.assertEqual(replay['id'], invoice['id'])
        self.assertEqual(Decimal(replay['items'][0]['gst_rate']), 18)
        self.assertEqual(replay['items'][0]['hsn_code'], '3004')
        saved = self.client.get('/api/v1/sales', headers=headers).json()[0]
        self.assertEqual(Decimal(saved['tax_amount']), Decimal('32.40'))

    def test_rates_validation_and_rounding(self):
        self.assertEqual(inclusive_gst(Decimal('0.05'), Decimal('18')), (Decimal('0.04'), Decimal('0.01')))
        self.assertEqual(inclusive_gst(Decimal('0.03'), Decimal('18')), (Decimal('0.03'), Decimal('0.00')))
        self.assertEqual(inclusive_gst(Decimal('0.14'), Decimal('12')), (Decimal('0.12'), Decimal('0.02')))
        headers = self.headers(); mid = self.seed()
        for rate in ['-1', '100.01', '5.001', 'NaN']:
            r = self.client.patch(f'/api/v1/medicines/{mid}/details', headers=headers,
                json=dict(name='Test Medicine', gst_rate=rate))
            self.assertEqual(r.status_code, 422, r.text)
        r = self.client.patch(f'/api/v1/medicines/{mid}/details', headers=headers,
            json=dict(name='Test Medicine', gst_rate='12', hsn_code='3004'))
        self.assertEqual(r.status_code, 200, r.text)

    def test_mixed_rates_and_full_discount(self):
        mids = [self.seed(stock=10) for _ in range(3)]
        with SessionLocal() as db:
            for mid, price, rate in zip(mids, ['105', '112', '1.10'], ['5', '12', '0']):
                m = db.get(Medicine, mid); m.selling_price = Decimal(price); m.gst_rate = Decimal(rate)
            db.commit()
        headers = self.headers(); p = self.payload(mids[0])
        p['items'] = [dict(medicine_id=mid, quantity=1) for mid in mids]
        p['payment']['tendered'] = '218.10'
        r = self.client.post('/api/v1/sales/checkout', headers=headers, json=p)
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(Decimal(r.json()['subtotal']), Decimal('201.10'))
        self.assertEqual(Decimal(r.json()['tax_amount']), 17)
        p['request_id'] = str(uuid4()); p['payment']['tendered'] = '0.00'
        for item in p['items']: item['discount_percent'] = '100'
        r = self.client.post('/api/v1/sales/checkout', headers=headers, json=p)
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(Decimal(r.json()['tax_amount']), 0)
        self.assertEqual(Decimal(r.json()['total_amount']), 0)

    def test_supplier_gstin_normalization_validation_and_update(self):
        headers = self.headers()
        r = self.client.post('/api/v1/suppliers', headers=headers,
            json=dict(name='GST Supplier', gstin=' 27abcde1234f1z5 '))
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(r.json()['gstin'], '27ABCDE1234F1Z5')
        self.assertEqual(self.client.post('/api/v1/suppliers', headers=headers,
            json=dict(name='Invalid supplier', gstin='invalid')).status_code, 422)
        r = self.client.put(f"/api/v1/suppliers/{r.json()['id']}", headers=headers,
            json=dict(name='GST Supplier', gstin=''))
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(r.json()['gstin'])

    def test_discount_free_units_approval_receipts_and_retry(self):
        supplier, medicine = purchase.PurchaseOrderTests.seed(self)
        with SessionLocal() as db:
            db.get(PharmacistProfile, 1).role = 'admin'
            db.get(Supplier, supplier).gstin = '27ABCDE1234F1Z5'
            db.commit()
        headers = self.headers()
        p = purchase.PurchaseOrderTests.payload(self, supplier, medicine)
        p['items'][0].update(quantity=10, unit_price='100', free_quantity=1, discount_percent='10', gst_rate='12')
        r = self.client.post('/api/v1/purchase-orders', headers=headers, json=p)
        self.assertEqual(r.status_code, 201, r.text)
        order = r.json(); line_id = order['items'][0]['id']; oid = order['id']
        self.assertEqual(Decimal(order['total_amount']), 1008)
        self.assertEqual(order['supplier_gstin'], '27ABCDE1234F1Z5')
        self.assertEqual(self.client.post('/api/v1/purchase-orders', headers=headers, json=p).json()['id'], oid)
        r = self.client.post(f'/api/v1/purchase-orders/{oid}/approve', headers=headers,
            json=dict(items=[dict(order_item_id=line_id, quantity=20, free_quantity=2)]))
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(Decimal(r.json()['total_amount']), 2016)
        details = dict(batch_number='B01', expiry_date=str(date.today()+timedelta(days=90)),
            unit='number', purchase_price='81.82', selling_price='118', gst_rate='12', hsn_code='3004')
        url = f'/api/v1/purchase-orders/{oid}/receipts'
        receipt = dict(request_id=str(uuid4()), items=[dict(order_item_id=line_id, quantity=20, free_quantity=0, **details)])
        r = self.client.post(url, headers=headers, json=receipt)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['status'], 'partially_received')
        self.assertEqual(self.client.post(url, headers=headers, json=receipt).status_code, 200)
        pending = self.client.get('/api/v1/purchase-orders/pending-receipt', headers=headers).json()[0]['items'][0]
        self.assertEqual(pending['remaining_quantity'], 0)
        self.assertEqual(pending['remaining_free_quantity'], 2)
        receipt['request_id'] = str(uuid4()); receipt['items'][0].update(quantity=0, free_quantity=3)
        self.assertEqual(self.client.post(url, headers=headers, json=receipt).status_code, 422)
        receipt['items'][0]['free_quantity'] = 2
        r = self.client.post(url, headers=headers, json=receipt)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['status'], 'received')
        self.assertEqual(self.client.post(url, headers=headers, json=receipt).status_code, 200)
        with SessionLocal() as db:
            m = db.get(Medicine, medicine)
            self.assertEqual(m.stock_quantity, 29)  # 7 opening + 20 paid + 2 free, despite retries.
            self.assertEqual(m.gst_rate, 12)
        p['items'][0]['free_quantity'] = 9
        self.assertEqual(self.client.post('/api/v1/purchase-orders', headers=headers, json=p).status_code, 409)

    def test_additive_migration_preserves_legacy_rows_and_is_idempotent(self):
        engine = create_engine('sqlite://')
        with engine.begin() as conn:
            conn.exec_driver_sql('CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT)')
            conn.exec_driver_sql("INSERT INTO suppliers VALUES (1, 'Legacy supplier')")
            conn.exec_driver_sql('CREATE TABLE medicines (id INTEGER PRIMARY KEY, stock_quantity INTEGER)')
            conn.exec_driver_sql('INSERT INTO medicines VALUES (1, 25)')
            conn.exec_driver_sql('CREATE TABLE sale_items (id INTEGER PRIMARY KEY, line_total NUMERIC(12,2))')
            conn.exec_driver_sql('INSERT INTO sale_items VALUES (1, 112)')
            conn.exec_driver_sql('CREATE TABLE purchase_orders (id INTEGER PRIMARY KEY, total_amount NUMERIC(12,2))')
            conn.exec_driver_sql('INSERT INTO purchase_orders VALUES (1, 100)')
            conn.exec_driver_sql('CREATE TABLE purchase_order_items (id INTEGER PRIMARY KEY, quantity INTEGER)')
            conn.exec_driver_sql('INSERT INTO purchase_order_items VALUES (1, 10)')
            conn.exec_driver_sql('CREATE TABLE purchase_receipt_items (id INTEGER PRIMARY KEY, quantity INTEGER)')
            conn.exec_driver_sql('INSERT INTO purchase_receipt_items VALUES (1, 5)')
        migrate_gst_and_purchase_deals(engine); migrate_gst_and_purchase_deals(engine)
        with engine.connect() as conn:
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT stock_quantity, gst_rate, hsn_code FROM medicines').one()), (25, 0, None))
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT name, gstin FROM suppliers').one()), ('Legacy supplier', None))
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT line_total, gst_rate, gst_amount FROM sale_items').one()), (112, 0, 0))
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT total_amount, supplier_gstin FROM purchase_orders').one()), (100, None))
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT quantity, free_quantity, discount_percent, gst_rate FROM purchase_order_items').one()), (10, 0, 0, 0))
            self.assertEqual(tuple(conn.exec_driver_sql('SELECT quantity, free_quantity FROM purchase_receipt_items').one()), (5, 0))
        engine.dispose()
