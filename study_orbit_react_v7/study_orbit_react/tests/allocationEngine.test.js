import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateWeek,
  boundsErrors,
  capacityByMinute,
  cutoffMinutes,
  planningWindows,
  requiredBy,
} from "../src/lib/allocationEngine.js";

const monday = "2026-03-23";
const tuesday = "2026-03-24";
const wednesday = "2026-03-25";
const subject = (id, fields = {}) => ({ id, name: id, effort: 5, ...fields });
const deadline = (date, requiredHours) => ({ date, requiredHours, status: "open" });
const lock = (subjectId, day, start, end) => ({ subjectId, day, start, end, fixed: true });
function plan(subjects, windows, slots = []) {
  return {
    subjects, slots, targetHours: {},
    availability: {
      windows: windows.map(([day, start, end, kind = "study"], i) =>
        ({ id: String(i), day, start, end, kind })),
    },
  };
}

test("weekly block capacity includes recovery in the window and rejects tiny fragments", () => {
  for (const [minutes, expected] of [[50, 0], [60, 1], [180, 3], [210, 3], [240, 3.5], [375, 6], [420, 6.5]]) {
    const p = plan([subject("A")], [[0, 0, minutes]]);
    const { capacity, totalTarget } = allocateWeek(p, monday);
    assert.equal(capacity, expected);
    assert.equal(totalTarget, expected);
  }
  const p = plan([subject("A")], [[0, 0, 130], [0, 60, 70, "unavailable"]]);
  assert.equal(allocateWeek(p, monday).capacity, 1);
});

test("clipping respects partial week dates, overnight offsets, lock recovery and Sunday end", () => {
  const p = plan([subject("A")], [
    [0, 1320, 1620], [1, 180, 400], [2, 1380, 1560], [6, 1320, 1560],
  ], [lock("A", 0, 1410, 1470), { ...lock("A", 1, 300, 360), fixed: false, protected: true }]);
  const ranges = () => planningWindows(p, tuesday).map(({ day, start, end }) => [day, start, end]);
  assert.deepEqual(ranges(), [
    [0, 1485, 1620], [1, 180, 285], [1, 375, 400], [2, 1380, 1560], [6, 1320, 1440],
  ]);
  p.planUntil = wednesday;
  assert.deepEqual(ranges().at(-1), [2, 1380, 1440]);
  assert.equal(capacityByMinute(planningWindows(p, tuesday))[1440], 0);
});

test("each subject has its own exclusive civil-date cutoff", () => {
  assert.equal(cutoffMinutes(subject("A"), monday), Infinity);
  assert.equal(cutoffMinutes(subject("A", { examDate: wednesday }), tuesday), 2 * 1440);
  assert.equal(cutoffMinutes(subject("A", { examDate: tuesday }), tuesday), 0);
  assert.equal(cutoffMinutes(subject("A", { examDate: monday, continueAfterExam: true }), tuesday), Infinity);
  for (const studyStatus of ["paused", "excluded", "completed"])
    assert.equal(cutoffMinutes(subject("A", { studyStatus, continueAfterExam: true }), monday), 0);
});

test("shared pre-exam capacity survives high priority scores and reserves early required work", () => {
  const p = plan([
    subject("A", { examDate: tuesday }), subject("B", { examDate: tuesday }),
    subject("C", { deadlines: [deadline(monday, 1)] }),
  ], [[0, 540, 660], [1, 540, 720]]);
  const { targetHours, errors } = allocateWeek(p, monday, { weights: { A: 100, B: 100, C: 1 } });
  assert.deepEqual(errors, []);
  assert.equal(targetHours.A + targetHours.B, 1);
  assert.equal(targetHours.C, 4);
  p.subjects[0].minHours = 2;
  assert.match(allocateWeek(p, monday).errors.join(" "), /2026-03-23.*1h more/);
});

