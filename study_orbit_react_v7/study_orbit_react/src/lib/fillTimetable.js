import { explainViolations } from "./timetableDiagnostics.js";
import { datedPlanningInput } from "./datedSchedule.js";
import { cutoffMinutes, planningWindows } from "./allocationEngine.js";
import { HALF_HOUR_MINUTES, shareHalfHours } from "./halfHours.js";
import { compareScheduleEvaluations, createScheduleEvaluator } from "./scheduleEvaluator.js";
import {
  composeStudyBlocks, preserveSession, MAX_STUDY_BLOCK_MINUTES,
  PREFERRED_STUDY_BLOCK_MINUTES, SHORT_STUDY_BLOCK_MINUTES,
} from "./studyBlocks.js";
import { dateKey, mondayFor } from "./time.js";

const chronological = (a, b) => a.day - b.day || a.start - b.start;
const finish = s => s.day * 1440 + s.end;
const units = minutes => Math.ceil(minutes / HALF_HOUR_MINUTES);
const longest = units(MAX_STUDY_BLOCK_MINUTES);
const preferred = units(PREFERRED_STUDY_BLOCK_MINUTES);
const tiny = n => Number(n > 0 && n < units(SHORT_STUDY_BLOCK_MINUTES));

/** Group touching sessions for manual timetable diagnostics. */
export function subjectRuns(slots, day, subjectId) {
  const runs = [];
  for (const slot of slots.filter(s => s.day === day && s.subjectId === subjectId).sort(chronological)) {
    const previous = runs.at(-1);
    if (previous && slot.start <= previous.end) previous.end = Math.max(previous.end, slot.end);
    else runs.push({ start: slot.start, end: slot.end });
  }
  return runs;
}

// One decision per available half hour. Left alignment maximises capacity
// before every cutoff. Reservations need no additional recovery buffer.
function freeCells(phase, asOf, commitments, recurring) {
  const windows = planningWindows(phase, asOf, { commitments, recurring });
  // Rejoin adjacent editing rows before rounding a clipped window down.
  const intervals = [];
  for (const w of windows) {
    const last = intervals.at(-1);
    if (last?.day === w.day && last.end === w.start) last.end = w.end;
    else intervals.push(w);
  }
  const cells = [];
  for (const { day, start, end } of intervals)
    for (let t = start; t + HALF_HOUR_MINUTES <= end; t += HALF_HOUR_MINUTES)
      cells.push({ day, start: t, end: t + HALF_HOUR_MINUTES });
  return cells;
}

/**
 * Reserve the latest remaining cells before each cutoff. Earlier cells stay
 * available to other constrained work. A subject's deadline deficits already
 * discount preserved sessions, including manual work. Only the increase in
 * cumulative demand needs another reservation.
 */
function reserve(phase, asOf, base, cells) {
  const available = cells.map(finish);
  const rows = base.subjects.map((s, i) => {
    const subject = phase.subjects[i];
    const max = subject.maxHours == null ? Infinity : subject.maxHours * 60;
    return {
      id: subject.id, cutoff: cutoffMinutes(subject, asOf), placed: 0, missed: 0,
      limit: Math.max(0, Math.floor((max - s.scheduledMinutes) / HALF_HOUR_MINUTES)),
      minimum: units(s.belowMinimum), target: units(s.unallocatedMinutes),
      deadlines: s.deadlines,
    };
  });
  const groups = [];
  function take(row, goal, cutoff = row.cutoff) {
    const count = Math.min(row.limit, goal) - row.placed;
    const end = available.findLastIndex(time => time <= cutoff) + 1;
    const size = Math.min(count, end);
    if (size <= 0) return;
    available.splice(end - size, size);
    groups.push({ id: row.id, cutoff, size });
    row.placed += size;
  }

  const due = rows.flatMap(row => row.deadlines.map(d => ({
    row, cutoff: Math.min(row.cutoff, d.cutoff), goal: units(d.missingMinutes),
  })));
  const earliest = (a, b) => a.cutoff - b.cutoff;
  for (const { row, goal, cutoff } of due.sort(earliest)) {
    // Late work cannot erase an earlier prefix deficit. Reserve only the
    // additional work which can still improve on-time credit.
    take(row, goal - row.missed, cutoff);
    row.missed = Math.max(row.missed, goal - row.placed);
  }
  rows.sort(earliest);
  for (const row of rows) take(row, row.minimum);

  // Retain proportional sharing when space is scarce. Redistribute shares
  // that cannot be used (e.g. because an exam has already taken place).
  const needs = rows.map(r => [r.id, Math.max(0, Math.min(r.limit, r.target) - r.placed)]);
  if (needs.reduce((n, [, value]) => n + value, 0) > available.length) {
    const shares = shareHalfHours(Object.fromEntries(needs), available.length);
    for (const row of rows) take(row, row.placed + shares[row.id]);
  }
  for (const row of rows) take(row, row.target);
  return groups.sort(earliest);
}

