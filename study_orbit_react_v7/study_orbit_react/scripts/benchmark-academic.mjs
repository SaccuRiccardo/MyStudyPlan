// Run from the app directory with node scripts/benchmark-academic.mjs.
// Pure synthetic fixtures. Timings are three-run medians after a warm-up.
import assert from "node:assert/strict";
import { asOf, week, cases } from "./timetable-fixtures.mjs";
import { optimiseTimetable } from "../src/lib/fillTimetable.js";
import { addDays, generate, collectionCoverage } from "../src/lib/collections.js";
import { recommendStudyPlan, recommendationSnapshot } from "../src/lib/recommendationEngine.js";
import { dateKey, mondayFor, parseDate, phaseForWeek } from "../src/lib/time.js";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";

const date = n => addDays(asOf, n);
const due = (name, day, requiredHours) => ({
  id: name, name, date: date(day), requiredHours, importance: "high", status: "open",
});
const full = [3, 2, 2], long = [3, 3, 2];
const input = week("Academic", [10, 10, 10, 10, 8], [full, long, full, long, full, long, [3]]);
input.availability.name = "Spring";
input.subjects = ["Analysis", "Physics", "Systems", "Statistics", "Ethics"].map((name, i) => ({
  name, id: String(i), effort: [10, 9, 7, 5, 3][i], preferredDay: [0, 1, 2, 3, 4][i],
  examDate: [date(23), date(31), date(39), date(68), ""][i],
  deadlines: [[], [due("Lab", 4, 5), due("Report", 17, 12)],
    [due("Design", 6, 4), due("Project", 32, 18)], [], []][i],
}));
input.slots = [1, 3, 4].map((day, i) => {
  const { start, end } = input.availability.windows.find(w => w.id === day + "-2");
  return { id: ["Lab A", "Lab B", "Lock"][i], day, start, end,
    subjectId: ["1", "2", "0"][i], fixed: true, protected: i < 2 };
});
input.preferredDailySubjects = 2;
const before = structuredClone(input);
const previous = recommendationSnapshot(input, asOf);
const rec = recommendStudyPlan(input, { asOf });
const academic = { ...input, targetHours: rec.allocation.targetHours };
const updated = structuredClone(academic);
for (const s of updated.subjects)
  for (const d of s.deadlines) if (d.date < date(7)) d.status = "completed";
const next = recommendStudyPlan(updated, { asOf: date(7), previous, includeTimetable: true });
console.log("Weekly recommendations", academic.targetHours, next.allocation.targetHours);
const sum = (items, fn) => items.reduce((n, item) => n + fn(item), 0);
const round = value => +value.toFixed(4);
function measure(run) {
  const expected = run();
  const times = Array.from({ length: 3 }, () => {
    const start = performance.now();
    const actual = run();
    const elapsed = performance.now() - start;
    assert.deepEqual(actual, expected);
    return elapsed;
  });
  return { value: expected, ms: +times.sort((a, b) => a - b)[1].toFixed(1) };
}
function metrics(e) {
  const days = e.days.filter(d => d.blocks);
  const mean = fn => round(sum(days, fn) / (days.length || 1));
  return {
    hard: e.violations.length, mandatory: e.mandatoryViolationMinutes, missing: e.unallocatedMinutes,
    onTime: e.onTimeMinutes, scheduled: e.scheduledMinutes, productive: e.productiveMinutes,
    daily: mean(d => d.distinctSubjects), aboveTwo: days.filter(d => d.distinctSubjects > 2).length,
    switches: sum(days, d => d.transitions), shortBlocks: sum(days, d => d.shortBlocks),
    imbalance: round(e.components.imbalance.normalized),
  };
}
const profiles = {
  defaults: {}, reduced: { overhead: 0.1 }, workload: { consecutive: 0.24, imbalance: 0.18 },
  continuity: { switching: 0.16, diversity: 0.24 },
  structured: { overhead: 0.4, short: 0.2, imbalance: 0.12, diversity: 0.2, switching: 0.08 },
  balanced: { overhead: 0.25, imbalance: 0.12, consecutive: 0.16, switching: 0.08 },
};
const light = week("Control", [3], [[3], [], [], [3]]);
light.subjects[0].effort = 2;
const results = [];
for (const p of [...cases, academic, light]) {
  for (const [profile, preferenceWeights] of Object.entries(profiles)) {
    if (profile !== "defaults" && ![academic, light, cases[2]].includes(p)) continue;
    const { value: { slots, evaluation: e, evaluations }, ms } =
      measure(() => optimiseTimetable(p, { asOf, preferenceWeights }));
    assert.ok(e.valid);
    assert.equal(e.unallocatedMinutes, p === cases[5] ? 540 : 0);
    assert.equal(e.mandatoryViolationMinutes, p === cases[5] ? 120 : 0);
    if (p === academic) assert.equal(e.onTimeMinutes, 540);
    for (const s of p.slots) if (s.fixed) assert.deepEqual(slots.find(t => t.id === s.id), s);
    results.push({ name: p.name, profile, ms, evaluations, ...metrics(e) });
    if (p === academic || p === light || p === cases[2]) {
      const effort = id => p.subjects.find(s => s.id === id).effort;
      const heavyPairs = slots.filter((s, i) => i && s.day === slots[i-1].day &&
        Math.min(effort(s.subjectId), effort(slots[i-1].subjectId)) >= 8).length;
      console.log(p.name, profile, JSON.stringify({
        raw: Object.fromEntries(Object.entries(e.components).map(([k, c]) => [k, round(c.normalized)])),
        days: e.subjects.map(s => s.distribution.distinctDays), heavyPairs,
        blocks: e.days.map(d => slots.filter(s => s.day === d.day)
          .map(s => s.subjectId + "/" + (s.end - s.start)).join(" ")),
      }));
    }
  }
}
console.table(results);
console.log("Second week", next.candidate.evaluations, metrics(next.candidate.candidateEvaluation));
assert.equal(next.candidate.status, "complete");

