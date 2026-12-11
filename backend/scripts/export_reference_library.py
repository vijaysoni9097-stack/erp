"""Export the project's existing catalog as a separate shared reference snapshot.

Reads the configured PostgreSQL source in a read-only transaction. Only medicine
descriptions/units and supplier contact fields are exported, never stock, batches,
prices, customers or credentials. Run explicitly when refreshing the supplied list.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from uuid import NAMESPACE_URL, uuid5

from dotenv import dotenv_values
import psycopg
from psycopg.rows import dict_row
from sqlalchemy.engine import make_url

ROOT = Path(__file__).resolve().parents[1]


def clean(value):
    return ' '.join(str(value or '').split()) or None


def snapshot(medicines, suppliers):
    medicine_rows = {}
    for row in medicines:
        values = dict(name=clean(row['name']), generic_name=clean(row.get('generic_name')),
                      unit=clean(row.get('unit')) or 'number')
        if not values['name']:
            continue
        key = json.dumps([str(value or '').casefold() for value in values.values()], ensure_ascii=False)
        medicine_rows.setdefault(key, dict(id=str(uuid5(NAMESPACE_URL, 'erp-reference-medicine:' + key)), **values))
    supplier_rows = {}
    for row in suppliers:
        values = {key: clean(row.get(key)) for key in ('name', 'contact_person', 'phone', 'email', 'address')}
        if not values['name']:
            continue
        key = values['name'].casefold()
        supplier_rows.setdefault(key, dict(id=str(uuid5(NAMESPACE_URL, 'erp-reference-supplier:' + key)), **values))
    return dict(version=1, source='Existing project catalog',
                exported_at=datetime.now(timezone.utc).isoformat(),
                medicines=sorted(medicine_rows.values(), key=lambda row: (row['name'].casefold(), row['id'])),
                suppliers=sorted(supplier_rows.values(), key=lambda row: row['name'].casefold()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, default=ROOT / '.env')
    parser.add_argument('--output', type=Path, default=ROOT / 'app/data/reference-library.json')
    args = parser.parse_args()
    cfg = dotenv_values(args.config)
    url = make_url(cfg['DATABASE_URL'])
    if url.get_backend_name() != 'postgresql':
        raise SystemExit('Reference export expects the configured project PostgreSQL database')
    schema = cfg.get('DATABASE_SCHEMA', 'erp_app')
    if not re.fullmatch(r'[a-z][a-z0-9_]{0,62}', schema):
        raise SystemExit('Invalid database schema')
    with psycopg.connect(url.set(drivername='postgresql').render_as_string(hide_password=False),
                         connect_timeout=15, row_factory=dict_row) as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        db.execute('SET LOCAL statement_timeout = 30000')
        medicines = db.execute(f'''SELECT name, generic_name, unit FROM "{schema}".medicines m
            WHERE NOT EXISTS (SELECT 1 FROM "{schema}".sync_identities s
              WHERE s.entity='medicines' AND s.local_id=m.id AND s.deleted)
            ORDER BY m.id''').fetchall()
        suppliers = db.execute(f'''SELECT name, contact_person, phone, email, address FROM "{schema}".suppliers v
            WHERE NOT EXISTS (SELECT 1 FROM "{schema}".sync_identities s
              WHERE s.entity='suppliers' AND s.local_id=v.id AND s.deleted)
            ORDER BY v.id''').fetchall()
        db.rollback()
    data = snapshot(medicines, suppliers)
    if not data['medicines'] or not data['suppliers']:
        raise SystemExit('Source is empty; refusing to replace the provided reference list')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({kind: len(data[kind]) for kind in ('medicines', 'suppliers')}))


if __name__ == '__main__':
    main()
