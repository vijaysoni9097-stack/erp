"""Initialize local tables and provision the installation's pharmacist account."""

import argparse
from getpass import getpass

from sqlalchemy import update

from app.database import Base, SessionLocal, engine
from app.migrations import migrate_employee_table, migrate_mobile_login
from app.models import PharmacistProfile
from app.services.security import hash_secret
from app.services.settings import seed_settings


def provision_account(db, email: str | None, password: str, mobile: str | None = None) -> None:
    from app.services.employee_identity import unique_mobile
    from app.services.customer_mobile import normalize_mobile
    email = (email or '').strip().lower() or None
    if email and (len(email) > 150 or email.count('@') != 1 or not all(email.split('@')) or any(c.isspace() for c in email)):
        raise ValueError('Enter a valid email address')
    if len(password) < 5:
        raise ValueError('Password must contain at least 5 characters')
    profile = db.get(PharmacistProfile, 1)
    phone = normalize_mobile(mobile) if mobile else normalize_mobile(profile.phone)
    if not phone and not email:
        raise ValueError('Enter a mobile number')
    unique_mobile(db, phone, 1)
    result = db.execute(update(PharmacistProfile).where(
        PharmacistProfile.id == 1, PharmacistProfile.password_hash.is_(None),
    ).values(email=email, phone=phone, login_mobile=phone, password_hash=hash_secret(password)))
    if result.rowcount != 1:
        db.rollback()
        raise ValueError('Account is already configured; use the authenticated password-change API')
    db.commit()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--email', help='Email for the initial pharmacist account')
    parser.add_argument('--mobile', help='Mobile number for the initial account; email is optional')
    args = parser.parse_args()
    from app.database import initialize_schema
    initialize_schema()
    migrate_employee_table(engine)
    Base.metadata.create_all(bind=engine)
    migrate_mobile_login(engine)
    with SessionLocal() as db:
        seed_settings(db)
        if not args.mobile and not args.email:
            print('Local database and tables initialized. Use --mobile (and optionally --email) to configure login.')
            return
        if db.get(PharmacistProfile, 1).password_hash:
            parser.error('Account is already configured; use the authenticated password-change API')
        password = getpass('New password (at least 5 characters): ')
        if password != getpass('Confirm password: '):
            parser.error('Passwords do not match')
        try:
            provision_account(db, args.email, password, args.mobile)
        except ValueError as exc:
            parser.error(str(exc))
    print('Local pharmacist account configured. You can now log in.')


if __name__ == '__main__':
    main()
