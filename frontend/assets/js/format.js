/** Accepts ISO strings with or without a timezone suffix (treats missing as UTC). */
export function parseDate(iso) {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
}
export const fmtDate = (iso) =>
  new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(parseDate(iso));
export const fmtDateTime = (iso) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parseDate(iso));

export function money(cents, currency = "USD") {
  if (!cents) return "Free";
  return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 })
    .format(cents / 100);
}
