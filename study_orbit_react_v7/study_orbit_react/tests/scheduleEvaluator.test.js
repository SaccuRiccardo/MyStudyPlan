import test from "node:test";
import assert from "node:assert/strict";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";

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
  assert.equal(proportional.imbalance, 0);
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
  input.availability.windows[2].end = 570;
  const evaluate = createScheduleEvaluator(input, "2026-03-24");
  const shortened = evaluate([slot(1), slot(3)]);
  assert.equal(shortened.imbalance, 0);
  assert.ok(shortened.spacing > 0);
});
