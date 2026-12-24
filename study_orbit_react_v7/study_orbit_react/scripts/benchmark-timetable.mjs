// Run from the app directory. Optionally pass the app directory of a second
// checkout (e.g. d880286) to score that Fill implementation on the same inputs.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";

import { asOf, week, cases } from "./timetable-fixtures.mjs";
const [gaps, exams, tight, heavy, saved, impossible] = cases;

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