// Every selected group fits by its cutoff in earliest-deadline order.
// Within a tie, try different subject orders. Prefer filling a window
// without stranding a one- or two-cell fragment on either side.
function* seeds(groups, cells) {
  if (!groups.length) return;
  const room = [];
  for (let i = cells.length - 1; i >= 0; i--) {
    const next = cells[i + 1];
    room[i] = next?.day === cells[i].day && next.start === cells[i].end ? room[i + 1] + 1 : 1;
  }
  for (const visit of [Infinity, longest, preferred]) {
    for (let turn = 0; turn < Math.min(8, groups.length); turn++) {
      const remaining = groups.slice(turn).concat(groups.slice(0, turn))
        .map(g => ({ ...g })).sort((a, b) => a.cutoff - b.cutoff);
      const plan = Array(cells.length).fill(null);
      let i = 0;
      while (remaining.length) {
        const space = room[i];
        let best, cost = Infinity;
        for (const g of remaining) {
          if (g.cutoff !== remaining[0].cutoff) break;
          const size = Math.min(space, g.size, visit);
          const penalty = tiny(size) + tiny(space - size) + tiny(g.size - size) +
            Number(size < space) / 2;
          if (penalty < cost) {
            cost = penalty;
            best = g;
          }
        }
        const size = Math.min(space, best.size, visit);
        plan.fill(best.id, i, i + size);
        i += size;
        best.size -= size;
        remaining.splice(remaining.indexOf(best), 1);
        if (best.size) {
          const later = remaining.findIndex(g => g.cutoff > best.cutoff);
          remaining.splice(later < 0 ? remaining.length : later, 0, best);
        }
      }
      yield plan;
    }
  }
}

function decoder(cells, base, options) {
  const courses = new Map(base.subjects.map(s => [s.subjectId, s]));
  const cache = new Map();
  function partitions(course, minutes) {
    const key = course.effort + "/" + minutes;
    if (!cache.has(key))
      cache.set(key, composeStudyBlocks(minutes, {
        effort: course.effort, effortSensitivity: options.effortSensitivity,
      }));
    return cache.get(key);
  }

  // Never join the last on-time unit to a late one. The evaluator counts
  // only sessions that finish by the civil deadline.
  return function decode(plan, selections = {}) {
    const slots = [], runs = [];
    for (let i = 0; i < cells.length;) {
      const subjectId = plan[i];
      const course = courses.get(subjectId);
      const { day, start } = cells[i];
      let j = i + 1;
      while (j < cells.length && plan[j] === subjectId && cells[j].day === day &&
          cells[j - 1].end === cells[j].start &&
          !course?.deadlines.some(d => finish(cells[j - 1]) <= d.cutoff && finish(cells[j]) > d.cutoff))
        j++;
      const choices = course ? partitions(course, (j - i) * HALF_HOUR_MINUTES) : [];
      runs.push({ i, size: j - i, choices: choices.length });
      if (course) {
        let cursor = start;
        for (const { studyMinutes } of choices[selections[i] ?? 0]) {
          slots.push({ day, start: cursor, end: cursor + studyMinutes, subjectId, fixed: false, generated: true });
          cursor += studyMinutes;
        }
      }
      i = j;
    }
    return { slots, runs };
  };
}

