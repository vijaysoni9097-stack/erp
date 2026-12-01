"""Idempotent SQLite upgrade for the employee profile table."""
from sqlalchemy import inspect


def migrate_employee_table(engine):
    tables = inspect(engine).get_table_names()
    if 'pharmacist_profiles' not in tables and 'employee_table' not in tables:
        return
    if engine.dialect.name == 'postgresql':
        if 'pharmacist_profiles' in tables:
            raise RuntimeError('Legacy PostgreSQL profiles require an explicit migration')
        from app.models import Employee
        columns = {c['name'] for c in inspect(engine).get_columns('employee_table')}
        if not (set(Employee.__table__.columns.keys()) - {'login_mobile'}).issubset(columns):
            raise RuntimeError('PostgreSQL employee schema requires an explicit migration')
        return
    if engine.dialect.name != 'sqlite':
        raise RuntimeError('Unsupported database')
    if 'pharmacist_profiles' in tables and 'employee_table' in tables:
        raise RuntimeError('Both profile tables exist; reconcile them before upgrading')
    with engine.connect() as connection:
        connection.exec_driver_sql('BEGIN IMMEDIATE')
        try:
            if 'pharmacist_profiles' in inspect(connection).get_table_names():
                # SQLite updates the auth_sessions foreign key when renaming the table.
                connection.exec_driver_sql('ALTER TABLE pharmacist_profiles RENAME TO employee_table')
            columns = {column['name'] for column in inspect(connection).get_columns('employee_table')}
            additions = {
                'role': "VARCHAR(30) NOT NULL DEFAULT 'pharmacist' CHECK (role IN ('doctor','superadmin','admin','pharmacist','nurse','receptionist'))",
                'professional_bio': 'TEXT',
                'photo_data_url': 'TEXT',
            }
            for name, definition in additions.items():
                if name not in columns:
                    connection.exec_driver_sql(f'ALTER TABLE employee_table ADD COLUMN {name} {definition}')
            connection.commit()
        except Exception:
            connection.rollback()
            raise


def migrate_medicine_unit(engine):
    with engine.begin() as connection:
        if 'medicines' not in inspect(connection).get_table_names():
            return
        if 'unit' not in {column['name'] for column in inspect(connection).get_columns('medicines')}:
            connection.exec_driver_sql("ALTER TABLE medicines ADD COLUMN unit VARCHAR(30) NOT NULL DEFAULT 'number'")


def migrate_mobile_login(engine):
    """Preserve existing accounts/sessions; activate only unambiguous mobiles."""
    from collections import Counter
    from sqlalchemy import MetaData, text
    from sqlalchemy.schema import CreateTable
    from app.database import Base
    from app.models import Employee
    from app.services.employee_identity import optional_mobile

    with engine.connect() as connection:
        sqlite = engine.dialect.name == 'sqlite'
        if sqlite:
            connection.exec_driver_sql('PRAGMA foreign_keys=OFF')
            connection.commit()
            connection.exec_driver_sql('BEGIN IMMEDIATE')
        else:
            connection.exec_driver_sql('SELECT pg_advisory_xact_lock(hashtext(current_schema()), 73144)')
        try:
            columns = {c['name']: c for c in inspect(connection).get_columns('employee_table')}
            if sqlite and not columns['email']['nullable']:
                metadata = MetaData()
                for table in Base.metadata.sorted_tables:
                    table.to_metadata(metadata)
                temporary = Employee.__table__.to_metadata(metadata, name='employee_table_upgrade')
                connection.execute(CreateTable(temporary))
                names = ', '.join(f'"{name}"' for name in columns)
                connection.exec_driver_sql(f'INSERT INTO employee_table_upgrade ({names}) SELECT {names} FROM employee_table')
                connection.exec_driver_sql('DROP TABLE employee_table')
                connection.exec_driver_sql('ALTER TABLE employee_table_upgrade RENAME TO employee_table')
                for index in Employee.__table__.indexes:
                    index.create(connection)
            else:
                if not sqlite and not columns['email']['nullable']:
                    connection.exec_driver_sql('ALTER TABLE employee_table ALTER COLUMN email DROP NOT NULL')
                if 'login_mobile' not in columns:
                    connection.exec_driver_sql('ALTER TABLE employee_table ADD COLUMN login_mobile VARCHAR(30)')
                connection.exec_driver_sql('CREATE UNIQUE INDEX IF NOT EXISTS ix_employee_table_login_mobile ON employee_table (login_mobile)')
            rows = connection.exec_driver_sql('SELECT id, phone, login_mobile FROM employee_table').all()
            mobiles = {row.id: optional_mobile(row.phone) for row in rows}
            counts = Counter(value for value in mobiles.values() if value)
            for row in rows:
                mobile = mobiles[row.id]
                if not row.login_mobile and mobile and counts[mobile] == 1:
                    connection.execute(text('UPDATE employee_table SET login_mobile=:mobile WHERE id=:id'), dict(mobile=mobile, id=row.id))
            if sqlite and connection.exec_driver_sql('PRAGMA foreign_key_check').all():
                raise RuntimeError('Account upgrade found invalid foreign keys')
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            if sqlite:
                connection.exec_driver_sql('PRAGMA foreign_keys=ON')
                connection.commit()


