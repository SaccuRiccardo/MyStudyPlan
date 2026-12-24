import test from "node:test";
import assert from "node:assert/strict";
import { compareScheduleEvaluations, createScheduleEvaluator, DEFAULT_PREFERENCE_WEIGHTS } from "../src/lib/scheduleEvaluator.js";

const monday = "2026-03-23";
const slot = (day, start = 540, subjectId = "a", hours = 3) =>
  ({ day, start, end: start + 60 * hours, subjectId });

function phase(targetHours, extra = {}) {
  const subjects = Object.keys(targetHours).map((id) => ({
    id, name: id, effort: 5, ...extra[id],
  }));
  const windows = Array.from({ length: 7 }, (_, day) => ({
    id: "w" + day, day, start: 540, end: 1020, kind: "study",
  }));
  return { subjects, targetHours, availability: { windows }, slots: [] };
}

test("the same twelve hours score higher on four spaced days than two heavy days", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 12 }), monday);
  const crammed = evaluate([slot(0), slot(0, 780), slot(1), slot(1, 780)]);
  const consecutive = evaluate([0, 1, 2, 3].map(d => slot(d)));
  const spaced = evaluate([0, 2, 4, 6].map(d => slot(d)));
  assert.equal(crammed.useful, spaced.useful);
  assert.ok(spaced.frequency > crammed.frequency);
  assert.ok(spaced.imbalance < crammed.imbalance);
  assert.ok(spaced.score > crammed.score);
  assert.equal(spaced.frequency, consecutive.frequency);
  assert.ok(spaced.spacing > consecutive.spacing);
  assert.ok(spaced.score > consecutive.score);
});

test("diminishing marginal returns, explicit weights, capped goals and low-priority coverage", () => {
  const input = phase({ a: 6, b: 3 });
  const evaluate = createScheduleEvaluator(input, monday, { weights: { a: 1, b: 4 } });
  const first = evaluate([slot(0)]);
  const full = evaluate([slot(0), slot(3)]);
  const extra = evaluate([slot(0), slot(3), slot(6)]);
  const higher = evaluate([slot(0, 540, "b")]);
  assert.ok(higher.useful > first.useful);
  assert.ok(full.useful - first.useful < first.useful);
  assert.ok(full.score > first.score);
  assert.equal(extra.useful, full.useful);
  assert.ok(extra.score < full.score);
  assert.ok(evaluate([slot(0), slot(3, 540, "b")]).score > higher.score);
  assert.equal(evaluate([]).score, 0);
});

test("avoid successive heavy subjects and discount switching after a longer break", () => {
  const input = phase({ a: 2, b: 2, c: 2 }, {
    a: { effort: 10 }, b: { effort: 10 }, c: { effort: 2 },
  });
  const evaluate = createScheduleEvaluator(input, monday);
  const order = (ids, gap) => evaluate(ids.map((id, i) => slot(0, 540 + i * (120 + gap), id, 2)));
  const heavy = order(["a", "b", "c"], 30);
  const mixed = order(["a", "c", "b"], 30);
  const rested = order(["a", "b", "c"], 60);
  assert.ok(heavy.fatigue > mixed.fatigue);
  assert.ok(heavy.score < mixed.score);
  assert.ok(heavy.fatigue > rested.fatigue);
  assert.ok(heavy.switching > rested.switching);
});

test("imbalance compares effort per available hour, including partial weeks", () => {
  const input = phase({ a: 4 });
  input.availability.windows[5].end = 900;
  input.availability.windows[6].end = 660;
  const evaluate = createScheduleEvaluator(input, "2026-03-28");
  const proportional = evaluate([slot(5), slot(6, 540, "a", 1)]);
  const equalHours = evaluate([slot(5, 540, "a", 2), slot(6, 540, "a", 2)]);
  const exact = evaluate([slot(5, 540, "a", 175 / 60), slot(6, 540, "a", 65 / 60)]);
  assert.equal(exact.imbalance, 0);
  assert.deepEqual(exact.days.slice(5).map(d => d.workload), [825, 275]);
  assert.ok(proportional.imbalance > exact.imbalance);
  assert.ok(equalHours.imbalance > proportional.imbalance);
});

