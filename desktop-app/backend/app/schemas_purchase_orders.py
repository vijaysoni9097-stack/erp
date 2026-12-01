from datetime import date, datetime
from decimal import Decimal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, model_validator


class PurchaseItemCreate(BaseModel):
    free_quantity: int = Field(default=0, ge=0, le=2147483647, strict=True)
    discount_percent: Decimal = Field(default=Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2)
    gst_rate: Decimal = Field(default=Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2)
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    medicine_id: int | None = Field(default=None, gt=0)
    medicine_name: str | None = Field(default=None, min_length=2, max_length=150)
    unit: str = Field(default='number', min_length=1, max_length=30)
    quantity: int = Field(gt=0, le=2147483647, strict=True)
    unit_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)

    @model_validator(mode='after')
    def item_identity(self):
        if (self.medicine_id is None) == (self.medicine_name is None):
            raise ValueError('Choose an existing medicine or enter a new medicine name')
        if self.quantity + self.free_quantity > 2147483647:
            raise ValueError('Paid and free units exceed the supported quantity')
        return self


class PurchaseOrderCreate(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    request_id: UUID
    supplier_id: int = Field(gt=0)
    currency: str = Field(pattern=r'^[A-Z]{3}$')
    expected_delivery: date | None = None
    notes: str | None = Field(default=None, max_length=1000)
    items: list[PurchaseItemCreate] = Field(min_length=1, max_length=100)

    @model_validator(mode='after')
    def unique_items(self):
        keys = [('id', item.medicine_id) if item.medicine_id else ('name', ' '.join(item.medicine_name.casefold().split())) for item in self.items]
        if len(set(keys)) != len(keys):
            raise ValueError('Each medicine must appear only once')
        return self


class PurchaseItemRead(BaseModel):
    free_quantity: int = 0
    discount_percent: Decimal = Decimal('0')
    gst_rate: Decimal = Decimal('0')
    model_config = ConfigDict(from_attributes=True)
    id: int
    medicine_id: int | None
    medicine_name: str
    sku: str
    batch_number: str
    unit: str
    quantity: int
    unit_price: Decimal | None
    line_total: Decimal | None


class PurchaseOrderRead(BaseModel):
    supplier_gstin: str | None = None
    model_config = ConfigDict(from_attributes=True)
    id: int
    request_id: str
    created_by: int
    supplier_id: int
    supplier_name: str
    currency: str
    status: str
    expected_delivery: date | None
    notes: str | None
    total_amount: Decimal | None
    created_at: datetime
    items: list[PurchaseItemRead]


class ReceiptItemCreate(BaseModel):
    free_quantity: int = Field(default=0, ge=0, le=2147483647, strict=True)
    gst_rate: Decimal | None = Field(default=None, ge=0, le=100, max_digits=5, decimal_places=2)
    hsn_code: str | None = Field(default=None, pattern=r'^\d{4,8}$')
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    medicine_id: int | None = Field(default=None, gt=0)
    medicine_name: str | None = Field(default=None, min_length=2, max_length=150)
    generic_name: str | None = Field(default=None, max_length=150)
    batch_number: str | None = Field(default=None, min_length=1, max_length=80)
    expiry_date: date | None = None
    unit: str | None = Field(default=None, min_length=1, max_length=30)
    purchase_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    selling_price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)

    @model_validator(mode='after')
    def delivery_details(self):
        if self.quantity + self.free_quantity > 0 and any(getattr(self, key) is None for key in ('batch_number', 'expiry_date', 'unit', 'purchase_price', 'selling_price')):
            raise ValueError('Review batch, expiry, unit, purchase cost and selling price for every received medicine')
        if self.quantity + self.free_quantity > 0 and self.expiry_date < date.today():
            raise ValueError('Expired medicines cannot be received for sale')
        if self.quantity + self.free_quantity > 2147483647:
            raise ValueError('Paid and free units exceed the supported quantity')
        return self
    order_item_id: int = Field(gt=0)
    quantity: int = Field(ge=0, le=2147483647, strict=True)


class ReceiptCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    items: list[ReceiptItemCreate] = Field(min_length=1, max_length=100)
    close_order: bool = False

    @model_validator(mode='after')
    def validate_items(self):
        if len({item.order_item_id for item in self.items}) != len(self.items):
            raise ValueError('Each order item must appear only once')
        if not any(item.quantity + item.free_quantity for item in self.items):
            raise ValueError('Receive at least one unit')
        return self


class ApprovalItem(BaseModel):
    free_quantity: int | None = Field(default=None, ge=0, le=2147483647, strict=True)
    model_config = ConfigDict(extra='forbid')
    order_item_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=2147483647, strict=True)


class PurchaseApproval(BaseModel):
    model_config = ConfigDict(extra='forbid')
    items: list[ApprovalItem] = Field(min_length=1, max_length=100)

    @model_validator(mode='after')
    def unique_items(self):
        if len({item.order_item_id for item in self.items}) != len(self.items):
            raise ValueError('Each order item must appear only once')
        return self
