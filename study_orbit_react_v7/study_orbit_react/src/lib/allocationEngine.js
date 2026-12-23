// Scheduling foundation recovered from an interrupted implementation.
// Not connected to the phase builder or automatic plan updates yet.
import { studyWindows } from "./availability.js";
import { daysBetween, priorityOf } from "./priorityEngine.js";
import { dateKey, formatHours, mondayFor, parseDate, shiftDate, WEEK_MINUTES } from "./time.js";

const DAY = 1440;
const monday = (asOf) => dateKey(mondayFor(parseDate(asOf)));
const locked = (slot) => slot.fixed || slot.protected;
const startOf = (slot) => slot.day * DAY + slot.start;
const endOf = (slot) => slot.day * DAY + slot.end;
const unitsNeeded = (minutes) => Math.max(0, Math.ceil(minutes / 30));
const validHours = (hours) => hours >= 0 && typeof hours === "number" && Number.isSafeInteger(hours * 2);

/** Keep the study-day owner of an overnight interval, even when clipped at midnight. */
export function planningWindows(phase, asOf) {
  const base = monday(asOf);
  const from = daysBetween(base, asOf) * DAY;
  const until = phase.planUntil
    ? Math.min(WEEK_MINUTES, (daysBetween(base, phase.planUntil) + 1) * DAY)
    : WEEK_MINUTES;
  const reserved = phase.slots.filter(locked).map(({ day, start, end }) => ({
    day, start: start - 15, end: end + 15,
  }));
  return studyWindows(phase.availability?.windows || [], reserved)
    .map((window) => ({
      ...window,
      start: Math.max(window.start, from - window.day * DAY),
      end: Math.min(window.end, until - window.day * DAY),
    }))
    .filter((window) => window.start < window.end)
    .sort((a, b) => startOf(a) - startOf(b));
}

/** Exclusive end of automatic scheduling, in civil minutes from Monday. */
export function cutoffMinutes(subject, asOf) {
  if (!priorityOf(subject, asOf).eligible) return 0;
  if (!subject.examDate || subject.continueAfterExam) return Infinity;
  return daysBetween(monday(asOf), subject.examDate) * DAY;
}

/**
 * Maximum half-hour units ending by each minute, without subject restrictions.
 * A prefix either ends idle or ends with a complete 60–180 minute block.
 * Looking back past the 15 minute recovery also handles narrow gaps between windows.
 */
export function capacityByMinute(windows) {
  const best = new Uint16Array(WEEK_MINUTES + 1);
  let index = 0;
  for (let end = 1; end <= WEEK_MINUTES; end++) {
    best[end] = best[end - 1];
    while (index < windows.length && endOf(windows[index]) < end) index++;
    if (index === windows.length) continue;
    const earliest = startOf(windows[index]);
    for (let units = 2; units <= 6 && end - units * 30 >= earliest; units++) {
      const previous = Math.max(0, end - units * 30 - 15);
      best[end] = Math.max(best[end], best[previous] + units);
    }
  }
  return best;
}

function minutesOf(slots, subjectId, from = -Infinity, until = Infinity) {
  return slots.reduce((total, slot) =>
    slot.subjectId === subjectId && startOf(slot) >= from && endOf(slot) <= until
      ? total + slot.end - slot.start : total, 0);
}

/** Remaining hours are cumulative. Only complete future sessions can cover them. */
export function requiredBy(phase, subject, asOf) {
  const base = monday(asOf);
  const from = daysBetween(base, asOf) * DAY;
  const due = new Map();
  for (const item of subject.deadlines || []) {
    if (item.status !== "open" || !(item.requiredHours > 0) || daysBetween(base, item.date) >= 7) continue;
    due.set(item.date, (due.get(item.date) || 0) + item.requiredHours);
  }
  const fixed = phase.slots.filter(locked);
  let hours = 0;
  return [...due.keys()].sort().map((date) => {
    const cutoff = (daysBetween(base, date) + 1) * DAY;
    hours += due.get(date);
    return { date, cutoff, hours, lockedHours: minutesOf(fixed, subject.id, from, cutoff) / 60 };
  });
}

function limitErrors(subject) {
  const errors = [];
  const { minHours = 0, maxHours, name } = subject;
  if (!validHours(minHours) || (maxHours != null && !validHours(maxHours)))
    errors.push(`${name}: enter nonnegative weekly limits in whole or half hours.`);
  else if (maxHours != null && maxHours < minHours)
    errors.push(`${name}: the weekly minimum exceeds the maximum.`);
  return errors;
}

/** Check assigned nominal hours independently of advisory targets or search results. */
export function boundsErrors(phase, asOf) {
  const errors = [];
  const from = daysBetween(monday(asOf), asOf) * DAY;
  for (const subject of phase.subjects) {
    errors.push(...limitErrors(subject));
    const scheduled = minutesOf(phase.slots, subject.id) / 60;
    if (scheduled < subject.minHours)
      errors.push(`${subject.name}: ${formatHours(subject.minHours - scheduled)}h below the weekly minimum.`);
    if (subject.maxHours != null && scheduled > subject.maxHours)
      errors.push(`${subject.name}: ${formatHours(scheduled - subject.maxHours)}h above the weekly maximum.`);
    for (const due of requiredBy(phase, subject, asOf)) {
      const placed = minutesOf(phase.slots, subject.id, from, due.cutoff) / 60;
      if (placed < due.hours)
        errors.push(`${subject.name}: missing ${formatHours(due.hours - placed)}h by ${due.date}. Check the deadline's remaining hours.`);
    }
  }
  return errors;
}