test("a recent visit, an approaching exam, and open deadlines affect placement", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 3 }), monday, {
    lastStudy: { a: "2026-03-22" },
  });
  assert.ok(evaluate([slot(4)]).score > evaluate([slot(0)]).score);
  const deadline = { date: "2026-03-27", status: "open", importance: "normal" };
  for (const a of [{ examDate: deadline.date }, { deadlines: [deadline] }]) {
    const urgent = createScheduleEvaluator(phase({ a: 3 }, { a }), monday);
    assert.ok(urgent([slot(0)]).score > urgent([slot(3)]).score);
  }
  deadline.status = "completed";
  const done = createScheduleEvaluator(phase({ a: 3 }, { a: { deadlines: [deadline] } }), monday);
  assert.equal(done([slot(0)]).urgency, 0);
  assert.equal(done([slot(0)]).score, done([slot(3)]).score);
});

test("reference rewards match position and subject, with no mutation or stale scratch data", () => {
  const input = phase({ a: 3, b: 3 });
  input.slots = [slot(0)];
  const original = structuredClone(input);
  const evaluate = createScheduleEvaluator(input, monday);
  const initial = evaluate(input.slots);
  assert.ok(initial.stability > 0);
  assert.equal(evaluate([slot(0, 540, "b")]).stability, 0);
  assert.equal(evaluate([slot(1)]).stability, 0);
  assert.deepEqual(evaluate(input.slots), initial);
  assert.deepEqual(input, original);
  const fresh = createScheduleEvaluator(input, monday, { reference: [] });
  assert.equal(fresh(input.slots).stability, 0);
});

test("prefer the requested day, charge handoffs inside nominal time and discourage fragmentation", () => {
  const input = phase({ a: 3 }, { a: { preferredDay: 6 } });
  const evaluate = createScheduleEvaluator(input, monday);
  const whole = evaluate([slot(6)]);
  const split = evaluate([slot(6, 540, "a", 1.5), slot(6, 720, "a", 1.5)]);
  assert.ok(whole.score > evaluate([slot(1)]).score);
  assert.equal(whole.scheduledMinutes, 180);
  assert.equal(whole.productiveMinutes, 170);
  assert.equal(split.productiveMinutes, 160);
  assert.equal(split.overheadMinutes, 20);
  assert.ok(whole.score > split.score);
  assert.ok(whole.fragmentation < split.fragmentation);
});

test("unchangeable work is included once and never earns a stability bonus", () => {
  const input = phase({ a: 3 });
  input.slots = [{ ...slot(0), fixed: true }];
  const evaluate = createScheduleEvaluator(input, monday);
  const result = evaluate(input.slots);
  assert.equal(result.stability, 0);
  assert.equal(result.useful, 3);
  assert.equal(result.scheduledMinutes, 180);
  assert.equal(evaluate([...input.slots, slot(4)]).useful, result.useful);
});

test("a shortened phase and unusable slivers do not imply extra study days", () => {
  const input = phase({ a: 6 });
  input.planUntil = "2026-03-26";
  input.availability.windows[2].end = 555;
  const evaluate = createScheduleEvaluator(input, "2026-03-24");
  const shortened = evaluate([slot(1), slot(3)]);
  assert.equal(shortened.imbalance, 0);
  assert.ok(shortened.spacing > 0);
});

const zero = Object.fromEntries(Object.keys(DEFAULT_PREFERENCE_WEIGHTS).map(k => [k, 0]));
const only = name => ({ preferenceWeights: { ...zero, [name]: 1 } });
const due = (date, requiredHours) => ({ status: "open", date, requiredHours });
function better(a, b) {
  assert.ok(compareScheduleEvaluations(a, b) < 0);
  assert.ok(compareScheduleEvaluations(b, a) > 0);
  assert.ok(a.score > b.score);
}

