# Reference Library

**Reference Library** is a separate sidebar section available to every signed-in
user, including pharmacists. Its searchable **Medicine Directory** and **Supplier
Directory** contain 6,736 medicine descriptions and 565 suppliers from the existing
project database, with pagination.

The supplied list is stored in `backend/app/data/reference-library.json`, separately
from live medicine and supplier tables. Each deployment ships the same snapshot.
Browsing creates no shop suppliers, medicines, batches or stock. Medicine references
contain only name, salts/generic name and unit. Supplier references contain the
existing supplied contact details.

Use **Use in PO** to start an order with a provisional medicine name/unit. The PO
search also shows Medicine Directory results beside shop catalog matches.
Receive delivery to resolve the provisional line into actual inventory; see
[purchase orders](purchase-orders.md). **Add to shop suppliers** explicitly copies
a supplier for PO selection. Repeated use reuses an active supplier with the same
normalized name, preserving local contact edits. Archived name conflicts need review.

Pharmacists, admins and superadmins may use the purchasing actions. Every signed-in
role may browse. The supplied snapshot has no editing or deletion API. Editing
shop records never edits the supplied list.

## Refreshing the supplied list

The initial snapshot was explicitly requested from the existing project lists.
Export used a read-only PostgreSQL transaction and changed no source records.
Medicine batches with identical name, generic and unit are deduplicated. Reference
UUIDs derive from normalized descriptions/names and stay stable for unchanged entries.

Run `backend/.venv/bin/python backend/scripts/export_reference_library.py` from
the repository root to deliberately refresh it from the configured project source.
The script reads the ignored backend `.env` without exporting credentials. It
selects only reference fields and skips archived records. It does not select
customers, sales, balances, batch details, prices or stock. Review and deploy the
resulting snapshot; restart the backend to load a revised file. Startup never exports
shop data or promotes shop additions into the supplied list.

Authenticated API endpoints:

- `GET /api/v1/reference-library/medicines`
- `GET /api/v1/reference-library/suppliers`
- `POST /api/v1/reference-library/suppliers/{reference_id}/add`

GET accepts `search`, `page` and `page_size` (maximum 100). Responses include match
count, supplied count and snapshot date. Tests cover inventory separation, allowed
data fields, search/pagination, access, explicit supplier adoption, retries,
local edits, archive conflicts and provisional PO creation.

A browser check with a fresh pharmacist and disposable SQLite database verified
both directories, explicit supplier adoption, starting a PO from the directory,
finding another reference inside the PO, saving and reloading the order, and
desktop/mobile layouts. The shop's medicine inventory remained empty throughout.
