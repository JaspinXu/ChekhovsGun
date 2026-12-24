/**
 * One old save at a time, for the pile that nothing you scroll past brings back.
 *
 * What was saved on this day in another year comes first, the longest ago of
 * them; otherwise one drawn by lot, the same one all day. A save that came
 * without its date (from a scanned list) counts as old: it was there before us.
 */
import { STATUS_ACTIVE } from "../core/ids.js";

const FRESH_DAYS = 14; // still on your mind

export const dayOf = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

/** Depends on the day and the save, and on nothing else (FNV-1a). */
function lot(day, id) {
  let hash = 2166136261;
  for (const ch of `${day}|${id}`) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  return hash >>> 0;
}

/** `{ item, years }`, `years` being how many years ago today it was saved (0: some other day); null when nothing is old. */
export function pick(items, { now = new Date(), passed = [] } = {}) {
  const day = dayOf(now);
  const yearsAgoToday = ({ savedAt, imported }) => {
    const then = new Date((savedAt || 0) * 1000);
    return !imported && savedAt && then.getMonth() === now.getMonth() && then.getDate() === now.getDate()
      ? now.getFullYear() - then.getFullYear() : 0;
  };
  let best = null;
  for (const item of items) {
    if ((item.status || STATUS_ACTIVE) !== STATUS_ACTIVE || passed.includes(item.id)) continue;
    if (!item.imported && now / 1000 - (item.savedAt || 0) < FRESH_DAYS * 86400) continue;
    const one = { item, years: yearsAgoToday(item), lot: lot(day, item.id) };
    if (!best || one.years > best.years || (one.years === best.years && one.lot > best.lot)) best = one;
  }
  return best && { item: best.item, years: best.years };
}