test("hard violations cannot buy a better rank with perfect coverage", () => {
  const input = phase({ a: 4 });
  input.availability.windows.push({ id: "busy", kind: "unavailable", day: 1, start: 660, end: 720 });
  const evaluate = createScheduleEvaluator(input, monday);
  for (const [code, slots] of [
    ["overlap", [slot(0), slot(0, 660, "a", 1)]],
    ["outsideAvailability", [slot(0, 510)]],
    ["outsideAvailability", [slot(1)]],
    ["invalidDuration", [slot(0, 540, "a", 0)]],
    ["invalidDuration", [{ ...slot(0), end: NaN }]],
    ["invalidDuration", [{ ...slot(0), end: 500 }]],
    ["invalidDuration", [{ ...slot(0), generated: true, end: 641 }]],
    ["blockTooLong", [{ ...slot(0, 540, "a", 4), generated: true }]],
    ["blockTooLong", [{ ...slot(0, 540, "a", 4), id: "plan-0-540-780-a-copy" }]],
    ["unknownSubject", [slot(0, 540, "missing")]],
  ]) {
    const bad = evaluate(slots);
    assert.ok(bad.violations.some(v => v.code === code));
    assert.equal(bad.valid, false);
    better(evaluate([]), bad);
  }
  assert.ok(evaluate([{ ...slot(0, 540, "a", 4), generated: false }]).valid);
  assert.ok(evaluate([{ ...slot(0), generated: true }]).valid);
});

test("locks and protected commitments keep identity, subject, flags and times", () => {
  const input = phase({ a: 3, b: 3 });
  const lock = { ...slot(0), id: "fixed", fixed: true };
  const commitment = { ...slot(1, 540, "b"), id: "class", protected: true };
  input.slots = [lock, commitment];
  const evaluate = createScheduleEvaluator(input, monday);
  assert.equal(evaluate(input.slots).valid, true);
  for (const change of [{ id: "other" }, { subjectId: "b" }, { fixed: false }, { day: 2 }])
    assert.ok(evaluate([{ ...lock, ...change }, commitment]).violations.some(v => v.code === "lockedSession"));
  assert.equal(evaluate([lock]).violations[0].code, "mandatoryCommitment");
  assert.equal(evaluate(input.slots).unallocatedMinutes, 0);
});

test("cumulative deadlines outrank preferred days and weekly hours, without reusing work", () => {
  const input = phase({ a: 4 }, { a: {
    preferredDay: 3, deadlines: [due(monday, 2), due("2026-03-25", 2),
      { ...due(monday, 8), status: "completed" }, due("2026-03-30", 5)],
  } });
  const evaluate = createScheduleEvaluator(input, monday, only("preference"));
  const first = slot(0, 540, "a", 2);
  const last = slot(3, 540, "a", 2);
  const onTime = evaluate([first, slot(2, 540, "a", 2)]);
  const late = evaluate([first, last]);
  const allLate = evaluate([slot(3, 540, "a", 4)]);
  assert.equal(onTime.feasible, true);
  assert.equal(late.feasible, false);
  assert.equal(late.mandatoryViolationMinutes, 120);
  assert.deepEqual(late.subjects[0].deadlines.map(d => d.satisfied), [true, false]);
  assert.equal(allLate.mandatoryViolationMinutes, 240);
  assert.ok(late.quality > onTime.quality);
  better(onTime, late);
  better(evaluate([first]), allLate);
  // Meeting the final cumulative amount cannot erase a missed first deadline.
  assert.equal(evaluate([slot(2, 540, "a", 4)]).mandatoryViolationMinutes, 120);
});

test("overnight work must finish by the civil cutoff and cannot overlap the next day", () => {
  const input = phase({ a: 2 }, { a: { deadlines: [due(monday, 2)] } });
  input.availability.windows = [
    { id: "night", day: 0, start: 1320, end: 1560, kind: "study" },
  ];
  const evaluate = createScheduleEvaluator(input, monday);
  const night = slot(0, 1380, "a", 2);
  const late = evaluate([night]);
  assert.equal(late.valid, true);
  assert.equal(late.mandatoryViolationMinutes, 120);
  better(evaluate([slot(0, 1320, "a", 2)]), late);
  assert.ok(evaluate([night, slot(1, 0)]).violations.some(v => v.code === "overlap"));
});

test("mandatory weekly bounds dominate targets, which dominate soft rewards", () => {
  const input = phase({ a: 2, b: 2 }, { a: { minHours: 1, maxHours: 2 }, b: { preferredDay: 1 } });
  const evaluate = createScheduleEvaluator(input, monday, only("preference"));
  const partial = evaluate([slot(0, 540, "a", 1)]);
  const preferred = evaluate([slot(1, 540, "b", 2)]);
  better(partial, preferred);
  assert.equal(preferred.subjects[0].belowMinimum, 60);
  assert.equal(evaluate([slot(0)]).subjects[0].aboveMaximum, 60);
  const full = evaluate([slot(0, 540, "a", 2), slot(2, 540, "b", 2)]);
  better(full, evaluate([slot(0, 540, "a", 1), slot(1, 540, "b", 2)]));
  const excess = evaluate([slot(0, 540, "a", 2), slot(1, 540, "b", 3)]);
  assert.equal(excess.excessMinutes, 60);
  better(full, excess);
});

