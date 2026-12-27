// Exchange calendar, session clock and the firm's operating schedule. All times are America/New_York.
import { addDays, dow, et } from './util.js';

const nth = (y, m, wd, n) => { let d = `${y}-${String(m).padStart(2, '0')}-01`; while (dow(d) !== wd) d = addDays(d, 1); return addDays(d, 7 * (n - 1)); };
const last = (y, m, wd) => { let d = addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1); while (dow(d) !== wd) d = addDays(d, -1); return d; };
const easter = (y) => { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433), mo = Math.floor((h + l - 7 * m + 90) / 25), da = (h + l - 7 * m + 33 * mo + 19) % 32; return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`; };
const observed = (d) => (dow(d) === 6 ? addDays(d, -1) : dow(d) === 0 ? addDays(d, 1) : d);

// US equity-market holidays by rule. `kind` closed = no cash session. CME Globex often runs a
// shortened session on some of these days, so the engine treats every one as "do not schedule".
export function holidays(y) {
  const h = [
    [`${y}-01-01`, "New Year's Day"], [nth(y, 1, 1, 3), 'Martin Luther King Jr. Day'], [nth(y, 2, 1, 3), "Presidents' Day"],
    [addDays(easter(y), -2), 'Good Friday'], [last(y, 5, 1), 'Memorial Day'], [`${y}-06-19`, 'Juneteenth'],
    [`${y}-07-04`, 'Independence Day'], [nth(y, 9, 1, 1), 'Labor Day'], [nth(y, 11, 4, 4), 'Thanksgiving'], [`${y}-12-25`, 'Christmas Day'],
  ];
  // A Saturday New Year's Day is not observed on the Friday before.
  return Object.fromEntries(h.filter(([d, n]) => !(n.startsWith('New Year') && dow(d) === 6)).map(([d, n]) => [observed(d), n]));
}
export const holiday = (date) => holidays(+date.slice(0, 4))[date] || null;
export const isTradeDate = (date) => dow(date) > 0 && dow(date) < 6 && !holiday(date);
export function prevTradeDates(date, n) { const out = []; let d = date; while (out.length < n) { if (isTradeDate(d)) out.unshift(d); d = addDays(d, -1); } return out; }
export function nextTradeDate(date) { let d = addDays(date, 1); while (!isTradeDate(d)) d = addDays(d, 1); return d; }
export const CALENDAR_NOTE = 'Holidays are calculated by rule, not read from CME Group. Confirm each week against the exchange calendar before relying on it.';

export function sessionAt(min) {
  if (min >= 1080 || min < 120) return 'asia';
  if (min < 480) return 'london';
  if (min < 570) return 'pre-open';
  if (min < 960) return 'new york';
  if (min < 1020) return 'close';
  return 'halt';
}
export const SESSION_NAME = { asia: 'Asia', london: 'London (research only)', 'pre-open': 'New York pre-open', 'new york': 'New York', close: 'Settlement', halt: 'Daily halt' };

// kind: trade = a preferred review window, brief = report, debate = war room, review = scoring.
export const SCHEDULE = [
  { at: 360, id: 'overnight', who: ['ATLAS', 'COMPASS', 'GLOBAL'], kind: 'brief', what: 'Global overnight intelligence' },
  { at: 480, id: 'council', who: ['ORACLE'], kind: 'brief', what: 'Economic council briefing' },
  { at: 540, id: 'prep', who: ['KING', 'PHANTOM', 'VANGUARD', 'MIDAS'], kind: 'brief', what: 'Trading desk preparation' },
  { at: 585, id: 'range', who: ['SPECTRE', 'GHOST'], kind: 'brief', what: 'Opening range review' },
  { at: 590, id: 'war-ny', who: ['ATLAS'], kind: 'debate', what: 'New York War Room' },
  { at: 600, id: 'opp-ny', who: ['ATLAS', 'REAPER'], kind: 'trade', what: 'Preferred New York opportunity review' },
  { at: 720, id: 'rev-ny', who: ['ECHO', 'SCOUT'], kind: 'review', what: 'New York session review' },
  { at: 990, id: 'recon', who: ['ECHO', 'QUANT'], kind: 'review', what: 'Daily performance reconciliation' },
  { at: 1140, id: 'asia-prep', who: ['ORACLE', 'GLOBAL'], kind: 'brief', what: 'Asia economic preparation' },
  { at: 1185, id: 'war-asia', who: ['ATLAS'], kind: 'debate', what: 'Asia War Room' },
  { at: 1200, id: 'opp-asia', who: ['ATLAS', 'REAPER'], kind: 'trade', what: 'Preferred Asia opportunity review' },
  { at: 1380, id: 'rev-asia', who: ['ECHO', 'SCOUT'], kind: 'review', what: 'Asia session review' },
];
export const SUNDAY = { at: 1080, id: 'week', who: ['ORACLE', 'NOSTRADAMUS', 'ATLAS'], kind: 'brief', what: 'Weekly economic outlook and scenario planning. No live trading by default.' };

export function dayPlan(date) {
  const wd = dow(date), h = holiday(date);
  if (wd === 0) return { date, open: false, why: 'Sunday: planning only', jobs: [SUNDAY] };
  if (wd === 6) return { date, open: false, why: 'Saturday: markets closed', jobs: [] };
  if (h) return { date, open: false, why: `${h}: no sessions scheduled`, jobs: [] };
  // Friday has no Asia session: Globex closes at 17:00 and reopens Sunday evening. The evening
  // before a closed day is skipped as well, because its session belongs to that closed day.
  const eve = wd !== 5 && isTradeDate(addDays(date, 1));
  return { date, open: true, why: eve ? 'Full schedule' : 'No Asia session tonight', jobs: SCHEDULE.filter((j) => eve || j.at < 1080) };
}
export function nextJob(ms = Date.now()) {
  const n = et(ms); let d = n.date;
  for (let i = 0; i < 10; i++, d = addDays(d, 1)) for (const j of dayPlan(d).jobs) if (i || j.at > n.min) return { ...j, date: d };
  return null;
}

const MONTH = { 1: 'F', 2: 'G', 3: 'H', 4: 'J', 5: 'K', 6: 'M', 7: 'N', 8: 'Q', 9: 'U', 10: 'V', 11: 'X', 12: 'Z' };
// Front contract by a simple roll rule: index futures roll on the Monday before the third Friday,
// gold rolls four business days before the first day of the delivery month. Volume may roll earlier.
export function frontContract(micro, date) {
  const y = +date.slice(0, 4), months = micro === 'MGC' ? [2, 4, 6, 8, 12] : [3, 6, 9, 12];
  for (const yy of [y, y + 1]) for (const m of months) {
    let roll;
    if (micro === 'MGC') { roll = `${yy}-${String(m).padStart(2, '0')}-01`; for (let k = 0; k < 4;) { roll = addDays(roll, -1); if (isTradeDate(roll)) k++; } }
    else roll = addDays(nth(yy, m, 5, 3), -4);
    if (date < roll) return `${micro}${MONTH[m]}${yy}`;
  }
}
