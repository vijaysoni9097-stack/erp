"""Pharmacy sale and sale-item database models."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from enum import Enum

from sqlalchemy import DateTime, Enum as SqlEnum, ForeignKey, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class SaleStatus(str, Enum):
    completed = "completed"
    voided = "voided"


class Sale(Base):
    __tablename__ = "sales"

    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), index=True)
    prescription_id: Mapped[int | None] = mapped_column(ForeignKey("prescriptions.id"))
    status: Mapped[SaleStatus] = mapped_column(SqlEnum(SaleStatus), default=SaleStatus.completed)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(), server_default=func.now())
    company_record: Mapped["SaleCompany | None"] = relationship("SaleCompany", uselist=False, cascade="all, delete-orphan")
    import_record: Mapped["ImportedSale | None"] = relationship("ImportedSale", uselist=False, cascade="all, delete-orphan")

    @property
    def import_details(self):
        return self.import_record

    credit: Mapped["SaleCredit | None"] = relationship(uselist=False, back_populates='sale')

    @property
    def outstanding_amount(self):
        return self.credit.outstanding if self.credit else Decimal('0')

    @property
    def paid_amount(self):
        if self.import_record:
            return self.total_amount - self.outstanding_amount if self.status != SaleStatus.voided else Decimal('0')
        return self.total_amount - self.outstanding_amount if self.credit else (self.payment.amount if self.payment else None)

    @property
    def whatsapp_status(self):
        return self.credit.notification.status if self.credit and self.credit.notification else None

    @property
    def company(self):
        return self.company_record

    @property
    def patient_name(self):
        return self.customer.full_name if self.customer else None

    @property
    def customer_mobile(self):
        return self.customer.phone if self.customer else None

    @property
    def prescribed_by(self):
        return self.prescription.doctor_name if self.prescription else None

    customer: Mapped["Customer | None"] = relationship(back_populates="sales")
    prescription: Mapped["Prescription | None"] = relationship(back_populates="sales")
    payment: Mapped["SalePayment | None"] = relationship(uselist=False, cascade="all, delete-orphan")
    items: Mapped[list["SaleItem"]] = relationship(back_populates="sale", cascade="all, delete-orphan")


class SaleItem(Base):
    __tablename__ = "sale_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"))
    medicine_id: Mapped[int] = mapped_column(ForeignKey("medicines.id"))
    quantity: Mapped[int] = mapped_column()
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    line_total: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    gst_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=0, server_default='0')
    gst_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, server_default='0')
    hsn_code: Mapped[str | None] = mapped_column(String(8))

    @property
    def taxable_amount(self):
        return self.line_total - self.gst_amount

    discount_record: Mapped["SaleLineDiscount | None"] = relationship("SaleLineDiscount", uselist=False, cascade="all, delete-orphan")

    @property
    def discount_percent(self):
        return self.discount_record.discount_percent if self.discount_record else Decimal('0')

    @property
    def original_unit_price(self):
        return self.discount_record.original_unit_price if self.discount_record else self.unit_price

    @property
    def discount_amount(self):
        return self.original_unit_price * self.quantity - self.line_total

    @property
    def medicine_name(self):
        return self.medicine.name if self.medicine else None

    @property
    def batch_number(self):
        return self.medicine.batch_number if self.medicine else None

    @property
    def expiry_date(self):
        return self.medicine.expiry_date if self.medicine else None

    sale: Mapped[Sale] = relationship(back_populates="items")
    medicine: Mapped["Medicine"] = relationship(back_populates="sale_items")


class CheckoutReceipt(Base):
    """Local request receipt: retrying checkout must not dispense twice."""
    __tablename__ = 'checkout_receipts'
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    actor_id: Mapped[int] = mapped_column()
    payload_hash: Mapped[str] = mapped_column(String(64))
    sale_id: Mapped[int] = mapped_column(ForeignKey('sales.id'))


class SalePayment(Base):
    __tablename__ = 'sale_payments'
    sale_id: Mapped[int] = mapped_column(ForeignKey('sales.id'), primary_key=True)
    method: Mapped[str] = mapped_column(String(20))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    tendered: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    change: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    reference: Mapped[str | None] = mapped_column(String(100))
