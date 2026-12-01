"""Money calculations shared by billing and purchasing; rates are user configured."""
from decimal import Decimal, ROUND_HALF_UP
import re

CENT = Decimal('0.01')

def money(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)

def discounted_amount(price, quantity, percent=Decimal('0')):
    return money(price * quantity * (Decimal('100') - percent) / 100)

def inclusive_gst(total, rate):
    tax = money(total * rate / (100 + rate))
    return total - tax, tax

def purchase_amount(price, quantity, percent=Decimal('0'), rate=Decimal('0')):
    if price is None:
        return None
    taxable = discounted_amount(price, quantity, percent)
    return taxable + money(taxable * rate / 100)

def normalize_gstin(value):
    value = (value or '').strip().upper()
    if value and not re.fullmatch(r'[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]', value):
        raise ValueError('Enter a 15-character GSTIN in the correct format')
    return value or None
