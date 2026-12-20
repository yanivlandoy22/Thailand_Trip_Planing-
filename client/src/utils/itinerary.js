// Builds the chronological day-grouped itinerary from bookings.
// Pure module — unit-tested from the server test suite.
import { parseWall, dayKey, hasTime } from './wallTime.js';

// Round-trip flights store the return departure only in a field ("חזור: המראה"),
// e.g. "30.12.2026 23:55" — local wall time at the departure airport.
export function returnFlightDeparture(booking) {
  for (const f of booking.fields || []) {
    if (!f.label || !f.label.includes('חזור') || !f.label.includes('המראה')) continue;
    const m = String(f.value || '').match(/(\d{1,2})[./](\d{1,2})[./](\d{4})\D+(\d{1,2}):(\d{2})/);
    if (!m) continue;
    const date = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]));
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

// Entries: every dated booking once, except hotels which contribute BOTH a
// check-in entry (start_at) and a check-out entry (end_at) — render-time only.
export function buildEntries(bookings) {
  const entries = [];
  for (const booking of bookings) {
    const start = parseWall(booking.start_at);
    if (!start) continue;
    if (booking.type === 'hotel') {
      entries.push({ id: `${booking.id}-in`, booking, at: start, hotelEvent: 'checkin' });
      const end = parseWall(booking.end_at);
      if (end) entries.push({ id: `${booking.id}-out`, booking, at: end, hotelEvent: 'checkout' });
    } else {
      entries.push({ id: booking.id, booking, at: start, hotelEvent: null });
      if (booking.type === 'flight') {
        const back = returnFlightDeparture(booking);
        if (back && back > start) entries.push({ id: `${booking.id}-return`, booking, at: back, hotelEvent: null, flightLeg: 'return' });
      }
    }
  }
  entries.sort((a, b) => a.at - b.at);
  return entries;
}

// -> {groups: [{key, date, dayIndex, entries[]}], undated: [bookings]}
// dayIndex counts calendar days from the first trip day (day 1).
export function buildItinerary(bookings) {
  const entries = buildEntries(bookings);
  const groups = [];
  let current = null;
  const firstDay = entries.length ? startOfUTCDay(entries[0].at) : null;
  for (const entry of entries) {
    const key = dayKey(entry.at);
    if (!current || current.key !== key) {
      current = {
        key,
        date: entry.at,
        dayIndex: 1 + Math.round((startOfUTCDay(entry.at) - firstDay) / 86400000),
        entries: [],
      };
      groups.push(current);
    }
    current.entries.push(entry);
  }
  const undated = bookings.filter((b) => !parseWall(b.start_at));
  return { groups, undated };
}

function startOfUTCDay(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

// The current/next entry ("הבא בתור"): first entry ending/starting at or after now.
// `now` must be wall time expressed as-if-UTC (see nowAsWall).
// Entries without a real time (date-only, stored as 00:00) are skipped on the
// first pass so they don't steal the highlight; they're only a fallback.
export function findNextEntryId(groups, now) {
  for (const timedOnly of [true, false]) {
    for (const group of groups) {
      for (const entry of group.entries) {
        if (timedOnly && !hasTime(entry.at)) continue;
        if (entry.at >= now) return entry.id;
      }
    }
  }
  return null;
}

// "Now" in Thailand wall time (Asia/Bangkok), expressed as-if-UTC, so the
// "next up" highlight is right no matter which timezone the viewer's device is in.
export function nowAsWall() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date());
  const get = (type) => Number(parts.find((x) => x.type === type).value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')));
}

// True when today falls within the trip's date span (for auto-scroll).
export function isDuringTrip(groups, now) {
  if (!groups.length) return false;
  const first = groups[0].entries[0]?.at;
  const lastGroup = groups[groups.length - 1];
  const last = lastGroup.entries[lastGroup.entries.length - 1]?.at;
  return first && last && now >= startOfUTCDayDate(first) && now <= endOfUTCDayDate(last);
}

function startOfUTCDayDate(date) {
  return new Date(startOfUTCDay(date));
}

function endOfUTCDayDate(date) {
  return new Date(startOfUTCDay(date) + 86400000 - 1);
}