// Collections copy availability, not sessions. Reserve the same six hours
// as unavailable for both searches and exclude them from projected credit.
const availability = { ...input.availability, windows: [...input.availability.windows,
  ...input.slots.map(({ id, day, start, end }) => ({ id, day, start, end, kind: "unavailable" }))] };
for (const [weeks, minimum] of [[6, 7], [12, 7], [12, 14]]) {
  const config = { name: "Study", start: asOf, end: date(weeks * 7 - 1), minimum,
    subjects: input.subjects, changes: [], availability };
  const { value: phases, ms } = measure(() => generate(config));
  const cache = new Map();
  const original = generate(config, undefined, cache);
  assert.deepEqual(original, phases);
  // Replay the exact pre-placement inputs (including residual demand,
  // prorated bounds and eligibility) rather than the saved subject metadata.
  const inputs = original.map(p => {
    const [key, result] = [...cache].find(([, v]) => v.slots === p.slots);
    const [phase, asOf, weights] = JSON.parse(key);
    return { phase, options: { asOf, weights, recurring: true }, result };
  });
  console.log({ weeks, minimum, generationMs: ms });
  for (const budget of [48, 192, undefined]) {
    const { value, ms } = measure(() => inputs.map(({ phase, options }) =>
      optimiseTimetable(phase, { ...options, maxEvaluations: budget })));
    if (budget === 48) assert.deepEqual(value, inputs.map(x => x.result));
    const plans = phases.map((p, i) => ({ ...p, slots: value[i].slots, id: String(i), collection: { id: "c" } }));
    const rows = collectionCoverage(plans.at(-1), plans);
    const occurrences = plans.flatMap(p => {
      const weeks = [];
      for (let day = dateKey(mondayFor(parseDate(p.period.from))); day <= p.period.until; day = addDays(day, 7)) {
        const part = phaseForWeek(p, parseDate(day));
        weeks.push(createScheduleEvaluator(part, day, { recurring: true })(part.slots));
      }
      return weeks;
    });
    const days = occurrences.flatMap(e => e.days.filter(d => d.blocks));
    assert.ok(occurrences.every(e => e.valid));
    assert.equal(sum(days, d => d.scheduledMinutes), weeks * 42 * 60);
    assert.equal(sum(rows, d => d.onTime), 39 * 60);
    assert.ok(value.every(r => r.status === "complete"));
    const total = field => sum(value, r => r.evaluation[field]);
    console.log(JSON.stringify({ budget: budget ?? "standalone", ms, evaluations: sum(value, r => r.evaluations),
      hard: sum(occurrences, e => e.violations.length), missingPerTemplateSum: total("unallocatedMinutes"),
      mandatoryPerTemplateSum: total("mandatoryViolationMinutes"), onTime: sum(rows, d => d.onTime),
      shortfall: sum(rows, d => d.missing), scheduled: sum(days, d => d.scheduledMinutes),
      productive: sum(days, d => d.productiveMinutes), daily: round(sum(days, d => d.distinctSubjects) / days.length),
      aboveTwo: days.filter(d => d.distinctSubjects > 2).length, switches: sum(days, d => d.transitions),
      short: sum(days, d => d.shortBlocks),
      meanTemplateImbalance: round(sum(value, r => r.evaluation.components.imbalance.normalized) / value.length),
    }));
    if (budget === 48) console.table(plans.map((p, i) => ({ from: p.period.from, until: p.period.until,
      goals: Object.values(p.targetHours).join("/"), warnings: p.period.warnings.join(", "),
      ...metrics(value[i].evaluation) })));
  }
}
assert.deepEqual(input, before);
