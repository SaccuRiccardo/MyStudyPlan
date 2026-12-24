import { createDatedSchedule, datedMinutes } from "./datedSchedule.js";
import { activityEffort, learningTasks, orderedTasks, taskTimeAllowed } from "./lectures.js";
import { blockKey, dateKey, parseDate, shiftDate } from "./time.js";
import { daysBetween } from "./priorityEngine.js";
import { preserveSession } from "./studyBlocks.js";

export function taskStatus(phase, task, blocks, schedule) {
  const placement = phase.placements?.find(row => row.id === task.id);
  if (!placement) return "Unscheduled";
  const base = parseDate(placement.date);
  if (blocks[blockKey(phase.id, base, "task@" + task.id)]?.done) return "Complete";
  const slot = schedule.slotsOn(base).find(row => row.taskId === task.id);
  return !slot || slot.calendarConflict ? "Conflict" : "Scheduled";
}

function freeWindows(schedule, base) {
  const day = schedule.day(base);
  if (!day.active || day.optional || day.closed) return [];
  let windows = day.usable;
  // Generated study can yield to an explicitly approved task. Manual work stays reserved.
  for (const offset of [-1, 0]) {
    for (const slot of schedule.slotsOn(shiftDate(base, offset))) {
      if (slot.academic || !preserveSession(slot)) continue;
      const start = slot.start + offset * 1440, end = slot.end + offset * 1440;
      windows = windows.flatMap(window => {
        if (window.end <= start || window.start >= end) return [window];
        return [
          ...(window.start < start ? [{ start: window.start, end: start }] : []),
          ...(window.end > end ? [{ start: end, end: window.end }] : []),
        ];
      });
    }
  }
  return windows;
}

// Engineering policy. Honour user dates and prerequisites first, then prefer
// days with less committed effort. Never replace an accepted placement.
export function proposeTasks(phase, calendar, from, until) {
  if (!(daysBetween(from, until) >= 0 && daysBetween(from, until) <= 366))
    throw new Error("Choose a task planning range of up to one year.");
  const tasks = learningTasks(phase);
  const known = new Map(tasks.map(task => [task.id, task]));
  const placements = [...(phase.placements || [])];
  const issues = [], additions = [];
  const active = new Set(known.keys());
  // A cancelled meeting suspends its dependent chain without erasing any records.
  for (const task of orderedTasks(phase.learningTasks || []))
    if (task.dependencies.some(id => !active.has(id))) active.delete(task.id);
  for (const task of tasks.filter(item => !active.has(item.id))) issues.push(task.title + " · prerequisite unavailable");
  for (const task of orderedTasks(tasks.filter(item => active.has(item.id)))) {
    if (placements.some(row => row.id === task.id)) continue;
    const prerequisites = task.dependencies.map(id => placements.find(row => row.id === id));
    if (prerequisites.some(row => !row)) {
      issues.push(task.title + " · schedule prerequisites first");
      continue;
    }
    const schedule = createDatedSchedule({ ...phase, placements }, calendar);
    if (prerequisites.some(row => !schedule.slotsOn(parseDate(row.date))
        .some(slot => slot.taskId === row.id && !slot.calendarConflict))) {
      issues.push(task.title + " · resolve the prerequisite conflict first");
      continue;
    }
    const candidates = [];
    const first = task.earliest > from ? task.earliest : from;
    const last = task.due && task.due < until ? task.due : until;
    for (let index = 0; index <= daysBetween(first, last); index++) {
      const base = shiftDate(parseDate(first), index);
      const date = dateKey(base);
      if (prerequisites.some(row => row.date > date)) continue;
      const after = prerequisites.filter(row => row.date === date)
        .map(row => row.start + known.get(row.id).minutes);
      if (task.unit?.date === date && ["recording", "consolidation", "retrieval"].includes(task.activity))
        after.push(task.unit.end);
      for (const window of freeWindows(schedule, base)) {
        const start = Math.max(window.start, ...after);
        const end = start + task.minutes;
        if (end > window.end || !taskTimeAllowed(task, date, start, end) ||
            datedMinutes(base, { start, end }) !== task.minutes) continue;
        const load = schedule.slotsOn(base).filter(slot => !slot.calendarConflict)
          .reduce((sum, slot) => sum + datedMinutes(base, slot) * activityEffort(phase, slot), 0);
        candidates.push({ date, start, load, distance: Math.abs(daysBetween(task.preferred, date)) });
        break;
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.load - b.load || a.date.localeCompare(b.date));
    if (!candidates.length) {
      issues.push(task.title + " · no window fits the dates and duration");
      continue;
    }
    const { date, start } = candidates[0];
    placements.push({ id: task.id, date, start });
    additions.push({ task, date, start });
  }
  return { placements, additions, issues };
}

export function changedStudy(phase, calendar) {
  const before = createDatedSchedule({ ...phase, academicType: "independent" }, calendar);
  const after = createDatedSchedule(phase, calendar);
  const changes = [];
  const bases = new Set();
  for (const key of after.academicDates) {
    bases.add(key);
    bases.add(dateKey(shiftDate(parseDate(key), -1)));
  }
  for (const key of [...bases].sort()) {
    const base = parseDate(key);
    const next = after.slotsOn(base);
    for (const slot of before.slotsOn(base)) {
      const proposed = next.find(row => row.id === slot.id);
      if (!proposed || proposed.start !== slot.start || proposed.end !== slot.end ||
          proposed.calendarConflict !== slot.calendarConflict)
        changes.push({ date: key, slot, proposed });
    }
  }
  return changes;
}