test("allocate by diminishing marginal value of total hours including locks", () => {
  const p = plan([subject("A"), subject("B")], [[0, 540, 660]], [lock("A", 1, 540, 660)]);
  const copy = structuredClone(p);
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 2, B: 2 });
  assert.deepEqual(p, copy);
  p.subjects[0].maxHours = 1;
  assert.match(allocateWeek(p, monday).errors.join(" "), /locked.*1h/);
});

test("pinned goals including zero survive, take precedence and warn on shortfalls", () => {
  const p = plan([subject("A"), subject("B"), subject("C")], [[0, 540, 720]]);
  p.manualTargets = { A: true, B: true };
  p.targetHours = { A: 0, B: 2, C: 20 };
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 0, B: 2, C: 1 });
  p.targetHours.B = 5;
  const r = allocateWeek(p, monday);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.targetHours, { A: 0, B: 5, C: 0 });
  assert.match(r.warnings.join(" "), /manual goal/);
});

test("deadlines share no hours twice, count only eligible locks and exclude closed or later work", () => {
  const a = subject("A", { deadlines: [
    deadline(wednesday, 1), deadline(tuesday, 1), deadline(tuesday, 0.5),
    { ...deadline(monday, 8), status: "completed" }, { ...deadline(monday, 1), status: "cancelled" },
    deadline("2026-03-30", 5),
  ] });
  const p = plan([a], [[1, 780, 840]], [
    lock("A", 0, 540, 600), lock("A", 1, 540, 630), lock("A", 2, 540, 570),
  ]);
  assert.deepEqual(requiredBy(p, a, tuesday), [
    { date: tuesday, cutoff: 2 * 1440, hours: 1.5, lockedHours: 1.5 },
    { date: wednesday, cutoff: 3 * 1440, hours: 2.5, lockedHours: 2 },
  ]);
  assert.match(boundsErrors(p, tuesday).join(" "), /0.5h by 2026-03-25/);
  const r = allocateWeek(p, tuesday);
  assert.deepEqual(r.errors, []);
  assert.equal(r.targetHours.A, 4);
  p.slots.push({ ...lock("A", 1, 780, 840), fixed: false });
  assert.deepEqual(boundsErrors(p, tuesday), []);
  a.deadlines.push(deadline(monday, 1));
  assert.match(allocateWeek(p, tuesday).errors.join(" "), /overdue/);
});

test("weekly limits remain hard in partial weeks and in explicit save validation", () => {
  const p = plan([subject("A", { minHours: 2, maxHours: 2.5 })], [[0, 0, 180], [1, 0, 60]]);
  assert.ok(allocateWeek(p, tuesday).errors.length);
  assert.match(boundsErrors(p, tuesday).join(" "), /below/);
  p.slots = [lock("A", 1, 0, 180)];
  assert.match(boundsErrors(p, tuesday).join(" "), /above/);
  p.subjects[0].minHours = 2.1;
  assert.match(allocateWeek(p, tuesday).errors.join(" "), /whole or half/);
});

test("small bounded allocations attain exhaustive weighted log optimum", () => {
  for (const weights of [{ A: 1, B: 1, C: 1 }, { A: 5, B: 0.5, C: 2 }]) {
    const p = plan([subject("A", { maxHours: 2 }), subject("B", { minHours: 1 }), subject("C")],
      [[0, 0, 180], [1, 0, 150]]);
    const value = (a, b, c) => weights.A * Math.log1p(a) + weights.B * Math.log1p(b) + weights.C * Math.log1p(c);
    let best = -Infinity;
    for (const a of [0, 1, 1.5, 2])
      for (let b = 1; b <= 5.5 - a; b += 0.5)
        for (let c = 0; c <= 5.5 - a - b; c += 0.5)
          if (c !== 0.5) best = Math.max(best, value(a, b, c));
    const { A, B, C } = allocateWeek(p, monday, { weights }).targetHours;
    assert.ok(Math.abs(value(A, B, C) - best) < 1e-10);
  }
});
