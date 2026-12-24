import { calendarDates } from "./academicCalendar.js";
import { learningSettings } from "./learningPolicy.js";
import { activityEffort, isClass } from "./lectures.js";
import { preserveSession } from "./studyBlocks.js";
import { blockKey, dateKey, datedMinutes, datedTime, mondayFor, parseDate, shiftDate } from "./time.js";
import { daysBetween } from "./priorityEngine.js";

const DAY = 1440;
const clockMinute = (base, time) => daysBetween(dateKey(base), dateKey(time)) * DAY +
  time.getHours() * 60 + time.getMinutes();
const move = (base, minute, by) => clockMinute(base, new Date(+datedTime(base, minute) + by * 60000));

function remove(windows, from, until) {
  return windows.flatMap(({ start, end }) => {
    if (start >= until || end <= from) return [{ start, end }];
    return [
      ...(start < from ? [{ start, end: from }] : []),
      ...(end > until ? [{ start: until, end }] : []),
    ];
  });
}

function reserve(days, index, base, start, end, gap, keepAdjacentOnly = false) {
  const first = Math.min(start, move(base, start, -gap));
  let last = move(base, end, gap);
  // During a repeated hour, converting the end of recovery back to wall
  // time can select the earlier occurrence. Reserve through the clock fold.
  const recoveryEnd = +datedTime(base, end) + gap * 60000;
  while (datedTime(base, last) < recoveryEnd) last++;
  for (const offset of [-1, 0, 1, 2]) {
    const day = days[index + offset];
    if ((keepAdjacentOnly && !offset) || !day || first >= (offset + 1) * DAY || last <= offset * DAY) continue;
    day.windows = remove(day.windows, first - offset * DAY, last - offset * DAY);
  }
}

function add(map, id, n) {
  map.set(id, (map.get(id) || 0) + n);
}

export function recordLoad(day, task, minutes, effort) {
  const lecture = isClass(task.activity);
  day.total += minutes;
  day.effort += minutes * effort;
  if (lecture) day.lecture += minutes;
  else {
    day.study += minutes;
    add(day.studyBySubject, task.subjectId, minutes);
  }
}

export function reserveTask(days, day, row, gap) {
  reserve(days, day.index, day.base, row.start, row.start + row.task.minutes, gap);
  recordLoad(day, row.task, row.task.minutes, row.effort);
  day.added++;
}

// All arithmetic is per civil date. A study template can cross midnight.
// Count each completed session once, substituting its optional diary estimates.
export function capacityDays(phase, schedule, context) {
  const { from, until, asOf, minute, policy, blocks, journal, useFill, lightMinutes, issues } = context;
  const dates = calendarDates(from, until);
  const days = dates.map((date, index) => {
    const base = parseDate(date), day = schedule.day(base);
    const unavailable = !day.active ? "Outside this phase" : day.closed ? "Protected rest or unavailable" :
      day.optional ? "Optional study only" : "";
    const windows = unavailable ? [] : day.usable.map(w => ({
      start: Math.max(w.start, date === asOf ? minute : 0), end: w.end,
    })).filter(w => w.end > w.start);
    return { base, date, week: dateKey(mondayFor(base)), index, windows, unavailable,
      total: 0, lecture: 0, effort: 0, study: 0, added: 0,
      studyLimit: index === 0 && lightMinutes != null ? Math.min(lightMinutes, policy.studyMinutes) : policy.studyMinutes,
      releases: [], releasable: new Map(), credit: new Map(), studyBySubject: new Map() };
  });
  const counted = new Set();
  const first = parseDate(from);
  const startOfPlan = datedTime(first, from === asOf ? minute : 0);
  // Include adjacent activities so recovery and overnight tails cross day boundaries.
  for (let index = -2; index <= days.length; index++) {
    const base = shiftDate(first, index);
    for (const slot of schedule.slotsOn(base)) {
      const key = blockKey(phase.id, base, slot.id);
      if (slot.calendarConflict) {
        if (days[index]) {
          days[index].unavailable = "Resolve calendar conflicts";
          days[index].windows = [];
          issues.push(dateKey(base) + " · resolve the conflict for " + (slot.title || slot.id) + " first.");
        }
        continue;
      }
      const future = datedTime(base, slot.start) >= startOfPlan;
      if (context.refill && !slot.academic && !preserveSession(slot)) continue;
      if (useFill && days[index] && !slot.academic && !preserveSession(slot) &&
          slot.end <= DAY && future && !blocks[key] && !journal[key]) {
        days[index].releases.push(slot.id);
        add(days[index].releasable, slot.subjectId, datedMinutes(base, slot));
        // A neighbouring day may receive a task while this date keeps its Fill.
        reserve(days, index, base, slot.start, slot.end, policy.recovery, true);
        continue;
      }
      counted.add(key);
      reserve(days, index, base, slot.occupiedStart ?? slot.start, slot.occupiedEnd ?? slot.end, policy.recovery);
      const entry = journal[key];
      const feedback = entry?.done && entry.feedback;
      const duration = datedMinutes(base, slot);
      for (const offset of [0, 1]) {
        const day = days[index + offset];
        if (!day) continue;
        const part = { start: Math.max(slot.start, offset * DAY), end: Math.min(slot.end, (offset + 1) * DAY) };
        if (part.end <= part.start) continue;
        const nominal = datedMinutes(base, part);
        const length = feedback?.actualMinutes && duration ? feedback.actualMinutes * nominal / duration : nominal;
        recordLoad(day, slot, length, feedback?.effort || activityEffort(phase, slot));
        const subject = phase.subjects.find(s => s.id === slot.subjectId);
        if (future && !offset && (!slot.academic || slot.activity === "project") && !entry?.done &&
            (!subject?.examDate || subject.continueAfterExam || datedTime(base, slot.end) <= parseDate(subject.examDate)))
          add(day.credit, slot.subjectId, duration);
      }
    }
  }
  for (const entry of Object.values(journal)) {
    if (entry.phaseId !== phase.id || !entry.done || counted.has(entry.id) || !entry.feedback?.actualMinutes) continue;
    const day = days[daysBetween(from, entry.date)];
    if (day && entry.date <= asOf)
      recordLoad(day, entry, entry.feedback.actualMinutes, entry.feedback.effort || activityEffort(phase, entry));
  }
  return days;
}

