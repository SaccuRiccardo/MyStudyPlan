import { datedPlanningInput } from "./datedSchedule.js";
import { allocateWeek } from "./allocationEngine.js";
import { optimiseTimetable } from "./fillTimetable.js";
import { priorityErrors, priorityOf } from "./priorityEngine.js";
import { compareScheduleEvaluations, createScheduleEvaluator } from "./scheduleEvaluator.js";
import { dateKey } from "./time.js";

// Product defaults, not scientific constants. A subject change must meet both
// the absolute and relative thresholds; capacity has an independent threshold.
export const DEFAULT_RECOMMENDATION_THRESHOLDS = Object.freeze({
  allocationMinutes: 30,
  allocationRelative: 0.1,
  capacityMinutes: 60,
});

// Stable for JSON-compatible state, including object keys inserted in a different
// order. Array order is significant to the allocator's deterministic tie-breaks.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort()
    .filter(key => value[key] !== undefined)
    .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

function settings(options = {}) {
  const thresholds = { ...DEFAULT_RECOMMENDATION_THRESHOLDS, ...options.thresholds };
  for (const [key, value] of Object.entries(thresholds)) {
    if (!Object.hasOwn(DEFAULT_RECOMMENDATION_THRESHOLDS, key) || !Number.isFinite(value) || value < 0)
      throw new RangeError(`Invalid recommendation threshold: ${key}`);
  }
  return { thresholds, includeTimetable: options.includeTimetable === true,
    timetableOptions: options.timetableOptions ?? {}, academicCalendar: options.academicCalendar };
}

function validDate(asOf) {
  // Reuse the priority engine's civil-date validation, including leap years.
  priorityOf({}, asOf);
}

/** A caller can retain this snapshot when the accepted plan or inputs change. */
export function recommendationSnapshot(phase, asOf = dateKey(new Date())) {
  validDate(asOf);
  return { phase: structuredClone(phase), asOf };
}

/** Run on relevant events or at startup; it does not schedule background work. */
export function needsRecommendationRecalculation(snapshot, phase, asOf = dateKey(new Date())) {
  validDate(asOf);
  return !snapshot || canonical(snapshot) !== canonical({ phase, asOf });
}

function inputKey(phase, asOf, config, previous) {
  return canonical({ phase, asOf, config, previous });
}

/** Check freshness before using a recommendation. Pass the original options. */
export function isRecommendationCurrent(recommendation, phase, options = {}) {
  const asOf = options.asOf ?? dateKey(new Date());
  validDate(asOf);
  const previous = options.previous ?? recommendationSnapshot(phase, asOf);
  return recommendation?.inputKey === inputKey(phase, asOf, settings(options), previous);
}

