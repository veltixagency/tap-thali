import { t } from './strings';

/** Friendly text for every error code the database and Edge Functions return. */
const MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: 'Please sign in again.',
  NOT_ALLOWED: "You don't have permission for this.",
  NOT_FOUND: 'Not found. It may have been removed.',
  INPUT_INVALID: 'Please check what you entered.',
  INPUT_TOO_LONG: 'Please keep it shorter.',
  QR_INVALID: 'This QR is not valid. Please ask staff.',
  RESTAURANT_PAUSED: 'Ordering is paused right now.',
  TABLE_CLOSED: 'Ordering is off at this table. Please ask staff.',
  ALREADY_PAID_HERE: 'Your bill at this table is already paid. Please call staff to order more.',
  SHOP_CLOSED: 'The restaurant is not taking new orders right now.',
  TABLE_INACTIVE: 'This table is not in use.',
  DEVICE_BLOCKED: 'Ordering is not available from this phone.',
  FEATURE_OFF: 'This is not available at this restaurant.',
  PENDING_ORDER_EXISTS: 'Please wait, your last order is being confirmed.',
  BILL_LOCKED:
    'The bill for this table is already asked. Tap "Order more" on your bill to add items.',
  TABLE_BUSY: 'That table already has a running bill. Pick a free table.',
  TOO_MANY_ORDERS: 'Too many orders. Please wait a few minutes.',
  TOO_MANY_CALLS: 'You have called staff many times. Please wait a few minutes.',
  NOT_PAID_YET: 'You can rate after the bill is paid.',
  RATING_CLOSED: 'Rating for this bill is closed.',
  ITEMS_INVALID: 'Please check your cart.',
  ITEM_UNAVAILABLE: 'Sorry, an item just went out of stock.',
  OPTION_INVALID: 'Please check the item options.',
  NO_ACTIVE_SESSION: 'This bill is closed.',
  NOTHING_TO_BILL: 'Nothing to bill yet.',
  ORDER_NOT_CANCELLABLE: "This order can't be cancelled now.",
  ORDER_ALREADY_DECIDED: 'Already done.',
  ORDER_EXPIRED: 'This order expired before it could be accepted.',
  BOT_CHECK_FAILED: 'Security check failed. Please reload the page.',
  SESSION_CLOSED: 'This bill is closed.',
  REASON_REQUIRED: 'Please write a reason.',
  DISCOUNT_TOO_LARGE: 'Discount is more than the bill.',
  PENDING_ORDERS: 'Accept or reject pending orders first.',
  PAYMENT_INVALID: 'Check payment details.',
  PAYMENT_TOTAL_MISMATCH: 'Payment must equal the bill total.',
  SESSION_NOT_PAID: 'This bill is not paid.',
  UNDO_WINDOW_OVER: 'Undo time is over. The owner can reopen the bill.',
  TABLE_HAS_NEW_SESSION: 'A new bill already started on this table.',
  TABLE_HAS_OPEN_SESSION: 'This table has an open bill.',
  COUPON_INVALID: 'That code is not valid here. Check the spelling.',
  NAME_REQUIRED: 'Please write your name.',
  CANCEL_REASON_REQUIRED: 'Pick a reason for cancelling.',
  COUPON_ALREADY_USED: 'This phone has already used this coupon.',
  COUPON_USED_UP: 'Sorry, this coupon has been fully used.',
  COUPON_NOT_HERE: 'This coupon is not for this kind of order.',
  OFFER_ENDED: 'This offer has ended.',
  OFFER_NOT_STARTED: 'This offer has not started yet.',
  COUPON_NOT_WITH_DISCOUNT: 'This bill already has a discount. Only one discount per bill.',
  COUPON_APPLIED: 'This bill has a guest coupon. Remove the coupon first.',
  TOO_MANY_TRIES: 'Too many tries. Please wait 10 minutes.',
  REPEAT_TOO_MANY: 'Too many tries from this phone today. Ask at the counter.',
  COUPON_CODE_TAKEN: 'You already have an offer with this code.',
  LAST_FEATURE: 'Keep at least one: Tap Thali ordering or Repeat guests.',
  OPEN_BILLS: 'There are running bills or parcels. Finish them first.',
  REPEAT_POLICY: 'The owner has to accept the policy first.',
  REPEAT_EXPIRED: 'This code has ended. Ask the guest to scan again.',
  REPEAT_TODAY_DONE: 'This visit is already counted today.',
  REPEAT_MIN_BILL: 'The bill is still under the minimum for this offer.',
  REPEAT_NOT_READY: 'No reward for today yet.',
  REPEAT_DAILY_LIMIT: 'You have sent 40 messages today. Send the rest tomorrow.',
  BILL_NEEDED: 'Write the bill amount first.',
  PHONE_INVALID: 'Write a 10 digit mobile number.',
  BIRTHDAY_INVALID: 'Pick both the day and the month.',
  ADULT_ONLY: 'The card is for guests who are 18 or older.',
  TABLE_LIMIT: 'That is more tables than your plan has. Ask Tap Thali for more tables.',
  DELETE_NOT_ALLOWED: "History can't be deleted.",
  EMAIL_IN_USE: 'This email already has a login.',
  OWNER_NOT_FOUND: 'This restaurant has no owner login.',
  SLUG_IN_USE: 'This short name is already taken.',
  ORIGIN_NOT_ALLOWED: 'This website is not allowed to do that.',
  METHOD_NOT_ALLOWED: t.genericError,
  SERVER_ERROR: t.genericError,
};

/** Postgres constraint errors that can reach the owner app on direct edits. */
const PG_CODES: Record<string, string> = {
  '23505': 'This already exists.',
  '23514': 'Please check what you entered.',
  '23503': 'This is linked to something that no longer exists.',
  '42501': "You don't have permission for this.",
};

interface ErrLike {
  message?: string;
  code?: string;
  error?: string;
}

/** Turns any thrown/returned error into one short sentence. Never shows SQL or stack traces. */
export function friendlyError(err: unknown): string {
  if (!err) return t.genericError;
  if (typeof err === 'string') return MESSAGES[err] ?? t.genericError;
  const e = err as ErrLike;
  const code = (e.error ?? e.message ?? '').trim();
  if (MESSAGES[code]) return MESSAGES[code];
  if (e.code && PG_CODES[e.code]) return PG_CODES[e.code];
  if (/invalid login credentials/i.test(e.message ?? '')) return t.wrongLogin;
  if (/rate limit|too many/i.test(e.message ?? '')) return t.tooManyAttempts;
  if (/failed to fetch|network/i.test(e.message ?? '')) return t.offline;
  return t.genericError;
}

export function errorCode(err: unknown): string | null {
  const e = err as ErrLike | null;
  const code = (e?.error ?? e?.message ?? '').trim();
  return MESSAGES[code] ? code : null;
}
