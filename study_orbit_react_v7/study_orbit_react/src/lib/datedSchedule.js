import { limitsWeeklyFill } from "./learningPolicy.js";
import { learningFillWindows } from "./learningCapacity.js";
import { preserveSession } from "./studyBlocks.js";
import { academicSessions, activityEffort, isClass, isLecture, withinPeriod } from "./lectures.js";
import { progressForWeek } from "./progress.js";
import { studyWindows } from "./availability.js";
import { eventsOn, isHoliday } from "./academicCalendar.js";
import { datedMinutes, datedTime, blockKey, dateKey, mondayFor, mondayIndex, parseDate, shiftDate } from "./time.js";

const DAY = 1440;
export { datedMinutes } from "./time.js";
const locked = (slot) => slot.fixed || slot.protected;


function merge(intervals) {
  const result = [];
  for (const interval of [...intervals].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && last.end >= interval.start) last.end = Math.max(last.end, interval.end);
    else result.push({ start: interval.start, end: interval.end });
  }
  return result;
}

function intersect(left, right) {
  return merge(left.flatMap((a) => right.flatMap((b) => {
    const start = Math.max(a.start, b.start);
    const end = Math.min(a.end, b.end);
    return start < end ? [{ start, end }] : [];
  })));
}

function subtract(windows, blocks) {
  return blocks.reduce((pieces, block) => pieces.flatMap(({ start, end }) => {
    if (start >= block.end || end <= block.start) return [{ start, end }];
    return [
      ...(start < block.start ? [{ start, end: block.start }] : []),
      ...(end > block.end ? [{ start: block.end, end }] : []),
    ];
  }), windows);
}

function civilPieces(rows, base, offset) {
  return rows.filter((row) => row.day === mondayIndex(base))
    .flatMap((row) => intersect(
      [{ start: row.start - offset, end: row.end - offset }], [{ start: 0, end: DAY }],
    ));
}

function takeMinutes(windows, date, budget) {
  const result = [];
  for (const window of windows) {
    if (budget <= 0) break;
    let end = window.end;
    if (datedMinutes(date, window) > budget) {
      let low = Math.ceil(window.start), high = Math.floor(end);
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (datedMinutes(date, { start: window.start, end: middle }) <= budget) low = middle;
        else high = middle - 1;
      }
      end = low;
    }
    const minutes = datedMinutes(date, { start: window.start, end });
    if (minutes > 0) result.push({ start: window.start, end });
    budget -= minutes;
  }
  return result;
}

