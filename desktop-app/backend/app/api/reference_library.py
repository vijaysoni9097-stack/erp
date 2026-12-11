"""Authenticated shared directories; adoption creates only local supplier records."""
from fastapi import Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.base import BaseAPI, RouteDefinition
from app.database import get_db
from app.models import Supplier
from app.models.sync import SyncIdentity
from app.schemas import SupplierRead
from app.services.auth import get_current_profile
from app.services.reference_library import directory, load_library


def local_suppliers(db):
    deleted = select(SyncIdentity.local_id).where(SyncIdentity.entity == 'suppliers', SyncIdentity.deleted == True)
    return list(db.scalars(select(Supplier).where(~Supplier.id.in_(deleted))))


def name_key(name):
    return ' '.join(name.casefold().split())


class ReferenceLibraryAPI(BaseAPI):
    methods = ['GET', 'POST']
    routes = [
        RouteDefinition('/api/v1/reference-library/medicines', 'medicines', 'GET', tags=['Reference Library']),
        RouteDefinition('/api/v1/reference-library/suppliers', 'suppliers', 'GET', tags=['Reference Library']),
        RouteDefinition('/api/v1/reference-library/suppliers/{reference_id}/add', 'add_supplier', 'POST', tags=['Reference Library']),
    ]

    @staticmethod
    def medicines(search: str = Query(default='', max_length=150), page: int = Query(default=1, ge=1),
                  page_size: int = Query(default=25, ge=1, le=100)):
        return directory('medicines', search, page, page_size)

    @staticmethod
    def suppliers(search: str = Query(default='', max_length=150), page: int = Query(default=1, ge=1),
                  page_size: int = Query(default=25, ge=1, le=100), db: Session = Depends(get_db)):
        result = directory('suppliers', search, page, page_size)
        local = {name_key(row.name): row.id for row in local_suppliers(db)}
        for row in result['items']:
            row['local_supplier_id'] = local.get(name_key(row['name']))
        return result

    @staticmethod
    def add_supplier(reference_id: str, actor=Depends(get_current_profile), db: Session = Depends(get_db)):
        if actor.role not in ('pharmacist', 'admin', 'superadmin'):
            raise HTTPException(403, 'Pharmacist or administrator access required')
        reference = next((row for row in load_library().suppliers if row.id == reference_id), None)
        if reference is None:
            raise HTTPException(404, 'Reference supplier not found')

        def existing():
            matches = [row for row in local_suppliers(db) if name_key(row.name) == name_key(reference.name)]
            if len(matches) > 1:
                raise HTTPException(409, 'Multiple local suppliers match this name; review them in Suppliers')
            return matches[0] if matches else None

        supplier = existing()
        already_added = supplier is not None
        if supplier is None:
            supplier = Supplier(**reference.model_dump(exclude={'id'}))
            db.add(supplier)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                supplier = existing()
                if supplier is None:
                    raise HTTPException(409, 'Supplier name is reserved by an archived record; review it in Suppliers')
                already_added = True
            db.refresh(supplier)
        return dict(supplier=SupplierRead.model_validate(supplier).model_dump(mode='json'), already_added=already_added)
