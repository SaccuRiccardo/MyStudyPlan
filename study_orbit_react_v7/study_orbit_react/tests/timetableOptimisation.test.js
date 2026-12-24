import test from "node:test";
import assert from "node:assert/strict";
import { fillTimetable, optimiseTimetable } from "../src/lib/fillTimetable.js";
import { suggestTimetable } from "../src/lib/flexiblePlanner.js";
import {
  createScheduleEvaluator, compareScheduleEvaluations, DEFAULT_PREFERENCE_WEIGHTS,
} from "../src/lib/scheduleEvaluator.js";

const asOf = "2026-03-23";
const tuesday = "2026-03-24";
const due = (date, requiredHours) => ({ status: "open", date, requiredHours });
function phase(targetHours, ranges, slots = []) {
  const subjects = Object.keys(targetHours).map(id => ({ id, name: id, effort: 5 }));
  const windows = ranges.map(([day, start, end, kind = "study"], i) =>
    ({ id: String(i), day, start, end, kind }));
  return { targetHours, subjects, slots, availability: { windows } };
}

test("cumulative deadlines, exam eligibility and weekly minima survive soft pressure and gaps", () => {
  const p = phase({ a: 3, b: 2, c: 0 }, [
    [0, 480, 720], [0, 540, 600, "unavailable"], [1, 480, 660],
  ], [{ id: "preserved", day: 0, start: 480, end: 510, subjectId: "a" }]);
  p.subjects[0].deadlines = [due(asOf, 1), due(tuesday, 2)];
  p.subjects[0].preferredDay = 1;
  p.subjects[1].examDate = tuesday;
  p.subjects[2].minHours = 1;
  p.preferenceWeights = { preference: 1000, diversity: 1000 };
  const original = structuredClone(p);
  const result = optimiseTimetable(p, { asOf });
  assert.equal(result.status, "complete");
  assert.equal(result.evaluation.onTimeMinutes, 180);
  assert.equal(result.evaluation.excessMinutes, 60);
  assert.equal(result.evaluation.days[0].distinctSubjects, 2);
  assert.ok(result.slots.filter(s => s.subjectId === "b").every(s => s.day === 0));
  assert.deepEqual(result.slots[0], p.slots[0]);
  assert.deepEqual(p, original);
  assert.deepEqual(optimiseTimetable(p, { asOf }), result);
});

test("separate visits, a third subject, and an overnight deadline can all be necessary", () => {
  const p = phase({ a: 2, b: 1, c: 1 }, [[0, 600, 720], [0, 1380, 1500]]);
  p.subjects[0].deadlines = [due(asOf, 1)];
  for (const s of p.subjects.slice(1)) s.examDate = tuesday;
  const { evaluation, slots } = optimiseTimetable(p, { asOf });
  assert.equal(evaluation.feasible, true);
  assert.equal(evaluation.onTimeMinutes, 60);
  assert.equal(evaluation.unallocatedMinutes, 0);
  assert.equal(evaluation.preferredDailySubjects, 2);
  assert.equal(evaluation.days[0].distinctSubjects, 3);
  assert.ok(slots.some(s => s.end === 1440));
  assert.equal(evaluation.components.diversity.normalized, 1);
  p.preferredDailySubjects = 3;
  const relaxed = optimiseTimetable(p, { asOf });
  assert.equal(relaxed.evaluation.components.diversity.normalized, 0);
});

test("partial weeks preserve prior work without using it for a future deadline", () => {
  const p = phase({ a: 1 }, [[0, 480, 540], [1, 540, 660], [2, 540, 660]],
    [{ id: "earlier", day: 0, start: 480, end: 540, subjectId: "a", generated: false }]);
  p.planUntil = tuesday;
  p.subjects[0].deadlines = [due(tuesday, 2)];
  const result = optimiseTimetable(p, { asOf: tuesday });
  assert.equal(result.status, "complete");
  assert.equal(result.evaluation.onTimeMinutes, 120);
  assert.equal(result.evaluation.excessMinutes, 120);
  assert.deepEqual(result.slots.map(s => s.day), [0, 1]);
});