/**
 * Multiple-choice knapsack over subject totals. For equal pinned coverage,
 * maximise sum(weight * log(1 + hours)), including existing hours in each utility.
 * One new half hour alone cannot form a session. Use rolling scores and store
 * just the chosen units for traceback. C <= 336 for a single civil week.
 */
function distribute(rows, capacity) {
  let prev = new Float64Array(capacity + 1).fill(-Infinity);
  prev[0] = 0;
  let previousPins = new Uint16Array(capacity + 1);
  for (const row of rows) {
    const next = new Float64Array(capacity + 1).fill(-Infinity);
    const pins = new Uint16Array(capacity + 1);
    row.choice = new Uint16Array(capacity + 1);
    for (let units = row.min; units <= row.max; units++) {
      if (units === 1) continue;
      const gain = row.weight * Math.log1p(units * 30 / (60 + row.fixed));
      for (let total = units; total <= row.prefix; total++) {
        const before = total - units;
        if (prev[before] === -Infinity) continue;
        const covered = previousPins[before] + (row.pinned ? units : 0);
        const score = prev[before] + gain;
        if (covered > pins[total] || (covered === pins[total] && score > next[total])) {
          pins[total] = covered;
          next[total] = score;
          row.choice[total] = units;
        }
      }
    }
    prev = next;
    previousPins = pins;
  }
  let best = 0;
  for (let i = 1; i <= capacity; i++)
    if (previousPins[i] > previousPins[best] ||
        (previousPins[i] === previousPins[best] && prev[i] > prev[best])) best = i;
  for (let i = rows.length - 1; i >= 0; i--) {
    rows[i].units = rows[i].choice[best];
    best -= rows[i].units;
  }
}

/** Solve the weekly allocation relaxation. Only placement can certify a timetable. */
export function allocateWeek(phase, asOf, options = {}) {
  const errors = [], warnings = [];
  const base = monday(asOf);
  const capacityAt = capacityByMinute(planningWindows(phase, asOf));
  const free = capacityAt[WEEK_MINUTES];
  const locks = phase.slots.filter(locked);
  const capacity = free / 2 + locks.reduce((m, slot) => m + slot.end - slot.start, 0) / 60;
  const rows = phase.subjects.map((subject) => {
    const { id, name, minHours = 0, maxHours } = subject;
    errors.push(...limitErrors(subject));
    const fixed = minutesOf(locks, id);
    const cutoff = Math.min(WEEK_MINUTES, cutoffMinutes(subject, asOf));
    const pinned = phase.manualTargets?.[id] === true;
    const target = phase.targetHours?.[id] ?? 0;
    const due = requiredBy(phase, subject, asOf);
    let min = unitsNeeded(minHours * 60 - fixed);
    for (const item of due) {
      if (item.date < asOf)
        errors.push(`${name}: overdue required work on ${item.date}. Update the date or mark it complete.`);
      min = Math.max(min, unitsNeeded((item.hours - item.lockedHours) * 60));
    }
    if (min === 1) min = 2;
    let max = capacityAt[cutoff];
    if (maxHours != null) {
      if (fixed > maxHours * 60)
        errors.push(`${name}: locked time exceeds the weekly maximum by ${formatHours(fixed / 60 - maxHours)}h.`);
      max = Math.min(max, Math.max(0, Math.floor((maxHours * 60 - fixed) / 30)));
    }
    if (min > max)
      errors.push(`${name}: need ${min / 2}h of new sessions but at most ${max / 2}h fit before the cutoff and within the weekly limit. New sessions need at least 1h.`);
    if (pinned) max = Math.min(max, Math.max(min, Math.floor((target * 60 - fixed) / 30)));
    const score = options.weights?.[id] ?? priorityOf(subject, asOf).score;
    const weight = Number.isFinite(score) ? Math.max(0, score) : 0;
    return { id, name, fixed, cutoff, pinned, target, min, max, weight, due, prefix: free, units: 0 };
  }).sort((a, b) => a.cutoff - b.cutoff);

  // At each cutoff, earlier subjects must fit in full. Reserve only the
  // cumulative deadline work of later subjects, without double counting it.
  for (let end = DAY; end <= WEEK_MINUTES; end += DAY) {
    let mandatory = 0;
    let reserved = 0;
    for (const row of rows) {
      if (row.cutoff <= end) mandatory += row.min;
      else {
        let needed = 0;
        for (const due of row.due)
          if (due.cutoff <= end)
            needed = Math.max(needed, unitsNeeded((due.hours - due.lockedHours) * 60));
        reserved += needed;
      }
    }
    const missing = mandatory + reserved - capacityAt[end];
    if (missing > 0) {
      const date = dateKey(shiftDate(parseDate(base), end / DAY - 1));
      errors.push(`By ${date}, mandatory study needs ${missing / 2}h more than the available block capacity.`);
    }
    for (const row of rows)
      if (row.cutoff <= end) row.prefix = Math.min(row.prefix, capacityAt[end] - reserved);
  }
  if (!errors.length) distribute(rows, free);
  const targetHours = Object.fromEntries(rows.map((row) => {
    const planned = row.fixed / 60 + row.units / 2;
    if (!errors.length && row.pinned && planned !== row.target)
      warnings.push(`${row.name}: kept the manual goal of ${row.target}h. The allocation allows ${formatHours(planned)}h.`);
    if (!errors.length && !row.pinned && row.weight > 0 && row.max > 0 && !planned)
      warnings.push(`${row.name}: no full session allocated. Set a minimum or adjust availability.`);
    return [row.id, row.pinned ? row.target : Math.ceil(planned * 2) / 2];
  }));
  const totalTarget = Object.values(targetHours).reduce((sum, h) => sum + h, 0);
  return { targetHours, totalTarget, capacity, errors, warnings };
}
