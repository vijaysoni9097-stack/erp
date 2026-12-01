# Supplier GST, inclusive billing and purchase deals

Suppliers now have an optional GSTIN in **Suppliers → Add/Edit**. It is stored in
uppercase and format-checked. Purchase orders preserve the supplier GSTIN recorded
when the order was created; later supplier edits do not rewrite that order.

## Dispensing

Set each medicine's **GST rate %** and optional **HSN code** in **Medicines → Edit
details**, when creating a medicine, or during delivery review. Existing medicines
start at 0%; no rate is guessed. Selling prices **include GST**.

For each line, the application applies its discount, rounds the discounted amount
to paise, and extracts GST from that amount. For example, a selling price of 112
with a configured 12% rate contains 100 taxable value and 12 GST. A 10% discount
makes the customer total 100.80, including 10.80 GST. No extra GST is added to the
selling price. The counter shows taxable value, GST included and the amount to
collect. Printed invoices show each line's HSN, rate and included GST.

Rates, HSN and tax amounts are saved with the invoice. Changing medicine settings
later does not change historical invoice tax values or a checkout retry.

## Purchase orders and delivery

Each purchase line supports **paid quantity**, **free units**, **discount %** and
**GST %**. Purchase unit costs exclude GST. Discounts reduce the paid-unit cost
before GST is calculated; free units are not billed. Order estimates and approval
previews use the same line rounding as the backend.

Example: 10 paid units at 100 each, 1 free unit, 10% discount and 12% GST produce
900 taxable cost + 108 GST = 1,008 estimated total. Expected stock is 11 units.
The net acquisition cost excluding GST, spread across the 11 units, is 81.82 per
unit. Review the actual cost against the supplier bill when receiving.

Admin approval can change paid and free quantities. Delivery review tracks both
independently, including partial deliveries and a later delivery of only free
units. Received paid + free units increase stock together. Receipts cannot exceed
the approved remaining paid or free quantities, and retries do not add stock twice.

The startup migration adds these fields without changing existing stock, prices,
invoice amounts or order quantities. Legacy GST rates, purchase discounts and free units
start at zero; existing sales discounts are preserved, and older imported invoice tax totals retain their recorded values.

The web and desktop source share these changes. Desktop release 0.2.3 includes this update. Install the matching Mac or Windows
installer to update an existing 0.2.2 installation.