/** Resolve one phase against approved civil dates. Cache only for the lifetime of those inputs. */
export function createDatedSchedule(phase, calendar) {
  const days = new Map(), occurrences = new Map();
  const academics = academicSessions(phase, calendar);
  const taskDates = new Map();
  for (const [date, sessions] of academics)
    for (const slot of sessions) if (slot.taskId) taskDates.set(slot.taskId, date);
  const availability = phase?.availability?.windows || [];
  const blocked = availability.filter((window) => window.kind === "unavailable");
  const baseline = [...studyWindows(availability), ...(phase?.slots || [])];
  const civil = (rows, date, restrictToPhase = false) => merge([
    ...civilPieces(rows, date, 0),
    ...(!restrictToPhase || withinPeriod(phase, dateKey(shiftDate(date, -1)))
      ? civilPieces(rows, shiftDate(date, -1), DAY) : []),
  ]);

  function day(date) {
    const key = dateKey(date);
    if (days.has(key)) return days.get(key);
    const events = eventsOn(calendar, key);
    const previous = eventsOn(calendar, dateKey(shiftDate(date, -1)));
    const effects = events.filter((event) => event.effect !== "note");
    const custom = new Map();
    for (const event of effects.filter((event) => event.effect === "custom"))
      custom.set(event.id, event.windows);
    for (const event of previous.filter((event) => event.effect === "custom")) {
      const tails = event.windows.filter((window) => window.end > DAY)
        .map((window) => ({ start: Math.max(0, window.start - DAY), end: window.end - DAY }));
      if (tails.length) custom.set(event.id, [...(custom.get(event.id) || []), ...tails]);
    }
    const active = Boolean(phase && withinPeriod(phase, key));
    const normal = active ? subtract(civil(baseline, date, true), civil(blocked, date)) : [];
    const closed = effects.some((event) => ["rest", "unavailable"].includes(event.effect));
    const optional = !closed && effects.some((event) => event.effect === "optional");
    const locks = civil(phase?.slots.filter(locked) || [], date, active);
    const limit = Math.min(Infinity, ...effects.filter((event) => event.effect === "reduced").map((event) => event.minutes));
    const customWindows = [...custom.values()].map((windows) => intersect(windows, [{ start: 0, end: DAY }]));
    let usable = normal;
    if (customWindows.length) {
      const [first, ...others] = customWindows;
      usable = subtract(others.reduce(intersect, first), civil(blocked, date));
    }
    if (!active || closed) usable = [];
    // Give locks first claim on a capacity limit. A lock outside the resulting
    // windows is displayed as a conflict and is never edited by the projection.
    if (Number.isFinite(limit)) {
      const reserved = takeMinutes(intersect(usable, locks), date, limit);
      const left = limit - reserved.reduce((sum, window) => sum + datedMinutes(date, window), 0);
      usable = merge([...reserved, ...takeMinutes(subtract(usable, locks), date, left)]);
    }
    const sessions = (academics.get(key) || []).map(slot => ({ ...slot }));
    const occupied = sessions.map(slot => ({ start: slot.occupiedStart, end: slot.occupiedEnd }));
    const overlaps = (a, b) => a.start < b.end && b.start < a.end;
    const contains = (window, slot) => window.start <= slot.start && window.end >= slot.end;
    let budget = limit;
    for (const [i, slot] of sessions.entries()) {
      const interval = occupied[i];
      const length = datedMinutes(date, slot);
      const outside = slot.taskId ? !usable.some(window => contains(window, slot))
        : customWindows.some(windows => !windows.some(window => contains(window, interval)));
      if (closed || optional || outside || length > budget ||
          civil(blocked, date).some(block => overlaps(block, interval)) ||
          locks.some(lock => overlaps(lock, interval)) ||
          occupied.some((other, j) => i !== j && overlaps(other, interval))) slot.calendarConflict = true;
      if (!slot.calendarConflict) budget -= length;
    }
    // A changed academic calendar can invalidate a previously approved prerequisite.
    // Earlier dates resolve independently. Same-day prerequisites precede their dependants.
    for (const slot of [...sessions].sort((a, b) => a.start - b.start)) {
      if (!slot.dependencies || slot.calendarConflict) continue;
      for (const id of slot.dependencies) {
        const earlier = taskDates.get(id);
        const candidates = earlier === key ? sessions : earlier && earlier < key ? day(parseDate(earlier)).sessions : [];
        if (!candidates.some(item => item.taskId === id && !item.calendarConflict)) slot.calendarConflict = true;
      }
    }
    if (sessions.length) {
      usable = subtract(usable, occupied);
      if (Number.isFinite(budget)) usable = takeMinutes(usable, date, budget);
    }
    const result = {
      active, events, normal, usable, optional, closed, sessions,
      holidayClosure: isLecture(phase) && closed && events.some(isHoliday),
      studyBaseline: sessions.length ? subtract(normal, occupied) : normal, custom: customWindows.length > 0,
      affected: sessions.length > 0 || effects.length > 0 || customWindows.length > 0,
    };
    days.set(key, result);
    return result;
  }

  function slotsOn(base) {
    const key = dateKey(base);
    if (occurrences.has(key)) return occurrences.get(key);
    if (!phase || !withinPeriod(phase, key)) return [];
    const today = day(base), tomorrow = day(shiftDate(base, 1));
    // A dated learning proposal may explicitly replace unlocked Fill rows.
    // Releasing the placement restores them. A later manual edit always wins.
    const released = new Set(today.sessions.flatMap(slot => slot.calendarConflict ? [] : slot.releases || []));
    const rows = phase.slots.filter((slot) => slot.day === mondayIndex(base) &&
      (!released.has(slot.id) || preserveSession(slot)));
    if (!today.affected && !tomorrow.affected && tomorrow.active &&
        datedMinutes(base, { start: 0, end: 2 * DAY }) === 2 * DAY) return rows;
    const permitted = merge([
      ...(today.active && !today.optional ? (today.affected ? today.usable : [{ start: 0, end: DAY }]) : []),
      ...(tomorrow.active && !tomorrow.optional
        ? (tomorrow.affected ? tomorrow.usable : [{ start: 0, end: DAY }])
          .map(({ start, end }) => ({ start: start + DAY, end: end + DAY }))
        : []),
    ]).filter((window) => datedMinutes(base, window) > 0);
    const projected = rows.flatMap((slot) => {
      const fits = permitted;
      if (datedMinutes(base, slot) > 0 &&
          fits.some((window) => window.start <= slot.start && window.end >= slot.end)) return [slot];
      if (today.holidayClosure && slot.end <= DAY) return [];
      if (locked(slot)) return [{ ...slot, calendarConflict: true }];
      const pieces = intersect([slot], fits)
        .sort((a, b) => datedMinutes(base, b) - datedMinutes(base, a) || a.start - b.start);
      return pieces.length && datedMinutes(base, pieces[0]) > 0 ? [{ ...slot, ...pieces[0] }] : [];
    });
    if (today.custom && !today.optional && !today.closed) {
      const occupied = [
        ...civilPieces(phase.slots, shiftDate(base, -1), DAY),
        ...civilPieces(projected, base, 0),
      ];
      let free = subtract(today.usable, occupied);
      const placed = new Set(projected.map((slot) => slot.id));
      for (const slot of rows.filter((slot) => !placed.has(slot.id) && slot.end <= DAY)) {
        const length = datedMinutes(base, slot);
        const window = free.find((candidate) => length > 0 && datedMinutes(base, candidate) >= length);
        if (!window) continue;
        const [fit] = takeMinutes([window], base, length);
        if (!fit || datedMinutes(base, fit) !== length) continue;
        projected.push({ ...slot, ...fit });
        free = subtract(free, [fit]);
      }
    }
    projected.push(...today.sessions);
    projected.sort((a, b) => a.start - b.start);
    occurrences.set(key, projected);
    return projected;
  }

  return { day, slotsOn, academicDates: [...academics.keys()] };
}

