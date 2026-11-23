"""Provided directories stay separate from a shop's inventory and suppliers."""
import hashlib
import unittest
from uuid import uuid4

from sqlalchemy import func, select
import test_auth as auth
from test_auth import SessionLocal
from app.models import Medicine, PharmacistProfile, StockMovement, Supplier
from app.models.sync import SyncIdentity
from app.services.reference_library import DATA_PATH, load_library


class ReferenceLibraryTests(unittest.TestCase):
    setUp = auth.AuthTests.setUp
    login = auth.AuthTests.login
    headers = auth.AuthTests.headers

    def references(self, kind, headers):
        response = self.client.get(f'/api/v1/reference-library/{kind}', headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_bundled_snapshot_is_separate_and_has_no_inventory_fields(self):
        snapshot = load_library()
        self.assertGreater(len(snapshot.medicines), 0)
        self.assertGreater(len(snapshot.suppliers), 0)
        headers = self.headers()
        for kind, keys in [('medicines', {'id', 'name', 'generic_name', 'unit'}),
                           ('suppliers', {'id', 'name', 'contact_person', 'phone', 'email', 'address', 'local_supplier_id'})]:
            data = self.references(kind, headers)
            self.assertEqual(data['total'], data['supplied_count'])
            self.assertEqual(len(data['items']), 25)
            self.assertEqual(set(data['items'][0]), keys)
            self.assertEqual(self.client.get(f'/api/v1/reference-library/{kind}').status_code, 401)
        with SessionLocal() as db:
            for model in (Medicine, Supplier, StockMovement):
                self.assertEqual(db.scalar(select(func.count()).select_from(model)), 0)

    def test_search_pagination_validation_and_directory_permissions(self):
        headers = self.headers()
        first = self.references('medicines', headers)
        second = self.client.get('/api/v1/reference-library/medicines?page=2', headers=headers).json()
        self.assertFalse({row['id'] for row in first['items']} & {row['id'] for row in second['items']})
        name = first['items'][0]['name']
        found = self.client.get('/api/v1/reference-library/medicines', params={'search': name.lower()}, headers=headers).json()
        self.assertIn(first['items'][0]['id'], {row['id'] for row in found['items']})
        for query in ('page=0', 'page_size=101', 'search=' + 'x' * 151):
            self.assertEqual(self.client.get('/api/v1/reference-library/medicines?' + query, headers=headers).status_code, 422)
        missing = self.client.get('/api/v1/reference-library/medicines?search=no-match-unique-xyz', headers=headers).json()
        self.assertEqual(missing['items'], [])
        self.assertEqual(missing['total'], 0)
        with SessionLocal() as db:
            db.get(PharmacistProfile, 1).role = 'doctor'; db.commit()
        headers = self.headers()
        supplier = self.references('suppliers', headers)['items'][0]
        self.assertEqual(self.client.post(f"/api/v1/reference-library/suppliers/{supplier['id']}/add", headers=headers).status_code, 403)
        self.assertEqual(self.client.patch('/api/v1/reference-library/medicines', json={}, headers=headers).status_code, 405)

    def test_supplier_add_is_explicit_repeatable_and_leaves_reference_unchanged(self):
        before = hashlib.sha256(DATA_PATH.read_bytes()).hexdigest()
        headers = self.headers()
        reference = self.references('suppliers', headers)['items'][0]
        url = f"/api/v1/reference-library/suppliers/{reference['id']}/add"
        self.assertEqual(self.client.post(url).status_code, 401)
        response = self.client.post(url, headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertFalse(result['already_added'])
        supplier_id = result['supplier']['id']
        with SessionLocal() as db:
            db.get(Supplier, supplier_id).phone = 'Shop-specific contact'; db.commit()
        repeated = self.client.post(url, headers=headers).json()
        self.assertTrue(repeated['already_added'])
        self.assertEqual(repeated['supplier']['id'], supplier_id)
        self.assertEqual(repeated['supplier']['phone'], 'Shop-specific contact')
        listed = self.references('suppliers', headers)['items'][0]
        self.assertEqual(listed['local_supplier_id'], supplier_id)
        self.assertEqual(listed['phone'], reference['phone'])
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(Supplier)), 1)
            self.assertEqual(db.scalar(select(func.count()).select_from(Medicine)), 0)
        self.assertEqual(hashlib.sha256(DATA_PATH.read_bytes()).hexdigest(), before)

    def test_existing_supplier_matches_without_overwrite_and_archived_name_is_protected(self):
        headers = self.headers()
        reference = self.references('suppliers', headers)['items'][0]
        url = f"/api/v1/reference-library/suppliers/{reference['id']}/add"
        with SessionLocal() as db:
            supplier = Supplier(name=reference['name'], phone='Local phone')
            db.add(supplier); db.commit(); supplier_id = supplier.id
        response = self.client.post(url, headers=headers).json()
        self.assertTrue(response['already_added'])
        self.assertEqual(response['supplier']['phone'], 'Local phone')
        with SessionLocal() as db:
            db.add(SyncIdentity(entity='suppliers', local_id=supplier_id, cloud_id=str(uuid4()), deleted=True)); db.commit()
        self.assertEqual(self.client.post(url, headers=headers).status_code, 409)
        self.assertEqual(self.client.post('/api/v1/reference-library/suppliers/not-found/add', headers=headers).status_code, 404)

    def test_directory_medicine_is_ordered_as_provisional_without_stock(self):
        headers = self.headers()
        medicine = self.references('medicines', headers)['items'][0]
        supplier = self.references('suppliers', headers)['items'][0]
        added = self.client.post(f"/api/v1/reference-library/suppliers/{supplier['id']}/add", headers=headers).json()
        response = self.client.post('/api/v1/purchase-orders', headers=headers, json=dict(
            request_id=str(uuid4()), supplier_id=added['supplier']['id'], currency='INR',
            items=[dict(medicine_name=medicine['name'], unit=medicine['unit'], quantity=1)]))
        self.assertEqual(response.status_code, 201, response.text)
        self.assertIsNone(response.json()['items'][0]['medicine_id'])
        with SessionLocal() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(Medicine)), 0)
            self.assertEqual(db.scalar(select(func.count()).select_from(StockMovement)), 0)
