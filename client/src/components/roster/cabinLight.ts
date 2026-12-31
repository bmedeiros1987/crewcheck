// Decoration only. No roster date, provider, account, holiday/pay rules or storage.
export function cabinLight(now = new Date()) {
  const month = now.getMonth() + 1, day = now.getDate();
  if (month === 12 && (day === 24 || day === 25)) return 'christmas';
  if ((month === 12 && day === 31) || (month === 1 && day === 1)) return 'new-year';
  if (month < 2 || month > 4) return 'day';

  // Gregorian Easter (Meeus/Jones/Butcher). Compare local civil days in UTC
  // so the Saturday to Tuesday of Carnival is independent of DST.
  const year = now.getFullYear(), a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1);
  const offset = (Date.UTC(year, month - 1, day) - easter) / 86400000;
  if (offset === 0) return 'easter';
  return offset >= -50 && offset <= -47 ? 'carnival' : 'day';
}