const addHours = (hours, subject, value) => {
  hours[subject] = (hours[subject] || 0) + value;
};
const sumHours = (hours) => Object.values(hours).reduce((sum, value) => sum + value, 0);
const capacity = (date, windows) =>
  windows.reduce((sum, window) => sum + datedMinutes(date, window) / 60, 0);
const elapsed = (date, slot) => datedMinutes(date, slot) / 60;

export function weekWorkload(phase, calendar, date, { blocks = {}, journal = {}, now = new Date(), schedule } = {}) {
  schedule ||= createDatedSchedule(phase, calendar);
  const monday = mondayFor(date);
  const normalGoals = Object.fromEntries(phase.subjects.map(({ id }) =>
    [id, Math.max(0, Number(phase.targetHours[id]) || 0)]));
  const normalGoal = sumHours(normalGoals);
  const planned = {};
  const conflicts = [];
  let normalCapacity = 0, available = 0, optional = 0, mandatory = 0, missed = 0;
  let affected = false;
  let lectureHours = 0, taskHours = 0, mandatoryHours = 0, markedLecture = 0, markedTasks = 0;
  const academicDays = [];
  for (let offset = 0; offset < 7; offset++) {
    const base = shiftDate(monday, offset);
    const day = schedule.day(base);
    affected ||= day.affected || !day.active;
    normalCapacity += capacity(base, day.studyBaseline);
    if (day.optional) optional += capacity(base, day.usable);
    else available += capacity(base, day.usable);
    const projected = new Map(schedule.slotsOn(base).map((slot) => [slot.id, slot]));
    let effortMinutes = 0, reservedEffort = 0;
    for (const slot of projected.values()) {
      if (slot.calendarConflict) {
        if (slot.academic) conflicts.push({ date: dateKey(base), slot });
        continue;
      }
      const minutes = datedMinutes(base, slot);
      const effort = minutes * activityEffort(phase, slot);
      effortMinutes += effort;
      if (!slot.academic) {
        if (slot.protected) mandatoryHours += minutes / 60;
        continue;
      }
      reservedEffort += effort;
      const key = blockKey(phase.id, base, slot.id);
      const done = blocks[key]?.done;
      const snapshot = journal[key];
      const recordedHours = snapshot?.start != null ? elapsed(base, snapshot) : minutes / 60;
      if (slot.mandatory) mandatoryHours += minutes / 60;
      if (isClass(slot.activity)) {
        lectureHours += minutes / 60;
        if (done) markedLecture += recordedHours;
      } else {
        taskHours += minutes / 60;
        if (done) markedTasks += recordedHours;
      }
    }
    academicDays.push({ date: dateKey(base), effortMinutes, reservedEffort });
    for (const slot of phase.slots.filter((slot) => slot.day === offset)) {
      const display = projected.get(slot.id);
      if (display?.calendarConflict) conflicts.push({ date: dateKey(base), slot });
      const key = blockKey(phase.id, base, slot.id);
      if (!display || display.calendarConflict) continue;
      const hours = elapsed(base, display);
      addHours(planned, slot.subjectId, hours);
      if (locked(display)) mandatory += hours;
      if (!blocks[key]?.done && datedTime(base, display.end) <= now) missed += hours;
    }
  }
  // An overnight block can be affected by the following Monday.
  affected ||= schedule.day(shiftDate(monday, 7)).affected &&
    phase.slots.some((slot) => slot.day === 6 && slot.end > DAY);
  const activeWeek = Array.from({ length: 7 }, (_, index) => schedule.day(shiftDate(monday, index)).active);
  const partial = activeWeek.some((active) => !active);
  const fullCapacity = partial
    ? weekWorkload({ ...phase, period: undefined }, undefined, date).normalCapacity
    : normalCapacity;
  const ratio = fullCapacity ? Math.min(1, available / fullCapacity) : activeWeek.every(Boolean) && !affected ? 1 : 0;
  const adjustedGoal = affected ? Math.min(normalGoal, available,
    calendar?.policy === "capped" ? normalGoal : normalGoal * ratio) : normalGoal;
  const goalRatio = normalGoal ? adjustedGoal / normalGoal : 0;
  const adjustedGoals = Object.fromEntries(Object.entries(normalGoals).map(([id, goal]) => [id, goal * goalRatio]));
  const { markedHours: completedHours, bySubject: completed } = progressForWeek(phase, blocks, date, journal);
  const plannedHours = sumHours(planned);
  // Regular weeks keep the existing scheduled-hours denominator.
  const independentHours = plannedHours + taskHours;
  const totalHours = independentHours + lectureHours;
  const academicCompleted = completedHours + markedLecture + markedTasks;
  const expected = isLecture(phase) ? totalHours : affected ? adjustedGoal : plannedHours;
  const progress = isLecture(phase) ? academicCompleted : completedHours;
  return {
    normalGoal, adjustedGoal, adjustedGoals, normalGoals, normalCapacity, available, optional,
    mandatory, planned, plannedHours, completed, completedHours, conflicts, missed, affected,
    lectureHours, independentHours, totalHours, mandatoryHours, academicCompleted, markedLecture, markedTasks, academicDays,
    expected, percent: expected ? Math.min(100, Math.floor(progress / expected * 100 + 1e-8)) : affected ? 100 : 0,
  };
}


