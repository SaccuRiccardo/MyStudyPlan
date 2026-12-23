import test from "node:test";
import assert from "node:assert/strict";
import { forecastPhase, segmentWeeks } from "../src/lib/phaseGenerator.js";
import { daysBetween, priorityOf } from "../src/lib/priorityEngine.js";
import { dateKey, parseDate, shiftDate } from "../src/lib/time.js";

const monday = "2027-01-04";
const day = (offset) => dateKey(shiftDate(parseDate(monday), offset));
const due = (offset) => ({
  id: String(offset), name: "Project", date: day(offset),
  importance: "normal", status: "open",
});
const ranges = (segments) => segments.map(({ from, until }) => [
  daysBetween(monday, from), daysBetween(monday, until),
]);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} vs ${y}`);

test("forecast keeps overdue deadlines, resolves future items only after their due date", () => {
  const phase = {
    subjects: [{
      id: "A", deadlines: [due(-1), due(0), due(2), due(3), { ...due(1), status: "cancelled" }],
    }],
    slots: [{ id: "locked", fixed: true }],
  };
  const original = structuredClone(phase);
  const projection = forecastPhase(phase, monday, day(3));
  assert.deepEqual(projection.subjects[0].deadlines.map((d) => d.status),
    ["open", "completed", "completed", "open", "cancelled"]);
  projection.slots[0].fixed = false;
  assert.deepEqual(phase, original);
  assert.throws(() => forecastPhase(phase, monday, "bad"), RangeError);
});

test("stable or empty distributions form one inclusive phase, even through DST", () => {
  for (const subjects of [[], [{ id: "A", effort: 5 }], [{ id: "A", studyStatus: "paused", examDate: day(6) }]]) {
    const phases = segmentWeeks({ subjects }, day(3), day(368));
    assert.deepEqual(ranges(phases), [[3, 368]]);
    assert.ok(Object.values(phases[0].weights).every(Number.isFinite));
    if (subjects[0]?.studyStatus === "paused") assert.equal(phases[0].weights.A, 0);
  }
  assert.deepEqual(ranges(segmentWeeks({ subjects: [] }, day(6), day(6))), [[6, 6]]);
  for (const end of [day(-1), day(366), "2027-02-29", "bad"])
    assert.throws(() => segmentWeeks({ subjects: [] }, monday, end), RangeError);
});

test("deadline weeks with required work stand alone, other deadlines can merge", () => {
  const deadlines = [due(9), { ...due(18), requiredHours: 2 },
    { ...due(30), requiredHours: 1, status: "completed" }];
  const phase = { subjects: [{ id: "A", effort: 5, deadlines }] };
  const parts = segmentWeeks(phase, day(5), day(34));
  assert.deepEqual(ranges(parts), [[5, 13], [14, 20], [21, 34]]);
  assert.match(parts[1].reason, /Project/);
  const score = (d) => priorityOf(phase.subjects[0], day(d)).score;
  near(parts[0].weights.A, (2 * score(5) + 7 * score(7)) / 9);
  near(parts[1].weights.A, priorityOf({ effort: 5, deadlines: [due(18)] }, day(14)).score);
  near(parts[2].weights.A, 1.8);
});

test("simultaneous exams isolate a week without splitting a day or completing a subject", () => {
  const subjects = ["A", "B"].map((id) => ({ id, examDate: day(9), effort: 3 }));
  const parts = segmentWeeks({ subjects }, day(4), day(35));
  assert.deepEqual(ranges(parts), [[4, 6], [7, 13], [14, 35]]);
  assert.match(parts[1].reason, /A exam.*B exam/);
  assert.ok(parts[1].weights.A > 0);
  assert.deepEqual(parts[2].weights, { A: 0, B: 0 });
  assert.equal(subjects[0].studyStatus, undefined);
  const continued = { subjects: [{ ...subjects[0], continueAfterExam: true }] };
  assert.deepEqual(ranges(segmentWeeks(continued, monday, day(35))), [[0, 35]]);
});

test("DP matches exhaustive partitions including unequal first and last weeks", () => {
  const subjects = [{ id: "A", effort: 3, examDate: day(52) }, { id: "B", effort: 9 }];
  const parts = segmentWeeks({ subjects }, day(2), day(50));
  const weeks = [2, 7, 14, 21, 28, 35, 42, 49].map((offset) => {
    const [a, b] = subjects.map((s) => priorityOf(s, day(offset)).score);
    return { offset, days: offset === 2 ? 5 : offset === 49 ? 2 : 7, hours: 40 * a / (a + b) };
  });
  // With two always-eligible subjects the deviations are equal and opposite.
  function cost(cuts) {
    return cuts.reduce((total, from, i) => {
      const group = weeks.filter((w) => w.offset >= from && w.offset < (cuts[i + 1] ?? 51));
      const mean = group.reduce((sum, w) => sum + w.days * w.hours, 0) /
        group.reduce((sum, w) => sum + w.days, 0);
      return total + 4 + group.reduce((sum, w) => sum + 2 * w.days / 7 * (w.hours - mean) ** 2, 0);
    }, 0);
  }
  let best = Infinity;
  for (let mask = 0; mask < 128; mask++) {
    const cuts = [2, ...weeks.slice(1).filter((_, i) => mask & (1 << i)).map((w) => w.offset)];
    best = Math.min(best, cost(cuts));
  }
  near(cost(ranges(parts).map(([first]) => first)), best);
  assert.ok(parts.length > 1 && parts.length < weeks.length);
});

test("75-day example covers every date once and ends with only eligible subjects", () => {
  const phase = { subjects: [
    ["Lioy", 10, 60, 15], ["SVT", 9, 45], ["Valenza", 7, 30, 12],
    ["Laws", 5, 20, 8], ["Big Data", 4, 75], ["Video lectures", 2],
  ].map(([id, effort, exam, project]) => ({
    id, effort, examDate: exam ? day(exam) : "", deadlines: project ? [due(project)] : [],
  })) };
  const original = structuredClone(phase);
  const parts = segmentWeeks(phase, monday, day(74));
  assert.deepEqual(ranges(parts), [
    [0, 13], [14, 20], [21, 27], [28, 34], [35, 41],
    [42, 48], [49, 55], [56, 62], [63, 74],
  ]);
  assert.deepEqual(Object.keys(parts.at(-1).weights).filter((id) => parts.at(-1).weights[id] > 0),
    ["Big Data", "Video lectures"]);
  assert.deepEqual(parts, segmentWeeks(phase, monday, day(74)));
  assert.deepEqual(phase, original);
});
