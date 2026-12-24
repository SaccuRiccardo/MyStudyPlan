import { createDatedSchedule, datedMinutes } from "./datedSchedule.js";
import { activityEffort, isClass, isLecture, lectureError, taskTimeAllowed } from "./lectures.js";
import { blockKey, dateKey, formatSlotTime, parseDate, shiftDate } from "./time.js";
import { daysBetween } from "./priorityEngine.js";
import { learningSettings } from "./learningPolicy.js";
import { learningCandidates, PRIORITIES, plusDays } from "./learningIdeas.js";
import { capacityDays, reserveTask, stopReason } from "./learningCapacity.js";

export function taskStatus(phase, task, blocks, schedule) {
  const placement = phase.placements?.find(row => row.id === task.id);
  if (!placement) return "Unscheduled";
  const base = parseDate(placement.date);
  if (blocks[blockKey(phase.id, base, "task@" + task.id)]?.done) return "Complete";
  const slot = schedule.slotsOn(base).find(row => row.taskId === task.id);
  return !slot || slot.calendarConflict ? "Conflict" : "Scheduled";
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

const compare = (a, b) => {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
};

// Use the same deterministic, bounded comparison of complete alternatives as
// weekly Fill. Tasks are dated, variable-length and precedence-constrained, so
// rounding them to the weekly allocator's half-hour cells would lose short checks.
function rankedQueue(candidates, policy, variant) {
  const byId = new Map(candidates.map(row => [row.task.id, row]));
  const visits = new Map();
  const key = row => [row.priority, row.priority <= 1 ? row.assessment || "9999" : "",
    row.need, row.last || "9999", row.assessment || "9999", row.task.preferred, row.task.id];
  const sorted = candidates.map(row => ({ ...row, key: key(row) }))
    .sort((a, b) => compare(a.key, b.key));
  for (const row of sorted) {
    const id = row.priority + "/" + row.task.subjectId;
    row.round = visits.get(id) || 0;
    visits.set(id, row.round + 1);
  }
  if (policy.order === "coverage") sorted.sort((a, b) => a.priority - b.priority ||
    (a.priority > 1 ? a.round - b.round : 0));
  if (variant === "tight") {
    // An alternative construction gives inflexible tasks first claim.
    sorted.sort((a, b) => (a.task.due || "9999").localeCompare(b.task.due || "9999") ||
      a.priority - b.priority || b.task.minutes - a.task.minutes);
  }
  const queue = [], seen = new Set();
  function visit(row, parent) {
    if (seen.has(row.task.id)) return;
    seen.add(row.task.id);
    for (const id of row.task.dependencies) if (byId.has(id)) visit(byId.get(id), row.task);
    queue.push({ ...row, parent });
  }
  sorted.forEach(row => visit(row));
  return queue;
}

function feasibleStarts(day, task, after) {
  let first;
  for (const window of day.windows) {
    let start = Math.ceil(Math.max(window.start, after));
    // A DST transition can invalidate the first wall-clock fit. Try the
    // remainder of that window rather than silently shortening the activity.
    while (start + task.minutes <= window.end &&
        datedMinutes(day.base, { start, end: start + task.minutes }) !== task.minutes) start++;
    const end = start + task.minutes;
    if (end > window.end || !taskTimeAllowed(task, day.date, start, end)) continue;
    if (!["preparation", "labPrep"].includes(task.activity)) return start;
    // Keep an orientation close to its class where possible.
    const late = Math.floor(window.end - task.minutes);
    first = taskTimeAllowed(task, day.date, late, window.end) &&
      datedMinutes(day.base, { start: late, end: window.end }) === task.minutes ? late : start;
  }
  return first;
}

function alternatives(row, days, placed, context, variant) {
  const { task } = row;
  const { phase, policy, subjects, weekly, declined } = context;
  const subject = subjects.get(task.subjectId);
  const effort = activityEffort(phase, task);
  const options = [];
  if (declined.has(task.id)) return { options, problem: "declined for this review" };
  if ((subject.studyStatus || "active") !== "active")
    return { options, problem: "subject is inactive" };
  const prerequisites = task.dependencies.map(id => placed.get(id));
  if (prerequisites.some(p => !p)) return { options, problem: "prerequisite unavailable, incomplete or in conflict" };
  if (task.unit && task.unit.mode === "live" && context.conflicts.has(task.unit.occurrenceId))
    return { options, problem: "resolve the class conflict first" };
  let limit = false;
  const notBefore = context.defer.get(task.id);
  for (const day of days) {
    const { date } = day;
    if (notBefore && date < notBefore) continue;
    if (!day.windows.length || date < task.earliest || (task.due && date > task.due) ||
        (subject.examDate && !subject.continueAfterExam && date >= subject.examDate) ||
        prerequisites.some(p => daysBetween(p.date, date) < (task.spacingDays || 0))) continue;
    const week = weekly.get(day.week);
    // Other dates keep their Fill until a replacement is actually chosen.
    const committed = (week.get(subject.id) || 0) - (day.added ? 0 : day.releasable.get(subject.id) || 0);
    if (day.total + task.minutes > policy.totalMinutes ||
        day.effort + effort * task.minutes > policy.effortLimit ||
        (!isClass(task.activity) && (day.study + task.minutes > day.studyLimit ||
          committed + task.minutes > (subject.maxHours ?? Infinity) * 60))) {
      limit = true;
      continue;
    }
    const ends = prerequisites.filter(p => p.date === date).map(p => p.end);
    if (task.unit?.date === date && ["recording", "consolidation", "retrieval"].includes(task.activity))
      ends.push(task.unit.end);
    const start = feasibleStarts(day, task, Math.max(0, ...ends));
    if (start === undefined) continue;
    const distance = Math.abs(daysBetween(task.preferred, date));
    const load = day.effort;
    const sameSubject = day.studyBySubject.get(subject.id) || 0;
    const balance = [sameSubject > 0 ? 1 : 0, load];
    const rank = variant === "early" ? [date] : policy.timing === "balanced" && row.priority > 1
      ? [...balance, distance, date] : [distance, ...balance, date];
    options.push({ day, start, date, effort, rank, load, distance });
  }
  options.sort((a, b) => compare(a.rank, b.rank));
  return { options, problem: limit ? "workload or weekly limit, dates and available windows leave no fit"
    : "no eligible window fits the duration, dates, prerequisites and breaks" };
}

function weekTotals(days, schedule) {
  const totals = new Map();
  for (const { week } of days) {
    if (totals.has(week)) continue;
    const map = new Map();
    for (let i = 0; i < 7; i++) {
      const base = shiftDate(parseDate(week), i);
      for (const slot of schedule.slotsOn(base)) {
        if (slot.calendarConflict || isClass(slot.activity)) continue;
        map.set(slot.subjectId, (map.get(slot.subjectId) || 0) + datedMinutes(base, slot));
      }
    }
    totals.set(week, map);
  }
  return totals;
}

function construct(input, candidates, variant) {
  const { policy, schedule } = input;
  const days = structuredClone(input.days);
  const weekly = weekTotals(days, schedule);
  const context = { ...input, weekly };
  const placed = new Map(input.placed);
  const additions = [], deferred = [];
  const misses = PRIORITIES.map(() => 0);
  let requiredMinutes = input.overflow, distance = 0;
  const queue = rankedQueue(candidates, policy, variant);
  const comparison = new Map();
  for (const row of queue) {
    const { task, idea, priority, parent } = row;
    const { options, problem } = alternatives(row, days, placed, context, variant);
    if (!input.declined.has(task.id) && !comparison.has(task.subjectId)) {
      comparison.set(task.subjectId, { subject: input.subjects.get(task.subjectId).name, activity: task.activity,
        title: task.title, priority: PRIORITIES[priority], last: row.last, assessment: row.assessment,
        reason: options.length ? options[0].date : problem, parent: parent?.title });
    }
    if (!options.length) {
      if (!input.declined.has(task.id) || task.mandatory) deferred.push({ task, problem });
      misses[priority]++;
      if (task.mandatory) requiredMinutes += task.minutes;
      continue;
    }
    const { day, start, date, effort, load, distance: delta } = options[0];
    const later = options.filter(o => o.date > date).sort((a, b) => a.date.localeCompare(b.date))[0];
    const end = start + task.minutes;
    const why = [
      PRIORITIES[priority], parent && "prerequisite for " + parent.title,
      row.reason, "preferred " + task.preferred,
      input.defer.has(task.id) && "deferred by you until at least " + input.defer.get(task.id),
      variant === "early" ? "earliest fit" : variant === "tight" ? "earlier deadlines considered first" :
        policy.timing === "balanced" && priority > 1 ? "favours separate practice days and lighter load" : "favours preferred dates",
      "fits at " + formatSlotTime(start) + " with " + load + " effort-minutes already planned",
      "adds " + task.minutes + " × " + effort,
    ].filter(Boolean).join(" · ");
    const proposal = { task, idea, priority, date, start, end, effort, why, reason: row.reason, distance: delta,
      later: later?.date, releases: day.releases };
    additions.push(proposal);
    distance += delta;
    placed.set(task.id, proposal);
    const week = weekly.get(day.week);
    if (!day.added) {
      for (const [id, minutes] of day.releasable) week.set(id, (week.get(id) || 0) - minutes);
    }
    reserveTask(days, day, proposal, policy.recovery);
    if (!isClass(task.activity)) {
      week.set(task.subjectId, (week.get(task.subjectId) || 0) + task.minutes);
    }
  }
  const subjects = new Set(additions.map(a => a.task.subjectId)).size;
  const spread = new Set(additions.map(a => a.date + "/" + a.task.subjectId)).size;
  const peak = Math.max(0, ...days.map(d => d.effort));
  const balance = [-spread, peak];
  const quality = [misses[0], requiredMinutes, misses[1], ...(policy.order === "coverage" ? [-subjects] : []),
    ...misses.slice(2), -subjects, ...(policy.timing === "balanced" ? [...balance, distance] : [distance, ...balance])];
  return { additions, days, deferred, quality, comparison: [...comparison.values()], metrics: { requiredMinutes, subjects, spread, peak, distance } };
}

function approvedTask({ task, reason }) {
  const { unit, dependencies, ...data } = task;
  // Recording prerequisites are derived from current attendance in learningTasks.
  return { ...data, dependencies: dependencies.filter(id => !id.startsWith("watch@")), reason };
}

function proposedPhase(phase, additions, policy) {
  return {
    ...phase, learningPolicy: policy,
    learningTasks: [...(phase.learningTasks || []), ...additions.filter(row => row.idea).map(approvedTask)],
    placements: [...(phase.placements || []), ...additions.map(({ task, date, start, why, releases }) =>
      ({ id: task.id, date, start, reason: why, ...(releases.length && { releases }) }))],
  };
}

/** A read-only, deterministic proposal. The caller supplies the civil clock.
 * No generated idea or decline writes to blocks, diary, targets or availability. */
export function planLearning(phase, calendar, {
  from, until, asOf = from, minute = 0, blocks = {}, journal = {}, includeIdeas = true,
  useFill = false, declined = [], defer = new Map(), lightMinutes,
}) {
  if (!isLecture(phase)) throw new Error("Choose a Lecture Period to plan learning activities.");
  const issue = lectureError(phase);
  if (issue) throw new Error(issue);
  if (!(daysBetween(from, until) >= 0 && daysBetween(from, until) <= 366 &&
      daysBetween(asOf, from) >= 0 && Number.isInteger(minute) && minute >= 0 && minute <= 1440))
    throw new Error("Start today or later and choose a planning range of up to one year.");
  if (lightMinutes != null && (!Number.isInteger(lightMinutes) || lightMinutes < 0 || lightMinutes > 1440))
    throw new Error("Choose a lighter day in whole minutes from 0 to 1440.");
  const policy = learningSettings(phase);
  const schedule = createDatedSchedule(phase, calendar);
  const issues = [], placed = new Map(), conflicts = new Set();
  const subjects = new Map(phase.subjects.map(s => [s.id, s]));
  for (const date of schedule.academicDates) {
    const base = parseDate(date);
    for (const slot of schedule.day(base).sessions) {
      if (slot.calendarConflict && !slot.taskId) conflicts.add(slot.occurrenceId);
      if (!slot.taskId || slot.calendarConflict) continue;
      const done = blocks[blockKey(phase.id, base, slot.id)]?.done;
      if (done || date > asOf || (date === asOf && slot.end > minute))
        placed.set(slot.taskId, { date, end: slot.end });
    }
  }
  const context = { phase, calendar, from, until, asOf, minute, blocks, journal, useFill, lightMinutes, policy,
    placed, conflicts, issues, schedule, subjects, includeIdeas, defer, overflow: 0, declined: new Set(declined) };
  context.days = capacityDays(phase, schedule, context);
  const candidates = learningCandidates(phase, context);
  const choices = ["preferred", "tight", "early"].map(variant => construct(context, candidates, variant));
  // Check whole proposals against the actual projection before accepting any
  // quality result. A protected or logged session must keep both endpoints.
  for (const best of choices.sort((a, b) => compare(a.quality, b.quality))) {
    const draft = proposedPhase(phase, best.additions, policy);
    const invalid = lectureError(draft);
    if (invalid) throw new Error(invalid);
    const projected = createDatedSchedule(draft, calendar);
    const changed = new Set();
    let valid = true;
    for (const { date, task, start } of best.additions) {
      const slots = projected.slotsOn(parseDate(date));
      if (!slots.some(s => s.taskId === task.id && s.start === start && !s.calendarConflict) ||
          slots.some(s => s.calendarConflict)) valid = false;
      changed.add(date);
      changed.add(plusDays(date, -1));
    }
    for (const date of changed) {
      const base = parseDate(date);
      const next = projected.slotsOn(base);
      const releases = best.days[daysBetween(from, date)]?.releases || [];
      for (const old of schedule.slotsOn(base)) {
        if (releases.includes(old.id)) continue;
        if (!next.some(slot => slot.id === old.id && slot.start === old.start && slot.end === old.end &&
          slot.calendarConflict === old.calendarConflict)) valid = false;
      }
    }
    if (!valid) continue;
    if (useFill) {
      // Only dates receiving a new placement actually release Fill rows.
      const actual = capacityDays(draft, projected, { ...context, useFill: false, issues: [] });
      for (const day of best.days) if (!day.added) best.days[day.index] = actual[day.index];
    }
    for (const day of best.days) day.stop = stopReason(day, policy);
    return { ...best, issues, draft, policy };
  }
  throw new Error("The projected calendar would move an existing activity. Review commitments or try a shorter range.");
}

// Compatibility for callers planning only their own tasks. Legacy requests
// allowed touching sessions and didn't store recommendation explanations.
export function proposeTasks(phase, calendar, from, until) {
  const request = phase.learningPolicy ? phase : { ...phase, learningPolicy: {
    recovery: 0, studyMinutes: 1440, totalMinutes: 1440, effortLimit: 14400,
  } };
  const result = planLearning(request, calendar, { from, until, includeIdeas: false });
  const placements = [...(phase.placements || []), ...result.additions.map(({ task, date, start }) =>
    ({ id: task.id, date, start }))];
  const issues = result.deferred.map(({ task, problem }) => task.title + " · " + problem);
  return { placements, additions: result.additions, issues };
}