/** Prepare an ephemeral Monday-based input for the existing planning engines.
 * Civil windows are already resolved; no dated input is saved as a template. */
export function datedPlanningInput(phase, calendar, asOf, diagnostics) {
  if (phase.datedWorkload || (!calendar && !isLecture(phase))) return phase;
  const monday = mondayFor(parseDate(asOf));
  const schedule = createDatedSchedule(phase, calendar);
  const workload = weekWorkload(phase, calendar, monday, { schedule });
  const limits = isLecture(phase) && limitsWeeklyFill(phase);
  if (!workload.affected && !limits) return phase;
  const dates = Array.from({ length: 7 }, (_, index) => shiftDate(monday, index));
  const slots = dates.flatMap(schedule.slotsOn).filter(slot => !slot.academic);
  const excused = [];
  // Preserve the template's manual rows during a refill. A dated projection
  // may shorten them for display, but cannot authorise changing their template.
  if (isLecture(phase)) {
    for (const original of phase.slots.filter(slot => slot.subjectId && preserveSession(slot))) {
      const index = slots.findIndex(slot => slot.id === original.id);
      if (index < 0 && (!schedule.day(dates[original.day]).active ||
          (original.end <= DAY && schedule.day(dates[original.day]).holidayClosure))) {
        excused.push(original);
        continue;
      }
      if (index < 0) slots.push({ ...original, calendarConflict: true });
      else if (slots[index].start !== original.start || slots[index].end !== original.end)
        slots[index] = { ...original, calendarConflict: true };
    }
  }
  const tasks = dates.flatMap((date, day) => schedule.day(date).sessions
    .filter(slot => !slot.calendarConflict && slot.taskId && !isClass(slot.activity))
    .map(({ start, end, subjectId, activity }) => ({ day, start, end, subjectId, activity })));
  const projects = tasks.filter(task => task.activity === "project");
  // An accepted learning task already uses part of a subject's weekly limits.
  // Weekly Fill can add only half hours. Round remaining upper bounds down.
  const subjects = isLecture(phase) && tasks.length ? phase.subjects.map(subject => {
    const minutes = tasks.filter(task => task.subjectId === subject.id)
      .reduce((sum, task) => sum + task.end - task.start, 0);
    if (!minutes) return subject;
    const minHours = Math.max(0, Math.ceil(((subject.minHours || 0) * 60 - minutes) / 30) / 2);
    const maxHours = subject.maxHours == null ? undefined :
      Math.max(0, Math.floor((subject.maxHours * 60 - minutes) / 30) / 2);
    return { ...subject, minHours, maxHours };
  }) : phase.subjects;
  const limited = limits && learningFillWindows(phase, schedule, dates, diagnostics);
  const windows = dates.flatMap((date, day) => {
    const { optional, usable } = schedule.day(date);
    if (optional) return [];
    const keep = limited ? [
      ...civilPieces(slots.filter(preserveSession), date, 0),
      ...civilPieces(slots.filter(preserveSession), shiftDate(date, -1), DAY),
    ] : [];
    const periods = limited ? merge([...limited[day], ...intersect(keep, usable)]) : usable;
    return periods.flatMap(({ start, end }, i) => {
      const pieces = [];
      for (let cursor = Math.ceil(start); cursor + 30 <= end; cursor += 720)
        pieces.push({ id: `dated-${day}-${i}-${cursor}`, day, start: cursor,
          end: Math.min(Math.floor(end), cursor + 720), kind: "study" });
      return pieces;
    });
  });
  return { ...phase, slots, subjects, availability: { ...phase.availability, windows },
    targetHours: workload.adjustedGoals, totalTarget: workload.adjustedGoal,
    datedWorkload: { ...workload, projects, excused } };
}
