"""Normalized mobile usernames shared by account creation, updates and login."""
from fastapi import HTTPException
from sqlalchemy import select

from app.models import PharmacistProfile
from app.services.customer_mobile import normalize_mobile


def optional_mobile(value):
    try:
        return normalize_mobile(value)
    except ValueError:
        return None


def unique_mobile(db, phone, exclude_id=None):
    mobile = normalize_mobile(phone)
    if not mobile:
        return None
    # Include legacy, not-yet-normalized profiles to prevent taking their number.
    for account_id, existing in db.execute(select(PharmacistProfile.id, PharmacistProfile.phone)):
        if account_id != exclude_id and optional_mobile(existing) == mobile:
            raise HTTPException(409, 'Mobile number is already in use by another account')
    return mobile
