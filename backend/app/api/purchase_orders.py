"""Authenticated, atomic, retry-safe purchase order creation and retrieval."""
from datetime import date
from decimal import Decimal
from hashlib import sha256
from fastapi import Depends, HTTPException
from sqlalchemy import select, func, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from app.api.base import BaseAPI, RouteDefinition
from app.services.gst import purchase_amount
from app.database import get_db
from app.models import Medicine, Supplier
from app.models.sync import SyncIdentity
from app.models.purchase_orders import PurchaseOrder, PurchaseOrderItem
from app.schemas_purchase_orders import PurchaseOrderCreate, PurchaseOrderRead, ReceiptCreate, PurchaseApproval
from app.services.purchase_receipts import pending_receipt, receive
from app.services.auth import get_current_profile


def require_purchasing(actor):
    if actor.role not in ('pharmacist', 'admin', 'superadmin'):
        raise HTTPException(403, 'Pharmacist or administrator access required')


def replay(order, actor, fingerprint):
    if order.created_by != actor.id or order.request_hash != fingerprint:
        raise HTTPException(409, 'Purchase order reference has already been used for another request')
    return order


class PurchaseOrderAPI(BaseAPI):
    methods = ['GET', 'POST']
    routes = [
        RouteDefinition('/api/v1/purchase-orders/{order_id}/approve', 'approve', 'POST', response_model=PurchaseOrderRead, tags=['Purchase Orders']),
        RouteDefinition('/api/v1/purchase-orders/pending-receipt', 'pending_receipt', 'GET', tags=['Purchase Orders']),
        RouteDefinition('/api/v1/purchase-orders/{order_id}/receipts', 'receive', 'POST', response_model=PurchaseOrderRead, tags=['Purchase Orders']),
        RouteDefinition('/api/v1/purchase-orders', 'get', 'GET', response_model=list[PurchaseOrderRead], tags=['Purchase Orders']),
        RouteDefinition('/api/v1/purchase-orders', 'post', 'POST', response_model=PurchaseOrderRead, status_code=201, tags=['Purchase Orders']),
        RouteDefinition('/api/v1/purchase-orders/{order_id}', 'detail', 'GET', response_model=PurchaseOrderRead, tags=['Purchase Orders']),
    ]

    @staticmethod
    def get(actor=Depends(get_current_profile), db: Session = Depends(get_db)):
        require_purchasing(actor)
        return list(db.scalars(select(PurchaseOrder).options(selectinload(PurchaseOrder.items)).order_by(PurchaseOrder.created_at.desc(), PurchaseOrder.id.desc())))

    @staticmethod
    def detail(order_id: int, actor=Depends(get_current_profile), db: Session = Depends(get_db)):
        require_purchasing(actor)
        order = db.get(PurchaseOrder, order_id)
        if order is None:
            raise HTTPException(404, 'Purchase order not found')
        return order

    @staticmethod
    def post(payload: PurchaseOrderCreate, actor=Depends(get_current_profile), db: Session = Depends(get_db)):
        require_purchasing(actor)
        # Preserve retry fingerprints for orders submitted before provisional items.
        exclusions = {i: {'medicine_name', 'unit'} for i, item in enumerate(payload.items)
                      if item.medicine_id is not None and 'unit' not in item.model_fields_set}
        for i, item in enumerate(payload.items):
            exclusions.setdefault(i, set()).update(key for key in ('free_quantity', 'discount_percent', 'gst_rate') if not getattr(item, key))
        fingerprint = sha256(payload.model_dump_json(exclude={'items': exclusions}).encode()).hexdigest()
        prior = db.scalar(select(PurchaseOrder).where(PurchaseOrder.request_id == str(payload.request_id)))
        if prior:
            return replay(prior, actor, fingerprint)
        if payload.expected_delivery and payload.expected_delivery < date.today():
            raise HTTPException(422, 'Expected delivery cannot be in the past')
        deleted_suppliers = select(SyncIdentity.local_id).where(SyncIdentity.entity == 'suppliers', SyncIdentity.deleted == True)
        supplier = db.scalar(select(Supplier).where(Supplier.id == payload.supplier_id, ~Supplier.id.in_(deleted_suppliers)))
        if supplier is None:
            raise HTTPException(404, 'Supplier is unavailable')
        medicine_ids = [item.medicine_id for item in payload.items if item.medicine_id is not None]
        deleted_medicines = select(SyncIdentity.local_id).where(SyncIdentity.entity == 'medicines', SyncIdentity.deleted == True)
        catalog = {medicine.id: medicine for medicine in db.scalars(select(Medicine).where(Medicine.id.in_(medicine_ids), ~Medicine.id.in_(deleted_medicines)))}
        if len(catalog) != len(medicine_ids):
            raise HTTPException(404, 'One or more medicines are unavailable')
        priced_total = sum((purchase_amount(item.unit_price, item.quantity, item.discount_percent, item.gst_rate) for item in payload.items if item.unit_price is not None), Decimal('0.00'))
        if priced_total > Decimal('9999999999.99'):
            raise HTTPException(422, 'Purchase order total exceeds the supported amount')
        total = priced_total if all(item.unit_price is not None for item in payload.items) else None
        order = PurchaseOrder(request_id=str(payload.request_id), request_hash=fingerprint, created_by=actor.id,
                              supplier_id=supplier.id, supplier_name=supplier.name, supplier_gstin=supplier.gstin, currency=payload.currency,
                              expected_delivery=payload.expected_delivery, notes=payload.notes,
                              total_amount=total, status='pending_approval')
        order.items = [PurchaseOrderItem(medicine_id=item.medicine_id,
                       medicine_name=catalog[item.medicine_id].name if item.medicine_id else item.medicine_name,
                       sku=catalog[item.medicine_id].sku if item.medicine_id else '',
                       batch_number=catalog[item.medicine_id].batch_number if item.medicine_id else '',
                       unit=item.unit, quantity=item.quantity, unit_price=item.unit_price,
                       free_quantity=item.free_quantity, discount_percent=item.discount_percent, gst_rate=item.gst_rate,
                       line_total=purchase_amount(item.unit_price, item.quantity, item.discount_percent, item.gst_rate))
                       for item in payload.items]
        db.add(order)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            prior = db.scalar(select(PurchaseOrder).where(PurchaseOrder.request_id == str(payload.request_id)))
            if prior:
                return replay(prior, actor, fingerprint)
            raise HTTPException(409, 'Supplier or medicine changed. Refresh the catalog before retrying.')
        db.refresh(order)
        return order

    @staticmethod
    def approve(order_id: int, payload: PurchaseApproval, actor=Depends(get_current_profile), db: Session = Depends(get_db)):
        if actor.role not in ('admin', 'superadmin'):
            raise HTTPException(403, 'Admin approval required')
        from app.database import lock_inventory
        lock_inventory(db)
        order = db.scalar(select(PurchaseOrder).where(PurchaseOrder.id == order_id).with_for_update())
        if order is None:
            raise HTTPException(404, 'Purchase order not found')
        quantities = {item.order_item_id: item.quantity for item in payload.items}
        freebies = {item.order_item_id: item.free_quantity for item in payload.items}
        if set(quantities) != {item.id for item in order.items}:
            raise HTTPException(422, 'Include every order item exactly once')
        if order.status == 'approved' and all(item.quantity == quantities[item.id] and (freebies[item.id] is None or item.free_quantity == freebies[item.id]) for item in order.items):
            return order
        if order.status != 'pending_approval':
            raise HTTPException(409, 'Order already processed. Refresh before reviewing it again.')
        from app.models.purchase_orders import PurchaseReceipt
        if db.scalar(select(PurchaseReceipt.id).where(PurchaseReceipt.order_id == order_id).limit(1)):
            raise HTTPException(409, 'An order with receipts cannot be changed')
        total = sum((purchase_amount(item.unit_price, quantities[item.id], item.discount_percent, item.gst_rate) for item in order.items if item.unit_price is not None), Decimal('0.00'))
        if total > Decimal('9999999999.99'):
            raise HTTPException(422, 'Purchase order total exceeds the supported amount')
        for item in order.items:
            item.quantity = quantities[item.id]
            if freebies[item.id] is not None: item.free_quantity = freebies[item.id]
            if item.quantity + item.free_quantity > 2147483647: raise HTTPException(422, 'Paid and free units exceed supported quantity')
            item.line_total = purchase_amount(item.unit_price, item.quantity, item.discount_percent, item.gst_rate)
        order.total_amount = total if all(item.unit_price is not None for item in order.items) else None
        order.status = 'approved'
        db.commit()
        db.refresh(order)
        return order

    pending_receipt = staticmethod(pending_receipt)
    receive = staticmethod(receive)
