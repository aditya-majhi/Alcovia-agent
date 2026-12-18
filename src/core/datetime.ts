import { isValid, parseISO } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { invalid } from "./errors.js";

export const instant = (s: string) => {
  const d = parseISO(s);
  if (
    !isValid(d) ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.test(
      s
    )
  )
    invalid("new_datetime must be a valid timezone-aware ISO timestamp");
  return d.getTime();
};

export const isoDate = (s: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return invalid("Dates must use YYYY-MM-DD");
  const y = Number(match[1]),
    mo = Number(match[2]),
    day = Number(match[3]),
    d = new Date(Date.UTC(y, mo - 1, day));
  if (
    d.getUTCFullYear() !== y ||
    d.getUTCMonth() !== mo - 1 ||
    d.getUTCDate() !== day
  )
    invalid("Invalid calendar date");
  return s;
};

export const storedDate = (s: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isoDate(s);
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!match) return null;
  return isoDate(`${match[3]}-${match[2]}-${match[1]}`);
};

export const addMin = (ms: number, n: number) => ms + n * 60000;

export function monthKey(time: number, zone: string) {
  const local = new TZDate(time, zone);
  return local.getFullYear() * 12 + local.getMonth();
}

// F016 closes bookings from Dec 30 until Jan 4 at local midnight.
export function overlapsBreak(start: number, end: number, zone: string) {
  const year = new TZDate(start, zone).getFullYear();
  return [year - 1, year].some(
    y =>
      start < new TZDate(y + 1, 0, 4, zone).getTime() &&
      end > new TZDate(y, 11, 30, zone).getTime()
  );
}
