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

test("weekly capacity counts usable minutes without timetable block or recovery rules", () => {
  for (const [minutes, expected] of [[29, 0], [30, 0.5], [50, 0.5], [210, 3.5], [375, 6]]) {
    const p = plan([subject("A")], [[0, 0, minutes]]);
    const { capacity, totalTarget } = allocateWeek(p, monday);
    assert.equal(capacity, expected);
    assert.equal(totalTarget, expected);
  }
  const p = plan([subject("A")], [[0, 0, 130], [0, 60, 70, "unavailable"]]);
  assert.equal(allocateWeek(p, monday).capacity, 2);
});

test("20, 35, 46 and 60 hours give equal priorities equal shares to within half an hour", () => {
  for (const hours of [20, 35, 46, 60]) {
    const p = plan([subject("A"), subject("B"), subject("C")],
      Array.from({ length: 5 }, (_, day) => [day, 0, hours * 12]));
    const allocation = allocateWeek(p, monday);
    const shares = Object.values(allocation.targetHours);
    assert.deepEqual(allocation.errors, []);
    assert.equal(allocation.capacity, hours);
    assert.equal(shares.reduce((sum, h) => sum + h, 0), hours);
    assert.ok(shares.every((h) => Number.isInteger(h * 2)));
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 0.5);
    assert.deepEqual(allocateWeek(p, monday), allocation);
  }
});

test("a first half hour prevents starvation when priorities are extremely uneven", () => {
  const subjects = [subject("A"), subject("B"), subject("C")];
  const weights = { A: 1e100, B: 1, C: 1e-100 };
  assert.deepEqual(allocateWeek(plan(subjects, [[0, 0, 600]]), monday, { weights }).targetHours,
    { A: 9, B: 0.5, C: 0.5 });
  assert.deepEqual(allocateWeek(plan(subjects, [[0, 0, 60]]), monday, { weights }).targetHours,
    { A: 0.5, B: 0.5, C: 0 });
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

test("locked and protected sessions reserve time once and count towards their subject's total", () => {
  const p = plan([subject("A"), subject("B")], [[0, 540, 780]], [
    lock("A", 0, 540, 630),
    { ...lock("A", 0, 630, 660), fixed: false, protected: true },
  ]);
  const copy = structuredClone(p);
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 2, B: 2 });
  assert.deepEqual(p, copy);
  p.subjects[0].maxHours = 1;
  assert.match(allocateWeek(p, monday).errors.join(" "), /locked time.*maximum/i);
  p.subjects[0].maxHours = 4;
  p.availability.windows[0].end = 600;
  assert.match(allocateWeek(p, monday).errors.join(" "), /exceed available study time/);
  assert.equal(allocateWeek(p, monday).targetHours, null);
});

test("locks outside the study windows still consume hours from the weekly budget", () => {
  const p = plan([subject("A"), subject("B")], [[0, 0, 180]], [lock("A", 1, 0, 120)]);
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 2, B: 1 });
});

test("legacy locks round up within the weekly budget, and overlapping locks are reported", () => {
  const p = plan([subject("A"), subject("B")], [[0, 0, 135]], [
    lock("A", 0, 0, 45), lock("B", 0, 45, 80),
  ]);
  const result = allocateWeek(p, monday);
  assert.deepEqual(result.targetHours, { A: 1, B: 1 });
  assert.equal(result.totalTarget, result.capacity);
  p.slots[1].start = 30;
  assert.match(allocateWeek(p, monday).errors.join(" "), /overlap/);
});

test("manual goals (including zero) take precedence and infeasible goals stay untouched", () => {
  const p = plan([subject("A"), subject("B"), subject("C")], [[0, 540, 720]]);
  p.manualTargets = { A: true, B: true };
  p.targetHours = { A: 0, B: 2, C: 20 };
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 0, B: 2, C: 1 });
  p.targetHours.B = 5;
  const r = allocateWeek(p, monday);
  assert.match(r.errors.join(" "), /manual goals exceed.*2h/);
  assert.equal(r.targetHours, null);
  assert.deepEqual(p.targetHours, { A: 0, B: 5, C: 20 });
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
  p.slots.push({ ...lock("A", 1, 780, 840), fixed: false });
  assert.deepEqual(boundsErrors(p, tuesday), []);
  a.deadlines.push(deadline(monday, 1));
  assert.match(boundsErrors(p, tuesday).join(" "), /2026-03-23/);
});

