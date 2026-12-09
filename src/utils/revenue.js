/* Revenue helpers.
 *
 * Revenue in this ERP is derived entirely from the `payments` collection:
 * the dashboard, the payments page and the monthly report all sum
 * `payment.amount` over a date window. That means anything that removes a
 * payment document also rewrites every report that window covers.
 *
 * Deleting a member must therefore only drop the payments that belong to the
 * *current* month. Payments from earlier months are kept so closed months
 * keep reporting exactly what they reported before the deletion.
 */

/** Amount a payment contributes to revenue (matches the report/dashboard sums). */
export function paymentAmount(payment) {
  if (!payment) return 0;
  const raw = payment.amount ?? payment.paidAmount ?? 0;
  return Number(raw) || 0;
}

/** `YYYY-MM` for a date-ish value, or null when it cannot be parsed. */
export function monthKey(dateLike) {
  if (!dateLike) return null;
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** `YYYY-MM` of the month we are currently in. */
export function currentMonthKey(now = new Date()) {
  return monthKey(now);
}

/** True when `dateLike` falls inside the month of `now`. */
export function isCurrentMonth(dateLike, now = new Date()) {
  const key = monthKey(dateLike);
  return key !== null && key === currentMonthKey(now);
}

/**
 * Split a member's payments into the ones that may be removed when the member
 * is deleted (this month's) and the ones that must be preserved (every earlier
 * month).
 *
 * Payments with a missing or unparseable date are treated as historical: they
 * are never silently dropped, because we cannot prove they belong to the
 * current month's revenue.
 *
 * @returns {{ monthKey: string|null, currentMonth: object[], historical: object[], currentMonthTotal: number }}
 */
export function splitPaymentsForMemberDeletion(payments = [], now = new Date()) {
  const key = currentMonthKey(now);
  const currentMonth = [];
  const historical = [];

  for (const payment of payments) {
    const paymentMonth = monthKey(payment?.date);
    if (paymentMonth !== null && paymentMonth === key) currentMonth.push(payment);
    else historical.push(payment);
  }

  const currentMonthTotal = currentMonth.reduce((sum, p) => sum + paymentAmount(p), 0);
  return { monthKey: key, currentMonth, historical, currentMonthTotal };
}

/** Sum of `payments` that fall inside the month of `now`. */
export function currentMonthRevenue(payments = [], now = new Date()) {
  return payments
    .filter((p) => isCurrentMonth(p?.date, now))
    .reduce((sum, p) => sum + paymentAmount(p), 0);
}