function changedReasons(previous, current, previousDate, asOf) {
  const reasons = [];
  const add = (code, message, subjectId) => reasons.push({ code, message, ...(subjectId == null ? {} : { subjectId }) });
  if (previousDate !== asOf) add("date", `The local planning date changed from ${previousDate} to ${asOf}.`);
  if (canonical(previous.availability) !== canonical(current.availability)) add("availability", "Weekly availability changed.");
  const before = new Map(previous.subjects.map(s => [s.id, s]));
  const after = new Map(current.subjects.map(s => [s.id, s]));
  for (const s of previous.subjects) if (!after.has(s.id)) add("subject-removed", `${s.name || s.id} was removed.`, s.id);
  for (const s of current.subjects) {
    const old = before.get(s.id), name = s.name || s.id;
    if (!old) { add("subject-added", `${name} was added.`, s.id); continue; }
    if (canonical(old.examDate) !== canonical(s.examDate)) add("exam", `${name}'s examination date changed.`, s.id);
    if (canonical(old.deadlines) !== canonical(s.deadlines)) add("deadline", `${name}'s intermediate deadlines changed.`, s.id);
    if (canonical([old.effort, old.tier]) !== canonical([s.effort, s.tier])) add("effort", `${name}'s study effort changed.`, s.id);
    const other = ({ examDate, deadlines, effort, tier, ...rest }) => rest;
    if (canonical(other(old)) !== canonical(other(s))) add("subject-configuration", `${name}'s subject settings changed.`, s.id);
    if (previousDate !== asOf) {
      const p = priorityOf(old, previousDate), q = priorityOf(s, asOf);
      if (q.urgency > p.urgency) add("exam-approaching", `${name}'s examination is closer.`, s.id);
      if (q.boost > p.boost) add("deadline-approaching", `${name}'s intermediate deadline urgency increased.`, s.id);
    }
  }
  if (canonical(previous.targetHours) !== canonical(current.targetHours) || canonical(previous.manualTargets) !== canonical(current.manualTargets))
    add("goals", "Weekly goals or manual-goal settings changed.");
  if (canonical(previous.slots) !== canonical(current.slots)) add("timetable", "The accepted timetable or commitments changed.");
  if (!reasons.length && canonical(previous) !== canonical(current)) add("plan", "Other planning inputs changed.");
  if (!reasons.length) add("requested", "The allocation was explicitly recalculated.");
  return reasons;
}

function deadlineShortfalls(phase, asOf, options) {
  const evaluate = createScheduleEvaluator(phase, asOf, options);
  return evaluate(phase.slots).subjects.flatMap(s => s.deadlines
    .filter(d => d.missingMinutes > 0)
    .map(d => ({ subjectId: s.subjectId, date: d.date, missingMinutes: d.missingMinutes })));
}

/**
 * Pure recommendation calculation. `previous` is a recommendationSnapshot of
 * the inputs last assessed; `phase` contains the currently accepted goals and
 * timetable. Callers decide when to persist, present, or apply the result.
 * Candidate comparisons use the proposed goals, same evaluator options, and
 * the accepted timetable as reference on both sides. A search limit is not a
 * proof of infeasibility.
 */
