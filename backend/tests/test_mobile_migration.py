"""Legacy identities/sessions survive migration; shared phones are not usernames."""
import unittest
import test_auth
from sqlalchemy import MetaData, create_engine, inspect
from app.database import Base
from app.migrations import migrate_mobile_login


class MobileMigrationTests(unittest.TestCase):
    def test_legacy_email_constraint_and_mobile_backfill_preserve_sessions(self):
        engine = create_engine('sqlite://')
        self.addCleanup(engine.dispose)
        metadata = MetaData()
        for table in Base.metadata.sorted_tables:
            table.to_metadata(metadata)
        employee = metadata.tables['employee_table']
        employee.c.email.nullable = False
        for index in list(employee.indexes):
            if 'login_mobile' in index.columns:
                employee.indexes.remove(index)
        employee._columns.remove(employee.c.login_mobile)
        metadata.create_all(engine)
        with engine.begin() as db:
            for number, phone in enumerate(('9876543210', '+91 98765 43210', '91234 56780', 'legacy text'), 1):
                db.exec_driver_sql('''INSERT INTO employee_table
                    (id, first_name, last_name, email, phone, license_number, pharmacy_name, role,
                     password_hash, pin_login_enabled, biometric_login_enabled)
                    VALUES (?, 'Legacy', 'User', ?, ?, ?, 'Shop', 'pharmacist', 'retained-hash', 0, 0)''',
                    (number, f'legacy{number}@example.com', phone, f'LIC-{number}'))
            db.exec_driver_sql("INSERT INTO auth_sessions (profile_id, token_hash, expires_at) VALUES (1, 'retained-session', '2099-01-01')")
        migrate_mobile_login(engine)
        migrate_mobile_login(engine)
        with engine.begin() as db:
            rows = db.exec_driver_sql('SELECT id, phone, login_mobile, password_hash FROM employee_table ORDER BY id').all()
            self.assertIsNone(rows[0].login_mobile)
            self.assertIsNone(rows[1].login_mobile)
            self.assertEqual(rows[2].login_mobile, '+919123456780')
            self.assertIsNone(rows[3].login_mobile)
            self.assertEqual(rows[0].password_hash, 'retained-hash')
            self.assertEqual(db.exec_driver_sql('SELECT profile_id, token_hash FROM auth_sessions').one(), (1, 'retained-session'))
            self.assertEqual(db.exec_driver_sql('PRAGMA foreign_key_check').all(), [])
            self.assertEqual(db.exec_driver_sql('PRAGMA foreign_keys').scalar(), 1)
            self.assertTrue(next(c for c in inspect(db).get_columns('employee_table') if c['name'] == 'email')['nullable'])
            db.exec_driver_sql('UPDATE employee_table SET email=NULL WHERE id=3')