// Exchange equally sized ends of two runs. Swapping with empty time is a
// relocation. Decoding the new runs also splits and merges touching blocks.
function* moves(plan, runs) {
  for (let distance = 1; distance < runs.length; distance++) {
    for (let k = 0; k + distance < runs.length; k++) {
      const a = runs[k], b = runs[k + distance];
      if (plan[a.i] === plan[b.i]) continue;
      const full = Math.min(a.size, b.size);
      for (const length of new Set([full, Math.min(full, longest), Math.min(full, preferred), 1])) {
        for (const left of new Set([a.i, a.i + a.size - length])) {
          for (const right of new Set([b.i, b.i + b.size - length])) {
            const next = plan.slice();
            next.fill(plan[b.i], left, left + length);
            next.fill(plan[a.i], right, right + length);
            yield next;
          }
        }
      }
    }
  }
}

function identify(slots, oldSlots) {
  const ids = new Set(oldSlots.filter(preserveSession).map(s => s.id));
  return slots.map(slot => {
    const { day, start, end, subjectId } = slot;
    const previous = oldSlots.find(s => !preserveSession(s) && s.day === day &&
      s.start === start && s.end === end && s.subjectId === subjectId);
    let id = previous?.id || `plan-${day}-${start}-${end}-${subjectId}`;
    while (ids.has(id)) id += "-copy";
    ids.add(id);
    return { ...slot, id };
  });
}

/** A capacity upper bound is sufficient to prove some, but not all, failures. */
function infeasibilityReason(phase, asOf, base, cells) {
  const needed = s => units(Math.max(s.unallocatedMinutes, s.belowMinimum, s.deadlineShortfallMinutes));
  for (const [i, subject] of phase.subjects.entries()) {
    const row = base.subjects[i];
    const total = row.scheduledMinutes + needed(row) * HALF_HOUR_MINUTES;
    if (subject.maxHours != null && total > subject.maxHours * 60)
      return `${subject.name} needs ${total} min including ${row.scheduledMinutes} min of preserved work. The weekly maximum is ${subject.maxHours * 60} min. Raise the maximum or reduce the goal, minimum or required work. Review preserved sessions if they already exceed the limit.`;
    const cutoff = cutoffMinutes(subject, asOf);
    const eligible = cells.filter(c => finish(c) <= cutoff).length;
    if (Number.isFinite(cutoff) && needed(row) > eligible && eligible < cells.length)
      return `${subject.name} needs ${needed(row) * 30} more min but only ${eligible * 30} min are eligible. Check study status${subject.examDate ? " and the exam on " + subject.examDate : ""} in Priorities or add earlier study time.`;
  }
  for (const cutoff of new Set(base.subjects.flatMap(s => s.deadlines.map(d => d.cutoff)))) {
    const required = base.subjects.reduce((n, s) => n + Math.max(0,
      ...s.deadlines.filter(d => d.cutoff <= cutoff).map(d => d.missingMinutes)), 0);
    const minutes = cells.filter(c => finish(c) <= cutoff).length * HALF_HOUR_MINUTES;
    if (required > minutes) {
      const due = base.subjects.flatMap(s => s.deadlines).find(d => d.cutoff === cutoff);
      return `By the deadline on ${due.date}, ${required} more min are required across subjects but only ${minutes} min fit. Add ${required - minutes} min before then or review required hours in Priorities.`;
    }
  }
  const required = base.subjects.reduce((n, s) => n + needed(s), 0);
  if (required > cells.length)
    return `After preserved sessions, goals and requirements need ${required * 30} more min. Only ${cells.length * 30} min fit in half-hour blocks. Add ${(required - cells.length) * 30} min of usable study time or reduce goals or requirements.`;
}

/** Evaluate complete suggestions only. The incumbent may be the previous
 * accepted week, even when its start times are off the construction grid. */
