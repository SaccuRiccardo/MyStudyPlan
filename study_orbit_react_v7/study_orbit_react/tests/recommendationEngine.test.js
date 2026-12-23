import test from "node:test";
import assert from "node:assert/strict";
import {
  recommendStudyPlan, recommendationSnapshot, needsRecommendationRecalculation, isRecommendationCurrent,
} from "../src/lib/recommendationEngine.js";
import { createScheduleEvaluator, compareScheduleEvaluations } from "../src/lib/scheduleEvaluator.js";

const monday = "2027-01-04", tuesday = "2027-01-05";
const due = (date, requiredHours = 0) => ({ id: "essay", name: "Essay", date, requiredHours, status: "open", importance: "high" });
function phase() {
  return { id: "phase", smartPlanning: true, subjects: [
    { id: "a", name: "Algebra", effort: 5 }, { id: "b", name: "Biology", effort: 5 },
  ], targetHours: { a: 7.5, b: 7.5 }, manualTargets: {}, slots: [],
  availability: { windows: Array.from({ length: 5 }, (_, day) => ({ id: String(day), day, start: 540, end: 720, kind: "study" })) } };
}
const codes = r => r.reasons.map(x => x.code);

test("approaching exams and deadlines trigger date recalculation with priority explanations", () => {
  for (const kind of ["exam", "deadline"]) {
    const p = phase();
    if (kind === "exam") p.subjects[0].examDate = "2027-01-12";
    else p.subjects[0].deadlines = [due("2027-01-12")];
    const old = recommendationSnapshot(p, "2026-12-01");
    assert.equal(needsRecommendationRecalculation(old, p, monday), true);
    const r = recommendStudyPlan(p, { asOf: monday, previous: old });
    assert.equal(r.status, "meaningful");
    assert.ok(codes(r).includes(kind + "-approaching"));
    assert.ok(r.comparisons[0].currentPriority.score > r.comparisons[0].previousPriority.score);
    assert.ok(r.allocation.targetHours.a > r.allocation.targetHours.b);
  }
});

test("input changes and simultaneous reasons include completion, removal, effort and configuration", () => {
  const p = phase(); p.subjects[0].deadlines = [due("2027-01-08")];
  const old = recommendationSnapshot(p, monday);
  const next = structuredClone(p);
  next.subjects[0].deadlines[0].status = "completed";
  next.subjects[0].effort = 9;
  next.subjects[1].examDate = "2027-02-01";
  next.subjects[1].studyStatus = "paused";
  next.availability.windows.pop();
  const r = recommendStudyPlan(next, { asOf: monday, previous: old });
  for (const code of ["deadline", "effort", "exam", "subject-configuration", "availability"]) assert.ok(codes(r).includes(code), code);
  const removed = structuredClone(next); removed.subjects[0].deadlines = [];
  assert.ok(codes(recommendStudyPlan(removed, { asOf: monday, previous: recommendationSnapshot(next, monday) })).includes("deadline"));
  removed.subjects.pop(); delete removed.targetHours.b;
  const removedResult = recommendStudyPlan(removed, { asOf: monday, previous: old });
  assert.ok(codes(removedResult).includes("subject-removed"));
  assert.equal(removedResult.comparisons.find(row => row.subjectId === "b").differenceMinutes, -450);
  const added = phase(); added.subjects.push({ id: "c", name: "Chemistry", effort: 5 }); added.targetHours.c = 0;
  assert.ok(codes(recommendStudyPlan(added, { asOf: monday, previous: old })).includes("subject-added"));
});

test("allocation and capacity thresholds are configurable and ignore tiny priority changes", () => {
  const p = phase(); p.subjects[0].examDate = "2027-12-31";
  const r = recommendStudyPlan(p, { asOf: monday, previous: recommendationSnapshot(p, "2027-01-03") });
  assert.notEqual(r.comparisons[0].previousPriority.score, r.comparisons[0].currentPriority.score);
  assert.equal(r.meaningful, false);
  p.subjects[0].effort = 10;
  assert.equal(recommendStudyPlan(p, { asOf: monday }).meaningful, true);
  assert.equal(recommendStudyPlan(p, { asOf: monday, thresholds: { allocationMinutes: 10000 } }).meaningful, false);
  assert.equal(recommendStudyPlan(p, { asOf: monday, thresholds: { allocationRelative: 100 } }).meaningful, false);
  const old = recommendationSnapshot(p, monday);
  const changed = structuredClone(p); changed.availability.windows[0].end += 30;
  const capacity = recommendStudyPlan(changed, { asOf: monday, previous: old,
    thresholds: { allocationMinutes: 10000, capacityMinutes: 30 } });
  assert.equal(capacity.capacityChangeMinutes, 30);
  assert.ok(codes(capacity).includes("capacity-change"));
  assert.throws(() => recommendStudyPlan(p, { asOf: monday, thresholds: { allocationRelative: -1 } }), RangeError);
});