test("budget exhaustion retains the best valid proposal and never mutates the accepted phase", () => {
  const p = phase({ a: 2 }, [[0, 540, 660]],
    [{ id: "accepted", day: 0, start: 540, end: 600, subjectId: "a", generated: true }]);
  const original = structuredClone(p);
  const limited = suggestTimetable(p, { asOf, maxEvaluations: 1 });
  assert.equal(limited.report.status, "budget-exhausted");
  assert.equal(limited.report.evaluations, 1);
  assert.equal(limited.report.evaluation.unallocatedMinutes, 60);
  assert.deepEqual(limited.phase.slots, original.slots);
  const full = suggestTimetable(p, { asOf });
  assert.equal(full.report.status, "complete");
  assert.equal(full.report.evaluation.unallocatedMinutes, 0);
  assert.deepEqual(p, original);
  assert.ok(!("report" in full.phase));
});

test("only explicit bounds justify infeasibility, invalid locked inputs stay visible", () => {
  const p = phase({ a: 2 }, [[0, 540, 600], [1, 540, 660]]);
  p.subjects[0].deadlines = [due(asOf, 2)];
  const short = optimiseTimetable(p, { asOf });
  assert.equal(short.status, "infeasible");
  assert.match(short.reason, /deadline/);
  assert.equal(short.evaluation.onTimeMinutes, 60);
  assert.equal(short.evaluation.unallocatedMinutes, 0);
  p.subjects[0].deadlines = [];
  p.subjects[0].maxHours = 1;
  const limited = optimiseTimetable(p, { asOf });
  assert.equal(limited.status, "infeasible");
  assert.match(limited.reason, /maximum/);
  assert.equal(limited.evaluation.unallocatedMinutes, 60);
  assert.equal(limited.evaluation.mandatoryViolationMinutes, 0);
  delete p.subjects[0].maxHours;
  p.subjects[0].examDate = tuesday;
  assert.equal(optimiseTimetable(p, { asOf }).status, "infeasible");
  // The cheap individual bounds don't prove a joint exam bottleneck.
  const joint = phase({ a: 1, b: 1 }, [[0, 540, 600], [1, 540, 660]]);
  for (const subject of joint.subjects) subject.examDate = tuesday;
  const constrained = optimiseTimetable(joint, { asOf });
  assert.equal(constrained.status, "not-found");
  assert.equal(constrained.reason, undefined);
  p.subjects[0].studyStatus = "paused";
  assert.equal(optimiseTimetable(p, { asOf }).slots.length, 0);
  p.slots = [{ id: "outside", subjectId: "a", day: 3, start: 540, end: 660, fixed: true }];
  assert.equal(optimiseTimetable(p, { asOf }).status, "invalid");
});

test("the preferred decomposition responds to effort, overhead and explicit break allowances", () => {
  const p = phase({ a: 3 }, [[0, 540, 720], [3, 540, 720]]);
  p.subjects[0].effort = 2;
  const compact = optimiseTimetable(p, { asOf });
  assert.equal(compact.slots.length, 1);
  const lighter = optimiseTimetable(p, { asOf, preferenceWeights: { overhead: 0.1 } });
  assert.equal(lighter.slots.length, 2);
  assert.equal(lighter.evaluation.components.imbalance.normalized, 0);
  assert.equal(DEFAULT_PREFERENCE_WEIGHTS.overhead, 0.6);
  p.subjects[0].effort = 10;
  assert.equal(optimiseTimetable(p, { asOf }).slots.length, 2);
  p.availability.windows.length = 1;
  p.planningMinutes = 5;
  p.breakMinutes = 15;
  const split = optimiseTimetable(p, { asOf, preferenceWeights: { duration: 100 } });
  assert.ok(split.slots.length > 1);
  assert.equal(split.evaluation.scheduledMinutes, 180);
  assert.equal(split.evaluation.productiveMinutes, 180 - split.slots.length * 20);
  assert.equal(split.evaluation.workload, split.evaluation.productiveMinutes * 10);
});