export function stopReason(day, policy) {
  if (day.unavailable) return day.unavailable + ". No extra study planned.";
  if (day.total >= policy.totalMinutes) return "Stop here. The academic time limit is reached.";
  if (day.effort >= policy.effortLimit) return "Stop here. The estimated effort limit is reached.";
  if (day.study >= day.studyLimit) return "Stop here. The independent study limit is reached.";
  if (!day.windows.length) return "Stop after planned work. No window remains with your breaks.";
  return "Stop after planned work or earlier if tired. Unused time is free.";
}

// Weekly Fill operates before subjects are assigned. Use the highest possible
// study effort for a conservative envelope, preserving manual reservations.
// Cell boundaries use the existing half-hour grid. This affects the preview
// week only, never the saved weekly availability or an independent phase.
export function learningFillWindows(phase, schedule, dates, diagnostics) {
  const policy = learningSettings(phase);
  const from = dateKey(dates[0]);
  const days = capacityDays(phase, schedule, { from, until: dateKey(dates.at(-1)), asOf: from,
    minute: 0, policy, blocks: {}, journal: {}, issues: [], refill: true });
  const effort = Math.max(1, ...phase.subjects.map(s => activityEffort(phase, { subjectId: s.id })));
  const chunk = policy.recovery ? 30 : 720;
  return days.map(day => {
    const result = [];
    let left = Math.min(policy.studyMinutes - day.study, policy.totalMinutes - day.total,
      (policy.effortLimit - day.effort) / effort);
    const budget = Math.max(0, Math.floor(left));
    let next = 0;
    for (const window of day.windows) {
      let start = Math.max(next, Math.ceil(window.start));
      while (left >= 30 && start + 30 <= window.end) {
        const length = Math.floor(Math.min(chunk, left, window.end - start) / 30) * 30;
        const end = start + length;
        if (datedMinutes(day.base, { start, end }) === length) {
          result.push({ start, end });
          left -= length;
          next = move(day.base, end, policy.recovery);
          if (next > DAY && days[day.index + 1])
            days[day.index + 1].windows = remove(days[day.index + 1].windows, 0, next - DAY);
          start = Math.max(next, end);
        } else start += 30;
      }
    }
    if (diagnostics) {
      const remaining = day.windows.reduce((sum, w) => sum + w.end - w.start, 0);
      const usable = result.reduce((sum, w) => sum + w.end - w.start, 0);
      const limits = [];
      if (remaining > budget) {
        if (policy.studyMinutes - day.study <= budget) limits.push("daily study limit");
        if (policy.totalMinutes - day.total <= budget) limits.push("total academic limit");
        if (Math.floor((policy.effortLimit - day.effort) / effort) <= budget) limits.push("effort limit");
      }
      diagnostics.push({ date: day.date, remaining, usable, budget, limits,
        recovery: policy.recovery, unavailable: day.unavailable });
    }
    return result;
  });
}