test("new unsatisfied deadlines are surfaced independently of allocation thresholds", () => {
  const p = phase(), old = recommendationSnapshot(p, monday);
  p.subjects[0].deadlines = [due("2027-01-05", 1)];
  const r = recommendStudyPlan(p, { asOf: monday, previous: old,
    thresholds: { allocationMinutes: 10000, capacityMinutes: 10000 } });
  assert.equal(r.meaningful, true);
  assert.deepEqual(r.newlyUnsatisfied, [{ subjectId: "a", date: tuesday, missingMinutes: 60 }]);
  assert.ok(codes(r).includes("deadline-shortfall"));
  const same = recommendStudyPlan(p, { asOf: monday, previous: recommendationSnapshot(p, monday),
    thresholds: { allocationMinutes: 10000, capacityMinutes: 10000 } });
  assert.deepEqual(same.newlyUnsatisfied, []);
});

test("manual goals and locked or manual sessions survive candidate generation without input mutation", () => {
  const p = phase(); p.manualTargets.a = true; p.targetHours.a = 3;
  p.subjects[1].effort = 10;
  p.slots = [
    { id: "locked", day: 0, start: 540, end: 600, subjectId: "a", fixed: true },
    { id: "manual", day: 1, start: 540, end: 600, subjectId: "b", generated: false },
  ];
  const original = structuredClone(p), previous = recommendationSnapshot(p, monday);
  const r = recommendStudyPlan(p, { asOf: monday, previous, includeTimetable: true, timetableOptions: { maxEvaluations: 80 } });
  assert.equal(r.allocation.targetHours.a, 3);
  assert.deepEqual(r.candidate.slots.find(s => s.id === "locked"), p.slots[0]);
  assert.deepEqual(r.candidate.slots.find(s => s.id === "manual"), p.slots[1]);
  assert.deepEqual(p, original);
  assert.deepEqual(previous.phase, original);
  const evaluate = createScheduleEvaluator({ ...p, targetHours: r.allocation.targetHours }, monday, { recurring: false, maxEvaluations: 80 });
  assert.deepEqual(r.candidate.acceptedEvaluation, evaluate(p.slots));
  assert.deepEqual(r.candidate.candidateEvaluation, evaluate(r.candidate.slots));
  assert.equal(r.candidate.comparison, compareScheduleEvaluations(evaluate(r.candidate.slots), evaluate(p.slots)));
});

test("infeasible allocation and timetable results are explicit; limited searches are not called infeasible", () => {
  const p = phase(); p.manualTargets.a = true; p.targetHours.a = 20;
  const r = recommendStudyPlan(p, { asOf: monday, includeTimetable: true });
  assert.equal(r.status, "infeasible"); assert.equal(r.candidate, null);
  assert.ok(r.allocation.errors.some(e => e.includes("exceed")));
  const q = phase(); q.subjects[0].examDate = tuesday; q.targetHours = { a: 7.5, b: 7.5 };
  const infeasible = recommendStudyPlan(q, { asOf: monday, includeTimetable: true });
  assert.equal(infeasible.status, "infeasible");
  assert.equal(infeasible.candidate.status, "infeasible");
  assert.ok(infeasible.candidate.reason);
  const limited = recommendStudyPlan(phase(), { asOf: monday, includeTimetable: true, timetableOptions: { maxEvaluations: 0 } });
  assert.equal(limited.candidate.status, "budget-exhausted");
  assert.notEqual(limited.status, "infeasible");
  const invalid = phase();
  invalid.slots = [{ id: "lock", subjectId: "a", day: 6, start: 540, end: 600, fixed: true }];
  const invalidResult = recommendStudyPlan(invalid, { asOf: monday, includeTimetable: true });
  assert.equal(invalidResult.status, "invalid");
  assert.equal(invalidResult.candidate.status, "invalid");
  assert.ok(invalidResult.candidate.candidateEvaluation.violations.some(v => v.code === "outsideAvailability"));
});

test("deterministic identifiers, invalidation and local-date snapshots", () => {
  const p = phase(), previous = recommendationSnapshot(p, monday), opts = { asOf: monday, previous };
  const a = recommendStudyPlan(p, opts), b = recommendStudyPlan(structuredClone(p), opts);
  assert.equal(a.id, b.id); assert.equal(isRecommendationCurrent(a, p, opts), true);
  assert.equal(needsRecommendationRecalculation(previous, p, monday), false);
  assert.equal(needsRecommendationRecalculation(previous, p, tuesday), true);
  assert.equal(isRecommendationCurrent(a, p, { ...opts, asOf: tuesday }), false);
  const changed = structuredClone(p); changed.subjects[0].effort++;
  assert.equal(isRecommendationCurrent(a, changed, opts), false);
  assert.notEqual(recommendStudyPlan(changed, opts).id, a.id);
  assert.equal(isRecommendationCurrent(a, p, { ...opts, thresholds: { allocationMinutes: 60 } }), false);
  const otherBaseline = recommendationSnapshot(changed, monday);
  assert.equal(isRecommendationCurrent(a, p, { ...opts, previous: otherBaseline }), false);
  assert.notEqual(recommendStudyPlan(p, { ...opts, previous: otherBaseline }).id, a.id);
  assert.throws(() => recommendStudyPlan(p, { ...opts, previous: recommendationSnapshot({ ...p, id: "other" }, monday) }), RangeError);
  assert.throws(() => recommendationSnapshot(p, "2027-02-29"), RangeError);
});
