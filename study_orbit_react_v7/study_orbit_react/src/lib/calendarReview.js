import { calendarDates } from "./academicCalendar.js";
import { createDatedSchedule, datedMinutes, weekWorkload } from "./datedSchedule.js";
import { blockKey, dateKey, datedTime, mondayFor, parseDate, shiftDate } from "./time.js";
import { requiredBy } from "./allocationEngine.js";

/** Assess existing remaining requirements using eligible dated occurrences. */
export function calendarShortfalls(phase, schedule, asOf, blocks = {}, now) {
  const monday = mondayFor(parseDate(asOf));
  const occurrences = Array.from({ length: 7 }, (_, index) => {
    const base = shiftDate(monday, index);
    return schedule.slotsOn(base).filter((slot) => (!slot.academic || slot.activity === "project") && !slot.calendarConflict).map((slot) => ({ slot, base }));
  }).flat();
  return phase.subjects.flatMap((subject) => requiredBy(phase, subject, asOf).flatMap((due) => {
    const cutoff = shiftDate(parseDate(due.date), 1);
    const from = parseDate(asOf);
    const onTime = occurrences.reduce((sum, { slot, base }) => {
      if (slot.subjectId !== subject.id || datedTime(base, slot.start) < from ||
          datedTime(base, slot.end) > cutoff ||
          (subject.examDate && !subject.continueAfterExam && datedTime(base, slot.end) > parseDate(subject.examDate))) return sum;
      if (now && datedTime(base, slot.end) <= now && !blocks[blockKey(phase.id, base, slot.id)]?.done) return sum;
      return sum + datedMinutes(base, slot);
    }, 0);
    const missing = due.hours * 60 - onTime;
    return missing > 0 ? [{ key: `${subject.id}-${due.date}`, name: subject.name, date: due.date, minutes: missing }] : [];
  }));
}

export function previewCalendarWeek(phase, calendar, key, blocks, journal) {
  const schedule = createDatedSchedule(phase, calendar);
  const date = parseDate(key);
  const monday = dateKey(mondayFor(date));
  return { ...weekWorkload(phase, calendar, date, { schedule, blocks, journal }),
    shortfalls: calendarShortfalls(phase, schedule, monday, blocks),
  };
}

/** Review the next year of recurrence, plus the selected week and explicit event ranges. */
export function calendarConflicts(phases, calendar, previous, previewDate, today = new Date()) {
  const relevant = phases.filter((phase) => phase.academicType === "lecture" || phase.slots.some((slot) => slot.fixed || slot.protected));
  if (!relevant.length) return [];
  const week = mondayFor(parseDate(previewDate));
  const dates = new Set(calendarDates(dateKey(week), dateKey(shiftDate(week, 6))));
  const addRange = (start, end) => {
    const first = dateKey(shiftDate(parseDate(start), -1));
    const last = dateKey(shiftDate(parseDate(end), 1));
    for (const date of calendarDates(first, last)) dates.add(date);
  };
  addRange(dateKey(today), dateKey(shiftDate(today, 366)));
  for (const phase of relevant) {
    if (phase.academicType !== "lecture") continue;
    for (const row of phase.lectures || []) {
      if (row.date) dates.add(row.date);
      if (row.weekly && row.until && row.date && row.until >= row.date)
        addRange(row.date, row.until);
      for (const change of row.changes || []) if (change.date) dates.add(change.date);
    }
    for (const placement of phase.placements || []) dates.add(placement.date);
  }
  for (const event of [...(calendar?.events || []), ...(previous?.events || [])]) {
    if (event.effect === "note") continue;
    const yearEnd = dateKey(shiftDate(parseDate(event.start), 366));
    addRange(event.start, event.end < yearEnd ? event.end : yearEnd);
    if (event.end > yearEnd) addRange(event.end, event.end);
  }
  const bases = [...dates].sort().map(parseDate);
  const conflicts = [];
  for (const phase of relevant) {
    const before = previous && createDatedSchedule(phase, previous);
    const after = createDatedSchedule(phase, calendar);
    for (const base of bases) {
      const locks = after.slotsOn(base).filter((slot) => slot.calendarConflict);
      if (!locks.length) continue;
      const old = before?.slotsOn(base) || [];
      for (const slot of locks)
        if (!old.some((item) => item.calendarConflict && item.id === slot.id))
          conflicts.push({ day: dateKey(base), phase, slot });
    }
  }
  return conflicts;
}