// Independent tiny oracle. Enumerate idle half hours and every possible
// generated block on the grid, including excess and touching split blocks.
function exhaustive(p) {
  const evaluate = createScheduleEvaluator(p, asOf);
  const windows = p.availability.windows;
  let best;
  function visit(index, start, slots) {
    if (index === windows.length) {
      const current = evaluate(slots);
      if (!best || compareScheduleEvaluations(current, best) < 0) best = current;
      return;
    }
    const w = windows[index];
    if (start >= w.end) return visit(index + 1, windows[index + 1]?.start, slots);
    visit(index, start + 30, slots);
    for (const { id } of p.subjects)
      for (let end = start + 30; end <= Math.min(w.end, start + 180); end += 30)
        visit(index, end, [...slots, { day: w.day, start, end, subjectId: id, generated: true }]);
  }
  visit(0, windows[0].start, []);
  return best;
}

test("matches the exhaustive lexicographic optimum on small grid instances", () => {
  for (const goals of [{ a: 1, b: 1 }, { a: 1.5, b: 1 }, { a: 1, b: 0.5 }]) {
    const p = phase(goals, [[0, 540, 600], [1, 630, 690]]);
    p.subjects[1].deadlines = [due(asOf, 0.5)];
    p.subjects[0].preferredDay = 1;
    const { evaluation } = optimiseTimetable(p, { asOf });
    assert.equal(compareScheduleEvaluations(evaluation, exhaustive(p)), 0);
  }
});

test("the existing half-hour entry point still adds requests to preserved sessions", () => {
  const lock = { day: 0, start: 540, end: 600, fixed: true, id: "kept", subjectId: "a" };
  const p = phase({ a: 10 }, [[0, 540, 600], [0, 720, 840]], [lock]);
  const slots = fillTimetable(p, { a: 3 }, { asOf });
  assert.deepEqual(slots[0], lock);
  assert.equal(slots.reduce((n, s) => n + s.end - s.start, 0), 150);
});

test("many isolated sub-half-hour windows cannot be pooled into a new session", () => {
  const ranges = Array.from({ length: 140 }, (_, i) =>
    [Math.floor(i / 20), (i % 20) * 60, (i % 20) * 60 + 29]);
  const result = optimiseTimetable(phase({ a: 10 }, ranges), { asOf });
  assert.equal(result.status, "infeasible");
  assert.equal(result.evaluation.unallocatedMinutes, 600);
  assert.equal(result.evaluation.productiveMinutes, 0);
  assert.deepEqual(result.slots, []);
});

test("failed fill identifies the preserved session and the available alternative", () => {
  const p = phase({ Algebra: 2 }, [[0, 540, 600]], [
    { id: "old", day: 0, start: 540, end: 600, generated: true, subjectId: "Algebra" },
    { id: "manual", day: 0, start: 600, end: 660, subjectId: "Algebra" },
  ]);
  const result = optimiseTimetable(p, { asOf });
  assert.equal(result.status, "invalid");
  assert.match(result.diagnostics[0], /Algebra.*Monday.*10:00–11:00.*09:00–10:00/);
  assert.deepEqual(result.slots, p.slots);
});

test("infeasible fill quantifies capacity and maximum conflicts", () => {
  const p = phase({ Algebra: 3 }, [[0, 540, 615]]);
  assert.match(optimiseTimetable(p, { asOf }).reason, /180 more min.*60 min fit.*120 min/);
  p.subjects[0].maxHours = 2;
  assert.match(optimiseTimetable(p, { asOf }).reason, /Algebra.*180 min.*maximum is 120 min/);
});
