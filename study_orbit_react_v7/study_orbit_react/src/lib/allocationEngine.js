import { explainViolations } from "./timetableDiagnostics.js";
import { datedPlanningInput } from "./datedSchedule.js";
import { studyWindows, validWindow } from "./availability.js";
import { halfHourUnits } from "./halfHours.js";
import { slotsOverlap } from "./planner.js";
import { daysBetween, priorityOf } from "./priorityEngine.js";
import { dateKey, formatHours, mondayFor, parseDate, WEEK_MINUTES } from "./time.js";

const DAY = 1440;
const monday = (asOf) => dateKey(mondayFor(parseDate(asOf)));
const locked = (slot) => slot.fixed || slot.protected;
const startOf = (slot) => slot.day * DAY + slot.start;
const endOf = (slot) => slot.day * DAY + slot.end;
const unitsNeeded = (minutes) => Math.max(0, Math.ceil(minutes / 30));
const validHours = (hours) => hours >= 0 && typeof hours === "number" && Number.isSafeInteger(hours * 2);

/** Keep the study-day owner of an overnight interval, even when clipped at midnight. */
export function planningWindows(phase, asOf, { commitments, recurring = false, academicCalendar } = {}) {
  phase = datedPlanningInput(phase, academicCalendar, asOf);
  const base = monday(asOf);
  const from = daysBetween(base, asOf) * DAY;
  const until = phase.planUntil
    ? Math.min(WEEK_MINUTES, (daysBetween(base, phase.planUntil) + 1) * DAY)
    : recurring ? Infinity : WEEK_MINUTES;
  const reserved = commitments ?? phase.slots.filter(locked).map(({ day, start, end }) => ({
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

function weeklyDeadlines(subject, base) {
  const due = new Map();
  for (const item of subject.deadlines || []) {
    if (item.status !== "open" || !(item.requiredHours > 0) || !(daysBetween(base, item.date) < 7)) continue;
    due.set(item.date, (due.get(item.date) || 0) + item.requiredHours);
  }
  return due;
}

/** Remaining hours are cumulative. Only complete future sessions can cover them. */
export function requiredBy(phase, subject, asOf) {
  const base = monday(asOf);
  const from = daysBetween(base, asOf) * DAY;
  const due = weeklyDeadlines(subject, base);
  const fixed = phase.slots.filter(locked);
  let hours = 0;
  return [...due.keys()].sort().map((date) => {
    const cutoff = (daysBetween(base, date) + 1) * DAY;
    hours += due.get(date);
    // Project placements have already been removed from the Fill windows.
    // Deduct their on-time minutes once from each cumulative requirement.
    const projects = minutesOf(phase.datedWorkload?.projects || [], subject.id, from,
      Math.min(cutoff, cutoffMinutes(subject, asOf)));
    return { date, cutoff, hours: Math.max(0, hours - projects / 60), lockedHours: minutesOf(fixed, subject.id, from, cutoff) / 60 };
  });
}

export function weeklyLimitErrors(subject) {
  const errors = [];
  const { minHours = 0, maxHours, name } = subject;
  if (!validHours(minHours) || (maxHours != null && !validHours(maxHours)))
    errors.push(`${name}: enter nonnegative weekly limits in whole or half hours.`);
  else if (maxHours != null && maxHours < minHours)
    errors.push(`${name}: the weekly minimum exceeds the maximum (${minHours}h vs ${maxHours}h). Lower Min or raise Max.`);
  return errors;
}

/** Check assigned nominal hours independently of advisory targets or search results. */
export function boundsErrors(phase, asOf, academicCalendar) {
  if (phase.academicType === "lecture") phase = datedPlanningInput(phase, academicCalendar, asOf);
  const errors = [];
  const from = daysBetween(monday(asOf), asOf) * DAY;
  for (const subject of phase.subjects) {
    errors.push(...weeklyLimitErrors(subject));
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

const windowMinutes = (windows) =>
  windows.reduce((total, { start, end }) => total + end - start, 0);

export function weeklyFillCapacity(phase, asOf, academicCalendar) {
  const input = datedPlanningInput(phase, academicCalendar, asOf);
  const windows = planningWindows(input, asOf, { commitments: [], recurring: asOf === monday(asOf) });
  return windows.reduce((units, w) => units + halfHourUnits(w.end - w.start), 0) / 2;
}

/**
 * Allocate weekly totals in half hours. Fixed sessions count towards their
 * subject's goal, and unavailable periods are excluded from the weekly budget.
 */
export function allocateWeek(phase, asOf, { weights, academicCalendar, useFullWeek = false } = {}) {
  const originalGoals = phase.targetHours;
  phase = datedPlanningInput(phase, academicCalendar, asOf);
  const dated = phase.datedWorkload;
  const errors = [];
  const windows = phase.availability?.windows || [];
  if (windows.some((window) => !validWindow(window)))
    errors.push("Correct invalid study or unavailable periods in Availability.");
  const capacityUnits = errors.length ? 0 : useFullWeek ? weeklyFillCapacity(phase, asOf, academicCalendar) * 2 : halfHourUnits(windowMinutes(studyWindows(windows)));
  const capacity = capacityUnits / 2;
  const locks = phase.slots.filter(locked);
  const subjectIds = new Set(phase.subjects.map(({ id }) => id));
  if (subjectIds.size !== phase.subjects.length)
    errors.push("Each subject must appear only once in the weekly allocation.");

  const validLocks = locks.every((slot) =>
    subjectIds.has(slot.subjectId) &&
    Number.isInteger(slot.day) && slot.day >= 0 && slot.day < 7 &&
    Number.isFinite(slot.start) && Number.isFinite(slot.end) &&
    slot.start >= 0 && slot.end <= 2880 && slot.end > slot.start && slot.end - slot.start <= 720,
  );
  const conflicts = (dated?.conflicts || []).filter(({ slot }) => slot.academic)
    .map(({ slot }) => ({ code: "academicConflict", id: slot.id }));
  if (!validLocks)
    errors.push("Check the subjects and times of locked or protected sessions.");
  else locks.forEach((slot, index) => {
    if (slot.calendarConflict)
      conflicts.push({ code: "lockedCalendarConflict", id: slot.id, index });
    for (let otherIndex = 0; otherIndex < index; otherIndex++)
      if (slotsOverlap(slot, locks[otherIndex])) conflicts.push({ code: "overlap", index, otherIndex });
  });
  if (conflicts.length) errors.push(...explainViolations(phase, locks, conflicts));
  if (errors.length) return { targetHours: null, totalTarget: null, capacity, errors };

  const rows = phase.subjects.map((subject) => {
    const { id, name, minHours = 0, maxHours } = subject;
    const limits = weeklyLimitErrors(subject);
    errors.push(...limits);
    // Only future locks ending by each cutoff can satisfy that prefix.
    // The largest residual covers all earlier prefixes without adding them twice.
    const extra = requiredBy(phase, subject, asOf).reduce((needed, due) =>
      Math.max(needed, due.hours * 60 - Math.round(due.lockedHours * 60)), 0);
    const min = Math.max(unitsNeeded(minutesOf(locks, id) + extra), minHours * 2);
    const max = maxHours == null ? capacityUnits : maxHours * 2;
    const manual = phase.manualTargets?.[id] === true;
    const target = useFullWeek ? originalGoals?.[id] : dated ? Math.max(min, Math.floor((phase.targetHours?.[id] || 0) * 2)) / 2
      : phase.targetHours?.[id];

    if (!limits.length && maxHours != null && min > max)
      errors.push(`${name}: locked time, required work or the weekly minimum exceeds the weekly maximum. At least ${min / 2}h needed, Max is ${maxHours}h. Check ${minutesOf(locks, id)} locked min, ${extra} additional deadline min and Min of ${minHours}h.`);
    if (manual && !validHours(target))
      errors.push(`${name}: enter a manual goal in nonnegative whole or half hours.`);
    else if (manual && !limits.length && (target * 2 < min || (maxHours != null && target * 2 > max)))
      errors.push(`${name}: the manual goal conflicts with weekly limits or required work. Goal ${target}h, required minimum ${min / 2}h${maxHours == null ? "" : ", maximum " + maxHours + "h"}. Edit the goal or clear Keep goal and suggest hours again.`);

    const priority = priorityOf(subject, asOf);
    const score = priority.eligible ? weights?.[id] ?? priority.score : 0;
    const weight = Number.isFinite(score) ? Math.max(0, score) : 0;
    return { id, weight, units: manual ? target * 2 : min, max: manual ? target * 2 : max };
  });

  const requiredUnits = rows.reduce((total, { units }) => total + units, 0);
  const budget = !useFullWeek && dated && !(phase.academicType === "lecture" && !dated.normalGoal) ? Math.min(capacityUnits, Math.max(requiredUnits, Math.floor(dated.adjustedGoal * 2))) : capacityUnits;
  let remaining = budget - requiredUnits;
  if (remaining < 0)
    errors.push(`Locked time, required work, weekly minimums and manual goals exceed available study time by ${formatHours(-remaining / 2)}h. ${requiredUnits / 2}h committed against ${budget / 2}h available. Add study time or review these commitments: ${rows.filter(r => r.units > 0).map(r => phase.subjects.find(s => s.id === r.id).name + " " + r.units / 2 + "h").join(", ")}.`);
  if (errors.length) return { targetHours: null, totalTarget: null, capacity, errors };

  // Give each eligible subject a first half hour when possible. With fewer
  // units than subjects, cover the highest priorities first.
  const eligible = rows.filter((row) => row.weight > 0 && row.units < row.max);
  const uncovered = eligible.filter((row) => row.units === 0)
    .sort((a, b) => b.weight - a.weight);
  for (const row of uncovered.slice(0, remaining)) {
    row.units++;
    remaining--;
  }

  // Bounded proportional allocation using the Webster divisor rule.
  // The highest weight / (units + 0.5) receives the next half hour.
  // Stable subject order breaks ties. Capped rows drop out of the allocation.
  while (remaining > 0) {
    let next;
    for (const row of eligible) {
      if (row.units >= row.max) continue;
      if (!next || row.weight / (row.units + 0.5) > next.weight / (next.units + 0.5))
        next = row;
    }
    if (!next) break;
    next.units++;
    remaining--;
  }

  const targetHours = Object.fromEntries(rows.map(({ id, units }) => [id, units / 2]));
  return { targetHours, totalTarget: (budget - remaining) / 2, capacity, errors };
}
