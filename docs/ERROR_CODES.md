# Error codes

Database functions never send SQL errors to the phone. They raise one of these short codes (Postgres error `P0001`, message = code). The app shows the friendly text (added to `src/lib/strings.ts` in phases 2–3).

| Code | When | Friendly text (draft) |
| --- | --- | --- |
| AUTH_REQUIRED | No login / anonymous session yet | Please reload the page |
| NOT_ALLOWED | Wrong role or other restaurant | You don't have permission for this |
| NOT_FOUND | Row does not exist (or is not yours) | Not found |
| INPUT_INVALID | Bad value | Please check what you entered |
| INPUT_TOO_LONG | Name > 40 or note > 200 characters | Please keep it shorter |
| QR_INVALID | Unknown, old or disabled QR | This QR is not valid. Please ask staff |
| RESTAURANT_PAUSED | Restaurant suspended or plan expired | Ordering is paused right now |
| TABLE_CLOSED | Strict mode, table not opened by staff | Please ask staff to open your table |
| TABLE_INACTIVE | Table switched off | This table is not in use |
| DEVICE_BLOCKED | Owner blocked this phone | Ordering is not available from this phone |
| PENDING_ORDER_EXISTS | This phone already has a round waiting | Please wait, your last order is being confirmed |
| TOO_MANY_ORDERS | 5 rounds in 10 minutes from one phone | Too many orders. Please wait a few minutes |
| ITEMS_INVALID | Empty cart, bad qty (1–20), bad ids | Please check your cart |
| ITEM_UNAVAILABLE | Item out of stock / not on this menu | Sorry, an item just went out of stock |
| OPTION_INVALID | Add-on rules broken (required choice, max) | Please check the item options |
| NO_ACTIVE_SESSION | Bill already closed | This bill is closed |
| NOTHING_TO_BILL | Bill asked before anything accepted | Nothing to bill yet |
| ORDER_NOT_CANCELLABLE | Not your order / already decided | This order can't be cancelled now |
| ORDER_ALREADY_DECIDED | Owner taps twice | Already done |
| SESSION_CLOSED | Change on a paid/closed bill | This bill is closed |
| REASON_REQUIRED | Reject / discount / reopen / unpaid without reason | Please write a reason |
| DISCOUNT_TOO_LARGE | Discount more than the bill | Discount is more than the bill |
| PENDING_ORDERS | Payment while a round waits | Accept or reject pending orders first |
| PAYMENT_INVALID | Bad method / amount | Check payment details |
| PAYMENT_TOTAL_MISMATCH | Payments don't add up to the total | Payment must equal ₹ total |
| SESSION_NOT_PAID | Undo/reopen on unpaid bill | This bill is not paid |
| UNDO_WINDOW_OVER | Undo after 5 minutes | Undo time is over. Owner can reopen the bill |
| TABLE_HAS_NEW_SESSION | Undo after a new customer sat down | A new bill already started on this table |
| TABLE_HAS_OPEN_SESSION | Close/remove table with open bill | This table has an open bill |
| DELETE_NOT_ALLOWED | Anyone tries to delete history | History can't be deleted |
| ORDER_EXPIRED | Offline Accept reached the server after the order expired (app-side code) | This order expired before it could be accepted |
| BOT_CHECK_FAILED | Turnstile check failed on the customer phone | Security check failed. Please reload the page |