test("equal duration and effort totals favour capacity-proportional daily workload", () => {
  const input = phase({ a: 2, b: 2 }, { a: { effort: 10 }, b: { effort: 2 } });
  input.availability.windows.length = 2;
  const evaluate = createScheduleEvaluator(input, monday, only("imbalance"));
  const pair = (day, first, second) => [slot(day, 540, first, 1), slot(day, 600, second, 1)];
  const mixed = evaluate([...pair(0, "a", "b"), ...pair(1, "b", "a")]);
  const heavy = evaluate([...pair(0, "a", "a"), ...pair(1, "b", "b")]);
  assert.equal(heavy.workload, mixed.workload);
  assert.equal(heavy.days[0].workload, 1000);
  assert.equal(mixed.days[0].workload, 600);
  better(mixed, heavy);
});

test("A-A-B and A-B-A differ in actual changes and runs, with equal diversity", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 2, b: 1 }), monday, only("switching"));
  const order = ids => evaluate(ids.map((id, i) => slot(0, 540 + i * 60, id, 1)));
  const grouped = order(["a", "a", "b"]);
  const interrupted = order(["a", "b", "a"]);
  assert.deepEqual([grouped, interrupted].map(r => r.days[0].distinctSubjects), [2, 2]);
  assert.deepEqual([grouped, interrupted].map(r => r.days[0].transitions), [1, 2]);
  assert.deepEqual([grouped, interrupted].map(r => r.days[0].extraRuns), [0, 1]);
  better(grouped, interrupted);
});

test("the configurable extra subject penalty is quadratic above two by default", () => {
  const input = phase({ a: 1, b: 1, c: 1, d: 1 });
  const slots = input.subjects.map(({ id }, i) => slot(0, 540 + 60 * i, id, 1));
  const evaluate = createScheduleEvaluator(input, monday, only("diversity"));
  assert.deepEqual([2, 3, 4].map(n => evaluate(slots.slice(0, n)).days[0].diversityPenalty), [0, 1, 4]);
  const relaxed = createScheduleEvaluator(input, monday, { preferredDailySubjects: 4 });
  assert.equal(relaxed(slots).components.diversity.normalized, 0);
  better(evaluate(slots.map((s, i) => ({ ...s, day: i % 2 }))), evaluate(slots));
});

test("spacing alone favours moderate gaps over bunching or long gaps", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 6 }), monday, only("spacing"));
  const apart = day => evaluate([slot(0), slot(day)]);
  assert.deepEqual(apart(3).subjects[0].distribution.gaps, [3]);
  better(apart(3), apart(1));
  better(apart(3), apart(6));
  const fragmented = evaluate([slot(0), slot(3, 540, "a", 2.5), slot(6, 540, "a", 0.5)]);
  assert.equal(fragmented.spacing, apart(3).spacing);
  assert.equal(fragmented.days[6].shortBlocks, 1);
});

test("zero preferences remove quality while preserving priorities and stable ordering", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 3 }), monday, { preferenceWeights: zero });
  const a = evaluate([slot(0)]);
  const b = evaluate([slot(2, 540, "a", 1), slot(1, 540, "a", 2)]);
  assert.equal(a.quality, 0);
  assert.equal(a.score, b.score);
  assert.notEqual(compareScheduleEvaluations(a, b), 0);
  assert.deepEqual(b, evaluate([slot(1, 540, "a", 2), slot(2, 540, "a", 1)]));
  better(b, evaluate([slot(0, 540, "a", 2)]));
});

test("exhausted and empty weeks report capacity and mandatory shortfalls explicitly", () => {
  const input = phase({ a: 3 }, { a: { minHours: 3, deadlines: [due(monday, 3)] } });
  input.availability.windows.length = 1;
  input.availability.windows[0].end = 660;
  const full = createScheduleEvaluator(input, monday)([slot(0, 540, "a", 2)]);
  assert.equal(full.feasible, false);
  assert.equal(full.scheduledMinutes, full.capacityMinutes);
  assert.equal(full.capacityShortfallMinutes, 60);
  assert.equal(full.unallocatedHours, 1);
  assert.equal(full.mandatoryViolationMinutes, 60);
  input.availability.windows[0].end = 570;
  assert.equal(createScheduleEvaluator(input, monday)([]).capacityMinutes, 30);
  input.availability.windows = [];
  const empty = createScheduleEvaluator(input, monday)([]);
  assert.equal(empty.quality, 0);
  assert.equal(empty.unallocatedMinutes, 180);
  assert.ok(Number.isFinite(empty.score));
});

