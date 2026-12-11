"""Downloadable blank CSVs and replaceable example rows for every import type."""
import csv
import io
from datetime import date, datetime, timedelta, timezone


def template_csv(kind, columns, sample=False):
    buffer = io.StringIO(newline='')
    writer = csv.DictWriter(buffer, fieldnames=columns)
    writer.writeheader()
    if sample:
        stamp = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        medicine = dict(name='Sample Medicine 500 mg', generic_name='Sample generic', sku='EXAMPLE-001',
            batch_number='EXAMPLE-BATCH', expiry_date=(date.today() + timedelta(days=730)).isoformat(),
            purchase_price='10.00', selling_price='15.00', stock_quantity=25, reorder_level=10, unit='tablet')
        examples = {
            'suppliers': dict(name='Sample Supplier', contact_person='Sample Contact', phone='+919876543210',
                email='supplier@example.com', address='Sample Street, Sample City'),
            'medicines': medicine,
            'opening_stock': medicine,
            'opening_cash': dict(reference='OPEN-CASH-001', as_of=stamp, amount='1000.00', currency='INR', notes='Replace with your counted opening cash'),
            'customers': dict(full_name='Sample Customer', phone='+919876543210', email='customer@example.com', date_of_birth='1990-01-01'),
            'sales': dict(invoice_ref='EXAMPLE-INVOICE-001', line_ref='1', sold_at=stamp, balance_as_of=stamp,
                sku='EXAMPLE-001', quantity=2, unit_price='15.00', invoice_total='30.00', outstanding_amount='0.00'),
            'opening_balances': dict(balance_ref='EXAMPLE-BALANCE-001', as_of=stamp, customer_name='Sample Customer',
                customer_phone='+919876543210', amount='100.00', notes='Replace with unpaid customer debt'),
        }
        writer.writerow({key: value for key, value in examples[kind].items() if key in columns})
    return buffer.getvalue()