test("the recovered timetable bounds check still reports invalid limits and misplaced hours", () => {
  const p = plan([subject("A", { minHours: 2, maxHours: 2.5 })], [[0, 0, 180], [1, 0, 60]]);
  assert.match(boundsErrors(p, tuesday).join(" "), /below/);
  p.slots = [lock("A", 1, 0, 180)];
  assert.match(boundsErrors(p, tuesday).join(" "), /above/);
  p.subjects[0].minHours = 2.1;
  assert.match(allocateWeek(p, tuesday).errors.join(" "), /whole or half/);
});

test("bounds reserve minimums and redistribute capacity until every subject reaches its cap", () => {
  const subjects = [subject("A", { maxHours: 2 }), subject("B", { minHours: 1.5, maxHours: 3 }),
    subject("C", { maxHours: 3.5 })];
  const p = plan(subjects, [[0, 0, 600]]);
  const result = allocateWeek(p, monday, { weights: { A: 100, B: 0.5, C: 1 } });
  assert.deepEqual(result.targetHours, { A: 2, B: 3, C: 3.5 });
  assert.equal(result.totalTarget, 8.5);
  assert.equal(result.capacity, 10);
  subjects[1].minHours = 3.5;
  assert.match(allocateWeek(p, monday).errors.join(" "), /minimum exceeds the maximum/);
});

test("open deadline hours and locks reserve weekly capacity and report a combined shortfall", () => {
  const p = plan([
    subject("A", { deadlines: [deadline(monday, 1), deadline(wednesday, 1),
      deadline("2026-03-30", 5), { ...deadline(monday, 5), status: "completed" }] }),
    subject("B", { minHours: 1 }),
  ], [[0, 0, 180]], [lock("A", 0, 0, 60)]);
  assert.deepEqual(allocateWeek(p, monday).targetHours, { A: 2, B: 1 });
  p.subjects[1].minHours = 1.5;
  const result = allocateWeek(p, monday);
  assert.match(result.errors.join(" "), /exceed available study time by 0.5h/);
  assert.equal(result.totalTarget, null);
});

test("zero availability gives zero goals or an explicit error when time is required", () => {
  const p = plan([subject("A"), subject("B")], []);
  assert.deepEqual(allocateWeek(p, monday), {
    targetHours: { A: 0, B: 0 }, totalTarget: 0, capacity: 0, errors: [],
  });
  p.subjects[0].minHours = 0.5;
  assert.match(allocateWeek(p, monday).errors.join(" "), /exceed available study time by 0.5h/);
});

test("late and prior locks cannot replace remaining deadline hours in weekly goals", () => {
  const a = subject("A", { deadlines: [deadline(tuesday, 2), deadline(wednesday, 1)] });
  const p = plan([a, subject("B")], [[1, 0, 360]], [
    lock("A", 0, 0, 60), lock("A", 2, 0, 120),
  ]);
  assert.deepEqual(allocateWeek(p, tuesday, { weights: { A: 1, B: 100 } }).targetHours, { A: 5, B: 1 });
  a.maxHours = 4;
  assert.match(allocateWeek(p, tuesday).errors.join(" "), /maximum/);
});

test("explicit tier weights cannot bypass exam or study status eligibility", () => {
  const p = plan([subject("A", { examDate: monday }), subject("B", { studyStatus: "paused" }),
    subject("C")], [[0, 0, 180]]);
  assert.deepEqual(allocateWeek(p, monday, { weights: { A: 100, B: 200, C: 1 } }).targetHours,
    { A: 0, B: 0, C: 3 });
});

test("allocation explains conflicting locks and names both affected courses", () => {
  const p = plan([subject("Math"), subject("Physics")], [[0, 480, 720]],
    [lock("Math", 0, 480, 570), lock("Physics", 0, 540, 600)]);
  assert.match(allocateWeek(p, monday).errors[0], /Physics.*09:00–10:00 overlaps Math.*08:00–09:30/);
});
