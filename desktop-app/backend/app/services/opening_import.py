"""Physical opening balances, separate from sales and normal stock receipts."""
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import select

from app.models import Medicine, OpeningCash, StockMovement, StockMovementType, Supplier
from app.models.data_import import OpeningStockEntry
from app.models.sync import SyncIdentity
from app.services.financial_import import dated


class OpeningStockRow(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    sku: str = Field(min_length=2, max_length=50)
    stock_quantity: int = Field(ge=0, le=2147483647)
    name: str | None = Field(default=None, min_length=2, max_length=150)
    generic_name: str | None = Field(default=None, max_length=150)
    batch_number: str | None = Field(default=None, min_length=1, max_length=80)
    expiry_date: date | None = None
    purchase_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    selling_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    reorder_level: int | None = Field(default=None, ge=0, le=2147483647)
    unit: str | None = Field(default=None, min_length=1, max_length=30)

    @field_validator('expiry_date', mode='before')
    @classmethod
    def iso_date(cls, value):
        from app.services.data_import import csv_date
        return csv_date(value)


class OpeningCashRow(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    reference: str = Field(min_length=1, max_length=100)
    as_of: datetime
    amount: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    currency: str = Field(pattern=r'^[A-Z]{3}$')
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator('as_of', mode='before')
    @classmethod
    def timestamp(cls, value):
        return dated(value)


OPENING_SPECS = {
    'opening_stock': (OpeningStockRow, ['sku', 'stock_quantity', 'name', 'generic_name', 'batch_number',
        'expiry_date', 'purchase_price', 'selling_price', 'unit', 'supplier_name', 'reorder_level']),
    'opening_cash': (OpeningCashRow, ['reference', 'as_of', 'amount', 'currency', 'notes']),
}


def prepare_opening(db, kind, validated, error):
    if kind == 'opening_cash':
        if len(validated) != 1:
            error(1, 'Use exactly one row for the shop’s total opening cash in hand')
        if db.scalar(select(OpeningCash.id).limit(1)) is not None:
            error(1, 'Opening cash is already recorded; it cannot be imported again or overwritten')
        return ([row.model_dump() for _, row, _ in validated],
                [row.model_dump(mode='json') for _, row, _ in validated[:10]])

    from app.services.data_import import MedicineRow
    catalog = {}
    for medicine in db.scalars(select(Medicine)):
        catalog.setdefault(medicine.sku.strip().casefold(), []).append(medicine)
    deleted = set(db.scalars(select(SyncIdentity.local_id).where(SyncIdentity.entity == 'medicines', SyncIdentity.deleted == True)))
    used = set(db.scalars(select(StockMovement.medicine_id))) | set(db.scalars(select(OpeningStockEntry.medicine_id)))
    suppliers = {}
    deleted_suppliers = set(db.scalars(select(SyncIdentity.local_id).where(SyncIdentity.entity == 'suppliers', SyncIdentity.deleted == True)))
    for supplier in db.scalars(select(Supplier)):
        suppliers.setdefault(supplier.name.strip().casefold(), []).append(supplier)
    rows, preview, seen = [], [], set()
    for line, row, supplier_name in validated:
        key = row.sku.casefold()
        if key in seen:
            error(line, 'Each batch SKU must appear once in the file'); continue
        seen.add(key)
        values = row.model_dump(exclude_none=True)
        if supplier_name:
            matches = suppliers.get(supplier_name.casefold(), [])
            if len(matches) != 1 or matches[0].id in deleted_suppliers:
                error(line, 'Supplier must match one active supplier. Import suppliers first.'); continue
            values['supplier_id'] = matches[0].id
        matches = catalog.get(key, [])
        medicine = matches[0] if len(matches) == 1 else None
        if matches:
            if not medicine or medicine.id in deleted:
                error(line, 'SKU must match one active catalog batch'); continue
            if medicine.stock_quantity != 0 or medicine.id in used:
                error(line, 'This batch already has stock or stock history. Use receiving/stock adjustment instead of opening stock.'); continue
            conflicts = [name for name, value in values.items() if name not in ('sku', 'stock_quantity') and getattr(medicine, name) != value]
            if conflicts:
                error(line, 'Existing batch details differ: ' + ', '.join(conflicts) + '. Opening imports never overwrite catalog details.'); continue
            entry = dict(medicine_id=medicine.id, medicine=None, quantity=row.stock_quantity)
        else:
            try:
                data = MedicineRow.model_validate({**values, **({'expiry_date': row.expiry_date.isoformat()} if row.expiry_date else {})}).model_dump()
            except ValidationError as exc:
                error(line, 'New SKU requires complete batch details: ' + '; '.join(f"{e['loc'][0]}: {e['msg']}" for e in exc.errors())); continue
            entry = dict(medicine_id=None, medicine=data, quantity=row.stock_quantity)
        rows.append(entry)
        if len(preview) < 10:
            preview.append(dict(sku=row.sku, name=medicine.name if medicine else row.name,
                stock_quantity=row.stock_quantity, action='Set opening stock' if medicine else 'Create batch with opening stock'))
    return rows, preview


def save_opening(db, kind, rows, actor):
    if kind == 'opening_cash':
        db.add(OpeningCash(id=1, actor_id=actor.id, **rows[0])); return
    for row in rows:
        if row['medicine_id'] is None:
            medicine = Medicine(**{**row['medicine'], 'stock_quantity': 0})
            db.add(medicine); db.flush()
        else:
            medicine = db.get(Medicine, row['medicine_id'])
        medicine.stock_quantity = row['quantity']
        db.add(OpeningStockEntry(medicine_id=medicine.id, actor_id=actor.id, quantity=row['quantity']))
        if row['quantity']:
            db.add(StockMovement(medicine_id=medicine.id, movement_type=StockMovementType.received,
                quantity_change=row['quantity'], note='Migration opening stock'))