def migrate_provisional_purchase_items(engine):
    """Keep existing orders/receipts while allowing unlisted and unpriced PO lines."""
    from sqlalchemy import MetaData
    from sqlalchemy.schema import CreateTable
    from app.database import Base
    from app.models.purchase_orders import PurchaseOrder, PurchaseOrderItem

    nullable = {'purchase_orders': {'total_amount'},
                'purchase_order_items': {'medicine_id', 'unit_price', 'line_total'}}
    with engine.connect() as connection:
        if engine.dialect.name == 'sqlite':
            # SQLite cannot drop NOT NULL in place. Disable FK enforcement outside
            # the transaction, rebuild parent tables, then verify every reference.
            connection.exec_driver_sql('PRAGMA foreign_keys=OFF')
            connection.commit()
            connection.exec_driver_sql('BEGIN IMMEDIATE')
        else:
            connection.exec_driver_sql('SELECT pg_advisory_xact_lock(hashtext(current_schema()), 73143)')
        try:
            tables = inspect(connection).get_table_names()
            if 'purchase_order_items' not in tables:
                connection.commit()
                return
            for model in (PurchaseOrder, PurchaseOrderItem):
                table = model.__table__
                columns = {c['name']: c for c in inspect(connection).get_columns(table.name)}
                rebuild = any(not columns[name]['nullable'] for name in nullable[table.name])
                if engine.dialect.name == 'sqlite' and (rebuild or (table.name == 'purchase_order_items' and 'unit' not in columns)):
                    metadata = MetaData()
                    for source in Base.metadata.sorted_tables:
                        source.to_metadata(metadata)
                    temporary = table.to_metadata(metadata, name=f'{table.name}_upgrade')
                    connection.execute(CreateTable(temporary))
                    names = ', '.join(f'"{name}"' for name in columns)
                    connection.exec_driver_sql(f'INSERT INTO "{temporary.name}" ({names}) SELECT {names} FROM "{table.name}"')
                    connection.exec_driver_sql(f'DROP TABLE "{table.name}"')
                    connection.exec_driver_sql(f'ALTER TABLE "{temporary.name}" RENAME TO "{table.name}"')
                    for index in table.indexes:
                        index.create(connection)
                elif engine.dialect.name == 'postgresql':
                    for name in nullable[table.name]:
                        if not columns[name]['nullable']:
                            connection.exec_driver_sql(f'ALTER TABLE "{table.name}" ALTER COLUMN "{name}" DROP NOT NULL')
                    if table.name == 'purchase_order_items' and 'unit' not in columns:
                        connection.exec_driver_sql("ALTER TABLE purchase_order_items ADD COLUMN unit VARCHAR(30) NOT NULL DEFAULT 'number'")
                if table.name == 'purchase_order_items' and 'unit' not in columns:
                    connection.exec_driver_sql("UPDATE purchase_order_items SET unit = COALESCE((SELECT unit FROM medicines WHERE medicines.id = purchase_order_items.medicine_id), 'number')")
            receipt_columns = {c['name'] for c in inspect(connection).get_columns('purchase_receipt_items')}
            if 'medicine_id' not in receipt_columns:
                connection.exec_driver_sql('ALTER TABLE purchase_receipt_items ADD COLUMN medicine_id INTEGER REFERENCES medicines(id)')
            if engine.dialect.name == 'sqlite' and connection.exec_driver_sql('PRAGMA foreign_key_check').fetchall():
                raise RuntimeError('Purchase order upgrade found invalid foreign keys')
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            if engine.dialect.name == 'sqlite':
                connection.exec_driver_sql('PRAGMA foreign_keys=ON')
                connection.commit()


def migrate_gst_and_purchase_deals(engine):
    """Preserve existing stock/documents; historical rates and free units start at zero."""
    additions = {
        'suppliers': {'gstin': 'VARCHAR(15)'},
        'medicines': {'gst_rate': 'NUMERIC(5,2) NOT NULL DEFAULT 0', 'hsn_code': 'VARCHAR(8)'},
        'sale_items': {'gst_rate': 'NUMERIC(5,2) NOT NULL DEFAULT 0', 'gst_amount': 'NUMERIC(12,2) NOT NULL DEFAULT 0', 'hsn_code': 'VARCHAR(8)'},
        'purchase_orders': {'supplier_gstin': 'VARCHAR(15)'},
        'purchase_order_items': {'free_quantity': 'INTEGER NOT NULL DEFAULT 0', 'discount_percent': 'NUMERIC(5,2) NOT NULL DEFAULT 0', 'gst_rate': 'NUMERIC(5,2) NOT NULL DEFAULT 0'},
        'purchase_receipt_items': {'free_quantity': 'INTEGER NOT NULL DEFAULT 0'},
    }
    with engine.begin() as connection:
        if engine.dialect.name == 'postgresql':
            connection.exec_driver_sql('SELECT pg_advisory_xact_lock(hashtext(current_schema()), 73145)')
        tables = set(inspect(connection).get_table_names())
        for table, fields in additions.items():
            if table not in tables:
                continue
            columns = {c['name'] for c in inspect(connection).get_columns(table)}
            for name, definition in fields.items():
                if name not in columns:
                    connection.exec_driver_sql(f'ALTER TABLE {table} ADD COLUMN {name} {definition}')