test("normalised costs remain bounded and comparable as capacity scales", () => {
  const results = [1, 2, 3].map(scale => {
    const input = phase({ a: scale * 2, b: scale * 2 });
    input.availability.windows.length = scale;
    const evaluate = createScheduleEvaluator(input, monday);
    const result = evaluate(input.availability.windows.flatMap(({ day }) =>
      [slot(day, 540, "a", 2), slot(day, 660, "b", 2)]));
    for (const { normalized } of Object.values(result.components))
      assert.ok(normalized >= 0 && normalized <= 1);
    return result;
  });
  for (const name of ["overhead", "imbalance", "duration", "switching"])
    assert.equal(new Set(results.map(r => r.components[name].normalized)).size, 1);
});

test("equally unmet weekly minima still prefer on-time work and distinguish late from missing", () => {
  const input = phase({ a: 6 }, { a: {
    minHours: 6, preferredDay: 1, deadlines: [due(monday, 3)],
  } });
  const evaluate = createScheduleEvaluator(input, monday, only("preference"));
  const early = evaluate([slot(0, 540, "a", 2)]);
  const late = evaluate([slot(1, 540, "a", 2)]);
  assert.equal(early.mandatoryViolationMinutes, late.mandatoryViolationMinutes);
  assert.equal(late.subjects[0].deadlines[0].lateMinutes, 120);
  assert.equal(late.subjects[0].deadlines[0].unscheduledMinutes, 60);
  better(early, late);
});

test("actual days include excess sessions without granting extra practice credit", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 3 }), monday);
  const exact = evaluate([slot(0)]);
  const extra = evaluate([slot(0), slot(3)]);
  const distribution = extra.subjects[0].distribution;
  assert.equal(distribution.distinctDays, 2);
  assert.equal(distribution.peakShare, 0.5);
  assert.equal(extra.frequency, exact.frequency);
  assert.equal(extra.spacing, exact.spacing);
  better(exact, extra);
});

test("a tiny extra visit cannot improve practice rewards by itself", () => {
  const evaluate = createScheduleEvaluator(phase({ a: 6 }), monday, only("frequency"));
  const together = evaluate([slot(0), slot(0, 720)]);
  const token = evaluate([slot(0), slot(0, 720, "a", 2.5), slot(3, 540, "a", 0.5)]);
  assert.equal(together.frequency, token.frequency);
  assert.equal(together.quality, token.quality);
  better(evaluate([slot(0), slot(3)]), token);
});

test("a generated session respects exam cutoffs and an existing past lock cannot cover remaining work", () => {
  const input = phase({ a: 6 }, { a: {
    examDate: "2026-03-26", deadlines: [due("2026-03-25", 3)],
  } });
  const past = { ...slot(0), fixed: true };
  input.slots = [past];
  const evaluate = createScheduleEvaluator(input, "2026-03-24");
  const result = evaluate([past]);
  assert.equal(result.valid, true);
  assert.equal(result.unallocatedMinutes, 180);
  assert.equal(result.mandatoryViolationMinutes, 180);
  assert.equal(evaluate([past, { ...slot(2), generated: true }]).feasible, true);
  assert.ok(evaluate([past, { ...slot(3), generated: true }]).violations.some(
    v => v.code === "ineligibleSubject"));
});

test("uniform finite weights retain their relative influence at numeric extremes", () => {
  const evaluate = weight => createScheduleEvaluator(phase({ a: 6 }), monday, {
    preferenceWeights: Object.fromEntries(Object.keys(DEFAULT_PREFERENCE_WEIGHTS).map(k => [k, weight])),
  })([slot(0), slot(3)]).quality;
  assert.equal(evaluate(Number.MAX_VALUE), evaluate(1));
  assert.equal(evaluate(Number.MIN_VALUE), evaluate(1));
  assert.equal(evaluate(0), 0);
});
