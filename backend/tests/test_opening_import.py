"""Opening quantities/cash import atomically with downloadable sample CSVs."""
import csv
import io
import unittest
from sqlalchemy import func, select, event
from sqlalchemy.exc import IntegrityError
import test_auth as auth
from test_auth import SessionLocal
from app.database import engine
from app.models import DataImport, Medicine, OpeningCash, PharmacistProfile, Sale, StockMovement, Supplier
from app.models.data_import import OpeningStockEntry


class OpeningImportTests(unittest.TestCase):
    setUp = auth.AuthTests.setUp
    login = auth.AuthTests.login
    headers = auth.AuthTests.headers

    def admin_headers(self):
        with SessionLocal() as db:
            db.get(PharmacistProfile, 1).role = 'superadmin'; db.commit()
        return self.headers()

    def post(self, kind, content, headers, preview=False):
        return self.client.post('/api/v1/data-import' + ('/preview' if preview else ''), headers=headers,
            json=dict(kind=kind, filename='opening.csv', content=content))

    def sample(self, kind, headers):
        response = self.client.get(f'/api/v1/data-import/templates/{kind}?sample=true', headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        rows = list(csv.DictReader(io.StringIO(response.text)))
        self.assertEqual(len(rows), 1)
        return response.text

    def test_all_templates_blank_and_sample_and_bulk_suppliers(self):
        headers = self.admin_headers()
        for kind in ('suppliers', 'medicines', 'opening_stock', 'opening_cash', 'customers', 'sales', 'opening_balances'):
            self.sample(kind, headers)
            blank = self.client.get(f'/api/v1/data-import/templates/{kind}', headers=headers)
            self.assertEqual(list(csv.DictReader(io.StringIO(blank.text))), [])
        sample = self.sample('suppliers', headers)
        content = sample + 'Another Supplier,,,,\r\n'
        self.assertTrue(self.post('suppliers', content, headers, preview=True).json()['valid'])
        self.assertEqual(self.post('suppliers', content, headers).json()['imported'], 2)

    def test_new_and_existing_unused_stock_and_safe_retry(self):
        headers = self.admin_headers()
        sample = self.sample('medicines', headers)
        data = next(csv.DictReader(io.StringIO(sample))); data['stock_quantity'] = '0'
        output = io.StringIO(); writer = csv.DictWriter(output, fieldnames=data); writer.writeheader(); writer.writerow(data)
        self.assertEqual(self.post('medicines', output.getvalue(), headers).status_code, 200)
        content = 'sku,stock_quantity\nEXAMPLE-001,12\n'
        preview = self.post('opening_stock', content, headers, preview=True)
        self.assertTrue(preview.json()['valid'], preview.text)
        response = self.post('opening_stock', content, headers)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(self.post('opening_stock', content, headers).json()['already_imported'])
        self.assertEqual(self.post('opening_stock', content.replace(',12', ',13'), headers).status_code, 422)
        new = self.sample('opening_stock', headers).replace('EXAMPLE-001', 'EXAMPLE-002')
        response = self.post('opening_stock', new, headers)
        self.assertEqual(response.status_code, 200, response.text)
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.sum(Medicine.stock_quantity))), 37)
            self.assertEqual(db.scalar(select(func.count()).select_from(StockMovement)), 2)
            self.assertEqual(db.scalar(select(func.count()).select_from(OpeningStockEntry)), 2)

    def test_cash_is_one_baseline_not_sales_and_replay_does_not_add_it_twice(self):
        headers = self.admin_headers(); sample = self.sample('opening_cash', headers)
        preview = self.post('opening_cash', sample, headers, preview=True)
        self.assertTrue(preview.json()['valid'], preview.text)
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(OpeningCash)), 0)
        response = self.post('opening_cash', sample, headers)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(self.post('opening_cash', sample, headers).json()['already_imported'])
        self.assertEqual(self.post('opening_cash', sample.replace('1000.00', '2000.00'), headers).status_code, 422)
        saved = self.client.get('/api/v1/data-import/opening-cash', headers=headers).json()
        self.assertEqual(saved['amount'], '1000.00'); self.assertEqual(saved['currency'], 'INR')
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(Sale)), 0)
            self.assertEqual(db.scalar(select(func.count()).select_from(StockMovement)), 0)
        with SessionLocal() as db:
            db.get(PharmacistProfile, 1).role = 'pharmacist'; db.commit()
        self.assertEqual(self.client.get('/api/v1/data-import/opening-cash', headers=self.headers()).status_code, 403)

    def test_cash_multiple_rows_negative_future_and_partial_stock_files_fail(self):
        headers = self.admin_headers(); sample = self.sample('opening_cash', headers)
        self.assertEqual(self.post('opening_cash', sample + sample.splitlines()[1] + '\n', headers).status_code, 422)
        self.assertEqual(self.post('opening_cash', sample.replace('1000.00', '-1'), headers).status_code, 422)
        future = sample.replace(next(csv.DictReader(io.StringIO(sample)))['as_of'], '2099-01-01T00:00:00Z')
        self.assertEqual(self.post('opening_cash', future, headers).status_code, 422)
        stock = self.sample('opening_stock', headers)
        invalid = stock + 'MISSING,2,,,,,,,,,\n'
        self.assertEqual(self.post('opening_stock', invalid, headers).status_code, 422)
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(Medicine)), 0)
            self.assertEqual(db.scalar(select(func.count()).select_from(OpeningCash)), 0)

    def test_database_failure_rolls_back_new_stock_and_receipt(self):
        headers = self.admin_headers(); content = self.sample('opening_stock', headers)
        def fail(conn, cursor, statement, parameters, context, executemany):
            if statement.startswith('INSERT INTO opening_stock_entries '):
                raise IntegrityError(statement, parameters, Exception('simulated failure'))
        event.listen(engine, 'before_cursor_execute', fail)
        try:
            self.assertEqual(self.post('opening_stock', content, headers).status_code, 409)
        finally:
            event.remove(engine, 'before_cursor_execute', fail)
        with SessionLocal() as db:
            for model in (Medicine, StockMovement, DataImport, OpeningStockEntry):
                self.assertEqual(db.scalar(select(func.count()).select_from(model)), 0)