export function optimiseTimetable(phase, options = {}) {
  const { asOf = dateKey(mondayFor(new Date())), recurring = !options.asOf } = options;
  const dailyLimits = [];
  phase = datedPlanningInput(phase, options.academicCalendar, asOf, dailyLimits);
  const evaluate = createScheduleEvaluator(phase, asOf, { ...options, academicCalendar: undefined, recurring });
  const excused = phase.datedWorkload?.excused || [];
  const fixed = phase.slots.filter(preserveSession);
  const base = evaluate(fixed);
  if (!base.valid)
    return { slots: [...phase.slots, ...excused], evaluation: base, diagnostics: explainViolations(phase, fixed, base.violations), evaluations: 0, status: "invalid", exhausted: false };
  const cells = freeCells(phase, asOf, fixed, recurring);
  // Count evaluations, never elapsed time. Validation compares every pair
  // of blocks, so reduce the allowance for unusually large inputs.
  const scale = Math.max(1, (cells.length / 120) ** 2, phase.subjects.length / 8);
  const limit = Math.max(32, Math.floor(1200 / scale));
  const budget = options.maxEvaluations ?? limit;
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 1200)
    throw new RangeError("Choose a search budget between 0 and 1200 evaluations.");
  let evaluations = 0, exhausted = false;
  let best = { slots: [], evaluation: base };
  function consider(slots, plan, runs, selections) {
    if (evaluations >= budget) {
      exhausted = true;
      return;
    }
    evaluations++;
    const evaluation = evaluate([...fixed, ...slots]);
    if (evaluation.valid && compareScheduleEvaluations(evaluation, best.evaluation) < 0)
      best = { slots, evaluation, plan, runs, selections };
  }
  const old = phase.slots.filter(s => s.subjectId && !preserveSession(s));
  if (old.length) consider(old);
  // Keep the accepted candidate even if it is off-grid. A strong reference
  // should not prevent local improvement of a weaker constructive seed.
  const incumbent = best;
  best = { slots: [], evaluation: base };
  const groups = reserve(phase, asOf, base, cells);
  const decode = decoder(cells, base, options);
  for (const plan of seeds(groups, cells)) {
    const { slots, runs } = decode(plan);
    consider(slots, plan, runs);
    if (exhausted) break;
  }
  while (best.plan && !exhausted) {
    const start = best;
    for (const { i, choices } of start.runs) {
      for (let choice = 1; choice < choices && !exhausted; choice++) {
        const selections = { ...best.selections, [i]: choice };
        const { slots } = decode(start.plan, selections);
        consider(slots, start.plan, start.runs, selections);
      }
    }
    for (const plan of moves(start.plan, start.runs)) {
      const { slots, runs } = decode(plan);
      consider(slots, plan, runs);
      if (exhausted || best.plan !== start.plan) break;
    }
    if (best.plan === start.plan) break;
  }
  if (compareScheduleEvaluations(incumbent.evaluation, best.evaluation) <= 0) best = incumbent;
  const { evaluation } = best;
  const complete = evaluation.feasible && !evaluation.unallocatedMinutes;
  const reason = complete ? undefined : infeasibilityReason(phase, asOf, base, cells);
  const status = complete ? "complete" : reason ? "infeasible"
    : exhausted ? "budget-exhausted" : "not-found";
  const slots = [...fixed, ...excused, ...identify(best.slots, [...phase.slots, ...excused])].sort(chronological);
  return { slots, evaluation, evaluations, status, reason, exhausted, dailyLimits };
}

/** Compatibility for callers supplying additional half hours after locks. */
export function fillTimetable(phase, requestedUnits, options) {
  const targetHours = Object.fromEntries(phase.subjects.map(({ id }) =>
    [id, (requestedUnits[id] ?? 0) * HALF_HOUR_MINUTES / 60]));
  for (const slot of phase.slots.filter(preserveSession))
    if (Object.hasOwn(targetHours, slot.subjectId))
      targetHours[slot.subjectId] += (slot.end - slot.start) / 60;
  return optimiseTimetable({ ...phase, targetHours }, options).slots;
}
