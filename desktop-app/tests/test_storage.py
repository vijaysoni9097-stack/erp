"""Backups must release file handles before Windows can move or remove files."""
from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from storage import snapshot, validate_backup


class StorageTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(prefix='pharma-storage-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.source = self.root / 'source.sqlite3'
        with closing(sqlite3.connect(self.source)) as db, db:
            for table in ('employee_table', 'medicines', 'sales', 'customers'):
                db.execute(f'CREATE TABLE {table} (id INTEGER PRIMARY KEY)')
            db.execute('INSERT INTO medicines VALUES (1)')

    def track_connections(self):
        connections = []
        connect = sqlite3.connect

        def tracked(*args, **kwargs):
            connection = connect(*args, **kwargs)
            connections.append(connection)
            # Cleanup also releases handles if the regression returns.
            self.addCleanup(connection.close)
            return connection

        return connections, patch('storage.sqlite3.connect', side_effect=tracked)

    def assert_closed(self, connections):
        self.assertTrue(connections)
        for connection in connections:
            with self.assertRaises(sqlite3.ProgrammingError):
                connection.execute('SELECT 1')

    def test_validation_releases_the_backup_file(self):
        connections, tracked = self.track_connections()
        with tracked:
            self.assertEqual(validate_backup(self.source), self.source)
        self.assert_closed(connections)
        self.source.unlink()

    def test_invalid_backup_releases_the_file_after_error(self):
        invalid = self.root / 'invalid.sqlite3'
        invalid.write_text('not a database')
        connections, tracked = self.track_connections()
        with tracked, self.assertRaises(ValueError):
            validate_backup(invalid)
        self.assert_closed(connections)
        invalid.unlink()

    def test_snapshot_closes_all_handles_and_preserves_records(self):
        destination = self.root / 'backup.sqlite3'
        connections, tracked = self.track_connections()
        with tracked:
            self.assertEqual(snapshot(self.source, destination), destination)
        self.assert_closed(connections)
        with closing(sqlite3.connect(destination)) as db:
            self.assertEqual(db.execute('SELECT id FROM medicines').fetchall(), [(1,)])
        destination.unlink()
        self.source.unlink()
