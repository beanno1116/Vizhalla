// Decides what shows when. Used by the players, and by the editor to describe it.
//
// A "when" can have any of these, and leaving one out means there's no limit:
//   days: ['mon', 'tue'], from: '06:00', to: '10:30', startDate: '2026-12-20', endDate: '2026-12-26'
// Times are the store's own. A time range past midnight, such as 22:00 to 02:00, belongs to the day it starts on.

export const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
const FULL_DAY = 24 * 60;

/** The store's date, weekday and minutes since midnight at a point in time. */
export function storeTime(ms, timeZone) {
  const options = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
  let format;
  // An unknown time zone shouldn't leave a screen empty. The player's own is the best guess then.
  try { format = new Intl.DateTimeFormat('en-US', { ...options, timeZone }); } catch { format = new Intl.DateTimeFormat('en-US', options); }
  const part = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, value]));
  return momentOn(`${part.year}-${part.month}-${part.day}`, +part.hour * 60 + +part.minute);
}
/** The same for a date and minutes that are known. Counts in UTC, where every day has 24 hours. */
export const momentOn = (date, minutes) => ({ date, day: DAYS[(new Date(`${date}T00:00Z`).getUTCDay() + 6) % 7][0], minutes });
/** Another date, some days later or, below zero, earlier. */
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const dayBefore = ({ date }) => momentOn(addDays(date, -1), 0);
const minutesOf = time => { const [hours, minutes] = time.split(':'); return hours * 60 + +minutes; };

const allowsDay = (when, { date, day }) =>
  (!when.days?.length || when.days.includes(day)) && (!when.startDate || date >= when.startDate) && (!when.endDate || date <= when.endDate);

/** @param moment from storeTime */
export function isActive(when, moment) {
  if (!when) return true;
  const from = when.from ? minutesOf(when.from) : 0, to = when.to ? minutesOf(when.to) : FULL_DAY;
  if (from < to) return allowsDay(when, moment) && moment.minutes >= from && moment.minutes < to;
  return allowsDay(when, moment) && moment.minutes >= from || allowsDay(when, dayBefore(moment)) && moment.minutes < to;
}

/**
 * The deck to show: the first in the schedule whose time it is, or else the usual one. Ones with dates go before
 * ones without, so a holiday wins from the ordinary week.
 * @param schedule [{ deckId, when }]
 */
export function deckAt(schedule, usual, moment) {
  const hasDates = ({ when }) => !!(when.startDate || when.endDate);
  const active = (schedule ?? []).filter(({ when }) => isActive(when, moment));
  return (active.find(hasDates) ?? active[0])?.deckId ?? usual;
}

/** Minutes since midnight, such as 390, as "6:30 AM". */
export const describeTime = (minutes, locale) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(minutes * 60_000));
export const describeDate = (date, locale, options = { month: 'short', day: 'numeric', year: 'numeric' }) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(Date.parse(`${date}T00:00Z`));

/** Such as "Mon to Fri, 6:00 AM to 10:30 AM". */
export function describeWhen(when, locale) {
  const time = value => describeTime(minutesOf(value), locale), date = value => describeDate(value, locale);
  const parts = [];
  const picked = DAYS.map(([id], i) => when?.days?.includes(id) ? i : -1).filter(i => i >= 0);
  if (picked.length && picked.length < 7) {
    const inARow = picked.length > 2 && picked.at(-1) - picked[0] === picked.length - 1;
    parts.push(inARow ? `${DAYS[picked[0]][1]} to ${DAYS[picked.at(-1)][1]}` : picked.map(i => DAYS[i][1]).join(', '));
  }
  if (!parts.length && (when?.from || when?.to) && !when.startDate && !when.endDate) parts.push('Every day');
  if (when?.from && when?.to) parts.push(`${time(when.from)} to ${time(when.to)}`);
  else if (when?.from) parts.push(`from ${time(when.from)}`);
  else if (when?.to) parts.push(`until ${time(when.to)}`);
  if (when?.startDate && when.startDate === when.endDate) parts.push(date(when.startDate));
  else if (when?.startDate && when?.endDate) parts.push(`${date(when.startDate)} to ${date(when.endDate)}`);
  else if (when?.startDate) parts.push(`starting ${date(when.startDate)}`);
  else if (when?.endDate) parts.push(`through ${date(when.endDate)}`);
  return parts.join(', ') || 'Always';
}
