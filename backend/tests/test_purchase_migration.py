"""Upgrade populated pre-provisional purchasing tables without losing references."""
import unittest

import test_auth  # Sets isolated application configuration before importing models.
from sqlalchemy import MetaData, create_engine, inspect
from app.database import Base
from app.migrations import migrate_provisional_purchase_items


class PurchaseMigrationTests(unittest.TestCase):
    def test_populated_legacy_schema_upgrade_and_repeat(self):
        engine = create_engine('sqlite://')
        self.addCleanup(engine.dispose)
        legacy = MetaData()
        for table in Base.metadata.sorted_tables:
            table.to_metadata(legacy)
        for table, columns in {'purchase_orders': ['total_amount'],
                               'purchase_order_items': ['medicine_id', 'unit_price', 'line_total']}.items():
            for name in columns:
                legacy.tables[table].c[name].nullable = False
        legacy.tables['purchase_order_items']._columns.remove(legacy.tables['purchase_order_items'].c.unit)
        receipts = legacy.tables['purchase_receipt_items']
        for constraint in list(receipts.foreign_key_constraints):
            if 'medicine_id' in constraint.columns:
                receipts.constraints.remove(constraint)
        receipts._columns.remove(receipts.c.medicine_id)
        legacy.create_all(engine)
        with engine.begin() as connection:
            connection.exec_driver_sql("INSERT INTO suppliers (id, name) VALUES (1, 'Supplier')")
            connection.exec_driver_sql("INSERT INTO medicines (id, name, sku, batch_number, expiry_date, purchase_price, selling_price, unit, stock_quantity, reorder_level) VALUES (1, 'Medicine', 'SKU-1', 'B1', '2099-01-01', 3, 5, 'tablet', 3, 10)")
            connection.exec_driver_sql("INSERT INTO purchase_orders (id, request_id, request_hash, created_by, supplier_id, supplier_name, currency, status, total_amount) VALUES (1, 'old-order', 'hash', 1, 1, 'Supplier', 'INR', 'partially_received', 9)")
            connection.exec_driver_sql("INSERT INTO purchase_order_items (id, order_id, medicine_id, medicine_name, sku, batch_number, quantity, unit_price, line_total) VALUES (1, 1, 1, 'Medicine snapshot', 'SKU-1', 'B1', 3, 3, 9)")
            connection.exec_driver_sql("INSERT INTO purchase_receipts (id, request_id, request_hash, order_id, created_by) VALUES (1, 'old-receipt', 'hash', 1, 1)")
            connection.exec_driver_sql("INSERT INTO purchase_receipt_items (id, receipt_id, order_item_id, quantity) VALUES (1, 1, 1, 2)")
        migrate_provisional_purchase_items(engine)
        migrate_provisional_purchase_items(engine)
        with engine.begin() as connection:
            self.assertEqual(connection.exec_driver_sql('PRAGMA foreign_keys').scalar(), 1)
            self.assertEqual(connection.exec_driver_sql('PRAGMA foreign_key_check').all(), [])
            row = connection.exec_driver_sql('SELECT medicine_name, quantity, unit_price, unit FROM purchase_order_items WHERE id=1').one()
            self.assertEqual(tuple(row), ('Medicine snapshot', 3, 3, 'tablet'))
            self.assertEqual(connection.exec_driver_sql('SELECT order_item_id, quantity, medicine_id FROM purchase_receipt_items').one(), (1, 2, None))
            connection.exec_driver_sql('UPDATE purchase_orders SET total_amount=NULL WHERE id=1')
            connection.exec_driver_sql("INSERT INTO purchase_order_items (order_id, medicine_id, medicine_name, sku, batch_number, unit, quantity, unit_price, line_total) VALUES (1, NULL, 'Unlisted', '', '', 'bottle', 1, NULL, NULL)")
            self.assertEqual(connection.exec_driver_sql('SELECT COUNT(*) FROM purchase_order_items').scalar(), 2)
            self.assertIn('ix_purchase_order_items_order_id', {index['name'] for index in inspect(connection).get_indexes('purchase_order_items')})
