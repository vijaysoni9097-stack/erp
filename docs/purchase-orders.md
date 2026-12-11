# Purchase order creation

Purchase Orders (`/purchase-orders`) and Orders (`/orders`) use the same saved data.
The dashboard's New Purchase Order button opens `/purchase-orders?new=1` directly.

Choose an existing supplier, then search the catalog or type a name and choose
**Add new item**. An empty medicine catalog does not block ordering. Add up to 100
lines with whole quantities and an ordering unit (defaults to `number`). Include
strength/form/pack information in the name when known. Estimated unit costs,
expected delivery and notes are optional. Blank costs mean **not priced**, while an
explicit zero means zero cost. An order total remains unknown until every line has
an estimated cost; monthly order value includes fully priced orders only.

The backend calculates known totals using decimals, saves a numbered order in
`pending_approval`, and retains the supplier/medicine names and currency as snapshots.
Creating an order does not change inventory or send it to the supplier. Approval,
supplier dispatch and goods receiving are separate workflows.

New names remain provisional PO lines, without creating medicine records, fake
batches, expiry dates or stock. During **Review delivery**, an admin can confirm the
new medicine name and optional salts/generic name, or explicitly link an existing
catalog entry. Batch, expiry, received unit, actual purchase cost and selling price
are required for every delivered line. New medicines receive an automatically
generated unique SKU. Receipt, catalog creation/linking and stock changes commit
together. Partial deliveries remember the resolved medicine; every new receipt
line records the actual medicine/batch receiving the stock. Existing historical
receipt lines keep their original data and have no inferred batch link.

Use zero for undelivered lines; their delivery details can remain blank. Quantities
are counts in the confirmed unit; pack conversion is not automatic. Existing catalog
items cannot be substituted during receiving. Salts and names can be completed
later in **Medicines → Edit details** for the selected batch. Editing these details
does not change stock or rewrite saved PO/invoice names.

The list has search, status filtering, pagination and refresh. Clicking a PO number
opens saved line items and totals. Dashboard figures come from saved orders; the
monthly monetary figure includes only orders in the displayed pharmacy currency
and excludes cancelled orders. It describes order value, not payment or spending.

The backend implements authenticated `GET/POST /api/v1/purchase-orders` and
`GET /api/v1/purchase-orders/{order_id}`. Pharmacist, admin and superadmin roles
can use them. POST requires a UUID `request_id`; retrying the exact request returns
the saved order, while changed payloads or another actor reusing it return 409.
After an uncertain save the form preserves and locks that request for safe retry.
Keep the page open until the save is confirmed; closing the dialog preserves the
draft, while navigating away or reloading discards an unsaved draft.

Backend files are in this repository under `backend/`:
`app/models/purchase_orders.py`, `app/schemas_purchase_orders.py`,
`app/api/purchase_orders.py`, the API registry, and
`tests/test_purchase_orders.py`. Startup creates the two new purchasing tables
through the existing SQLAlchemy schema initialization. Restart the backend after
installing these files. The current online API persists orders directly to its
configured database; there is no background synchronization. Startup upgrades
existing PostgreSQL and SQLite purchasing tables for provisional items and unknown
costs while retaining saved orders and receipt references. The self-contained
desktop application has its own source snapshot and is outside this web change.
Creating an order never changes stock.

Validation: `npm test`, `npm run build`, and the
backend's `test_purchase_orders.py` and `test_auth.py` suites. A browser check
against an isolated SQLite-backed API verified creation, saved detail, exact
amounts and persistence after reload without creating real pharmacy orders.

`test_purchase_migration.py` verifies the populated legacy SQLite upgrade and safe
repeat runs. Provisional-item regressions cover fresh-shop creation, approval,
partial receipt, retries, explicit catalog linking, unavailable items, atomic
rollback and later catalog enrichment. PostgreSQL upgrade statements are included
in startup migration; these tests use isolated SQLite databases.

A browser check against a disposable SQLite-backed API also verified an empty
catalog → name-only PO → admin approval → partial delivery (leaving another new
item undelivered with blank details) → salts edit → persistence after reload.
