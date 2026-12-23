// Run from the app directory. Optionally pass the app directory of a second
// checkout (e.g. d880286) to score that Fill implementation on the same inputs.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";

const asOf = "2026-03-23";
const due = (date, requiredHours) => ({ status: "open", date, requiredHours, importance: "high" });
function week(name, hours, periods, slots = []) {
  const subjects = hours.map((_, i) => ({
    id: String(i), effort: [10, 4, 8, 2, 6, 9, 3, 5][i],
  }));
  const windows = periods.flatMap((lengths, day) => {
    let cursor = 420;
    return lengths.map((hours, i) => {
      const start = cursor, end = start + hours * 60;
      cursor = end + 45;
      return { id: day + "-" + i, kind: "study", day, start, end };
    });
  });
  return { name, subjects, targetHours: { ...hours }, availability: { windows }, slots };
}

const gaps = week("20h gaps", [12, 5, 3], [[2, 1, 2], [], [2, 2], [1, 2, 1], [], [2, 2], [1, 2]]);
const exams = week("35h exams", [10, 8, 7, 6, 4], [[4, 3], [6], [3, 4], [], [7], [5], [3]]);
exams.subjects[0].examDate = "2026-03-26";
exams.subjects[1].examDate = "2026-03-28";
exams.subjects[2].deadlines = [due(asOf, 2), due("2026-03-25", 3)];
exams.subjects[4].deadlines = [due("2026-03-24", 2)];
const tight = week("46h tight", [11, 9, 8, 5, 4, 4, 3, 2],
  [[3, 2, 2], [4, 4], [2, 3, 2], [4, 3], [3, 2, 4], [3, 5]], [
    { id: "lock", day: 0, start: 450, end: 540, subjectId: "2", fixed: true },
    { id: "manual", day: 2, start: 420, end: 510, subjectId: "0" },
  ]);
tight.subjects[6].deadlines = [due(asOf, 2)];
const heavy = week("60h full", [13, 11, 10, 8, 6, 5, 4, 3], Array(6).fill([3, 4, 3]));
const saved = week("20h saved", [8, 7, 5], Array(5).fill([3, 3]),
  [0, 1, 2, 0, 1, 2, 0, 1].map((subject, i) => ({
    id: "accepted-" + i, generated: true, day: Math.floor(i / 2),
    start: i % 2 ? 645 : 420, end: (i % 2 ? 645 : 420) + [3, 3, 3, 2, 2, 2, 3, 2][i] * 60,
    subjectId: String(subject),
  })));
const impossible = week("35h infeasible", [11, 9, 7, 5, 3], [[2], [6], [4, 3], [], [6], [5]]);
impossible.subjects[2].deadlines = [due(asOf, 4)];
impossible.subjects[3].minHours = 4;
const cases = [gaps, exams, tight, heavy, saved, impossible];

function metrics(result) {
  const active = result.days.filter(d => d.blocks);
  const mean = active.reduce((n, d) => n + d.distinctSubjects, 0) / active.length;
  return {
    hard: result.violations.length, mandatory: result.mandatoryViolationMinutes,
    missing: result.unallocatedMinutes, onTime: result.onTimeMinutes, excess: result.excessMinutes,
    quality: +result.quality.toFixed(5), diversity: +mean.toFixed(2),
    switches: active.reduce((n, d) => n + d.transitions, 0),
    imbalance: +result.components.imbalance.normalized.toFixed(3), overhead: result.overheadMinutes,
  };
}

for (const root of [...process.argv.slice(2), "."]) {
  const { adaptToAvailability } = await import(pathToFileURL(resolve(root, "src/lib/flexiblePlanner.js")));
  console.log(root);
  console.table(cases.map(input => {
    let slots;
    const timings = Array.from({ length: 3 }, () => {
      const start = performance.now();
      const result = adaptToAvailability(input, { asOf });
      const ms = performance.now() - start;
      if (slots) assert.deepEqual(result.slots, slots);
      slots = result.slots;
      return ms;
    });
    const medianMs = Math.round(timings.sort((a, b) => a - b)[1]);
    const result = createScheduleEvaluator(input, asOf)(slots);
    if (root === ".") {
      assert.equal(result.valid, true);
      assert.equal(result.mandatoryViolationMinutes, input === impossible ? 120 : 0);
      assert.equal(result.unallocatedMinutes, input === impossible ? 540 : 0);
      assert.equal(result.excessMinutes, 0);
    }
    return { name: input.name, ...metrics(result), medianMs };
  }));
}

// Cross-score the same schedules. Quality is comparable within each
// evaluation column, as the normalising weight sum changes across columns.
const { adaptToAvailability } = await import("../src/lib/flexiblePlanner.js");
const light = week("3h control", [3], [[3], [], [], [3]]);
light.subjects[0].effort = 2;
const profiles = {
  defaults: {}, lighter: { overhead: 0.1 },
  balanced: { overhead: 0.1, imbalance: 0.12, switching: 0.08 },
};
console.log("Preference sensitivity");
console.table([light, gaps, exams, tight, heavy, saved].flatMap(input =>
  Object.entries(profiles).map(([profile, preferenceWeights]) => {
    const { slots } = adaptToAvailability(input, { asOf, preferenceWeights });
    const results = Object.entries(profiles).map(([name, weights]) =>
      [name, createScheduleEvaluator(input, asOf, { preferenceWeights: weights })(slots)]);
    const { hard, mandatory, missing, excess, overhead, imbalance, switches, diversity } = metrics(results[0][1]);
    return { name: input.name, profile, hard, mandatory, missing, excess, overhead, imbalance, switches, diversity,
      ...Object.fromEntries(results.map(([name, r]) => [name, +r.quality.toFixed(5)])) };
  })));
