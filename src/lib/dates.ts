// Calendar-date helpers. Dates are strings; arithmetic runs in UTC so daylight saving never shifts a day.
import type { Birthday, DateStr, PartialDate } from './model';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const DAY = 86_400_000;

export function toDateStr(d: Date): DateStr {
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today in the device's time zone. */
export function today(): DateStr {
  return toDateStr(new Date());
}

/** Local calendar date of a timestamp. */
export function dateOf(ts: number): DateStr {
  return toDateStr(new Date(ts));
}

function utc(s: DateStr): number {
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
}

function fromUtc(ms: number): DateStr {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function addDays(s: DateStr, n: number): DateStr {
  return fromUtc(utc(s) + n * DAY);
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: DateStr, b: DateStr): number {
  return Math.round((utc(b) - utc(a)) / DAY);
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

export function isDateStr(s: unknown): s is DateStr {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  return y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
}

export function isPartialDate(s: unknown): s is PartialDate {
  if (typeof s !== 'string') return false;
  if (/^\d{4}$/.test(s)) return Number(s) >= 1900 && Number(s) <= 2200;
  if (/^\d{4}-\d{2}$/.test(s)) return isDateStr(s + '-01');
  return isDateStr(s);
}

/** 'YYYY-MM-DD' or '--MM-DD' (year unknown). 29 February is allowed without a year. */
export function isBirthday(s: unknown): s is Birthday {
  if (typeof s !== 'string') return false;
  if (/^--\d{2}-\d{2}$/.test(s)) return isDateStr('2000' + s.slice(1));
  return isDateStr(s);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2019' -> '2019', '2019-05' -> 'May 2019', '2019-05-03' -> '3 May 2019'. */
export function formatPartialDate(s: PartialDate): string {
  if (s.length === 4) return s;
  const month = MONTHS[Number(s.slice(5, 7)) - 1]!;
  if (s.length === 7) return `${month} ${s.slice(0, 4)}`;
  return `${Number(s.slice(8, 10))} ${month} ${s.slice(0, 4)}`;
}

/** '--05-03' -> '3 May', '1990-05-03' -> '3 May 1990'. */
export function formatBirthday(b: Birthday): string {
  if (b.startsWith('--')) return `${Number(b.slice(5, 7))} ${MONTHS[Number(b.slice(2, 4)) - 1]!}`;
  return formatPartialDate(b);
}

/** '2026-12-30' -> 'Wed 30 Dec' (adds the year when it differs from `from`). */
export function formatDay(s: DateStr, from: DateStr = today()): string {
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(utc(s)).getUTCDay()]!;
  const base = `${wd} ${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]!.slice(0, 3)}`;
  return s.slice(0, 4) === from.slice(0, 4) ? base : `${base} ${s.slice(0, 4)}`;
}

/** '2026-12-30' -> 'Wednesday 30 December'. */
export function formatLongDay(s: DateStr): string {
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(utc(s)).getUTCDay()]!;
  return `${wd} ${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]!}`;
}

/** Next occurrence on or after `from`. 29 Feb falls on 28 Feb in non-leap years. `turns` is the age reached, if the year is known. */
export function nextBirthday(b: Birthday, from: DateStr): { date: DateStr; turns: number | null } {
  const hasYear = !b.startsWith('--');
  const m = Number(hasYear ? b.slice(5, 7) : b.slice(2, 4));
  const d = Number(hasYear ? b.slice(8, 10) : b.slice(5, 7));
  const born = hasYear ? Number(b.slice(0, 4)) : null;
  const at = (y: number): DateStr => `${pad(y, 4)}-${pad(m)}-${pad(Math.min(d, daysIn(y, m)))}`;
  let y = Number(from.slice(0, 4));
  if (at(y) < from) y++;
  return { date: at(y), turns: born === null ? null : y - born };
}

/** 'today', 'yesterday', 'tomorrow', '3 days ago', 'in 2 weeks', '5 months ago', '2 years ago'. */
export function relativeDay(date: DateStr, from: DateStr = today()): string {
  const d = diffDays(from, date);
  if (d === 0) return 'today';
  if (d === -1) return 'yesterday';
  if (d === 1) return 'tomorrow';
  const n = Math.abs(d);
  let text: string;
  if (n < 14) text = `${n} days`;
  else if (n < 60) text = `${Math.round(n / 7)} weeks`;
  else if (n < 730) text = `${Math.round(n / 30.44)} months`;
  else text = `${Math.floor(n / 365.25)} years`;
  return d < 0 ? `${text} ago` : `in ${text}`;
}