export function recommendStudyPlan(phase, options = {}) {
  const asOf = options.asOf ?? dateKey(new Date());
  validDate(asOf);
  const current = structuredClone(phase);
  const previous = options.previous ? structuredClone(options.previous) : recommendationSnapshot(current, asOf);
  validDate(previous.asOf);
  if (previous.phase.id != null && current.id != null && previous.phase.id !== current.id)
    throw new RangeError("The previous snapshot belongs to a different phase.");
  const config = settings(options);
  const key = inputKey(current, asOf, config, previous);
  const reasons = changedReasons(previous.phase, current, previous.asOf, asOf);
  const currentPriorities = Object.fromEntries(current.subjects.map(s => [s.id, priorityOf(s, asOf)]));
  const previousPriorities = Object.fromEntries(previous.phase.subjects.map(s => [s.id, priorityOf(s, previous.asOf)]));
  const errors = priorityErrors(current);
  const planning = datedPlanningInput(current, config.academicCalendar, asOf);
  const allocation = errors.length ? { targetHours: null, totalTarget: null, capacity: null, errors }
    : allocateWeek(planning, asOf);
  const previousAllocation = allocateWeek(previous.phase, previous.asOf);
  const comparisons = current.subjects.map(s => {
    const before = Number(current.targetHours?.[s.id] ?? 0) * 60;
    const after = allocation.targetHours == null ? null : allocation.targetHours[s.id] * 60;
    const differenceMinutes = after == null ? null : after - before;
    // A percentage from zero is undefined; the absolute test still applies.
    const relativeChange = after == null || before === 0 ? null : Math.abs(differenceMinutes) / before;
    return { subjectId: s.id, name: s.name, previousPriority: previousPriorities[s.id] ?? null,
      currentPriority: currentPriorities[s.id], previousMinutes: before, suggestedMinutes: after,
      differenceMinutes, relativeChange };
  });
  for (const subject of previous.phase.subjects) {
    if (current.subjects.some(s => s.id === subject.id)) continue;
    const before = Number(previous.phase.targetHours?.[subject.id] ?? 0) * 60;
    comparisons.push({ subjectId: subject.id, name: subject.name,
      previousPriority: previousPriorities[subject.id], currentPriority: null,
      previousMinutes: before, suggestedMinutes: allocation.targetHours == null ? null : 0,
      differenceMinutes: allocation.targetHours == null ? null : -before,
      relativeChange: allocation.targetHours == null || before === 0 ? null : 1 });
  }
  const evaluatorOptions = { ...config.timetableOptions, recurring: config.timetableOptions.recurring ?? false };
  delete evaluatorOptions.asOf;
  const oldShortfalls = previousAllocation.errors.length || priorityErrors(previous.phase).length ? []
    : deadlineShortfalls(previous.phase, previous.asOf, evaluatorOptions);
  const shortfalls = errors.length ? [] : deadlineShortfalls(planning, asOf, evaluatorOptions);
  const newlyUnsatisfied = shortfalls.filter(d => !oldShortfalls.some(old => old.subjectId === d.subjectId && old.date === d.date));
  const capacityChangeMinutes = allocation.capacity == null || previousAllocation.capacity == null ? null
    : (allocation.capacity - previousAllocation.capacity) * 60;
  const meaningfulAllocation = comparisons.some(row => row.differenceMinutes !== null && row.differenceMinutes !== 0 &&
    Math.abs(row.differenceMinutes) >= config.thresholds.allocationMinutes &&
    (row.relativeChange === null || row.relativeChange >= config.thresholds.allocationRelative));
  const meaningfulCapacity = capacityChangeMinutes !== null && capacityChangeMinutes !== 0 &&
    Math.abs(capacityChangeMinutes) >= config.thresholds.capacityMinutes;
  const meaningful = meaningfulAllocation || meaningfulCapacity || newlyUnsatisfied.length > 0;
  if (planning.datedWorkload) reasons.push({ code: "calendar", message:
    "Approved calendar exceptions change availability for this dated week." });
  if (meaningfulAllocation) reasons.push({ code: "allocation-change", message: "Suggested weekly hours differ materially from accepted goals." });
  if (meaningfulCapacity) reasons.push({ code: "capacity-change", message: "Available weekly capacity changed materially." });
  if (newlyUnsatisfied.length) reasons.push({ code: "deadline-shortfall", message: "A deadline requirement is newly unsatisfied." });
  let candidate = null;
  if (config.includeTimetable && !allocation.errors.length) {
    const proposedPhase = { ...planning, targetHours: allocation.targetHours, totalTarget: allocation.totalTarget };
    const evaluate = createScheduleEvaluator(proposedPhase, asOf, evaluatorOptions);
    const acceptedEvaluation = evaluate(planning.slots);
    const result = optimiseTimetable(proposedPhase, { ...evaluatorOptions, asOf });
    const candidateEvaluation = evaluate(result.slots);
    candidate = { slots: result.slots, status: result.status, reason: result.reason ?? null,
      evaluations: result.evaluations, exhausted: result.exhausted, acceptedEvaluation, candidateEvaluation,
      comparison: compareScheduleEvaluations(candidateEvaluation, acceptedEvaluation) };
  }
  const status = allocation.errors.length || candidate?.status === "infeasible" ? "infeasible"
    : candidate?.status === "invalid" ? "invalid" : meaningful ? "meaningful" : "unchanged";
  // The full canonical identity avoids probabilistic collisions and also
  // distinguishes different baselines which can produce different explanations.
  const id = `recommendation-v1:${key}`;
  return { id, inputKey: key, asOf, status, meaningful, reasons, thresholds: config.thresholds,
    allocation, comparisons, capacityChangeMinutes, deadlineShortfalls: shortfalls,
    newlyUnsatisfied, candidate };
}
