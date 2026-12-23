import test from "node:test";
import assert from "node:assert/strict";
import { freshPhase, normalizeState } from "../src/lib/planner.js";
import { suggestForAvailability } from "../src/lib/flexiblePlanner.js";
import { migrateExport } from "../src/lib/legacy.js";
import { validateState } from "../server/storage.js";

function sample() {
  const phase = {
    ...freshPhase(), smartPlanning: true, name: "Winter",
    subjects: [
      { id: "law", name: "Law", tier: "B", effort: 5, examDate: "2027-01-13",
        deadlines: [{id:"p", name:"Project", date:"2027-01-10", status:"open", importance:"high"}] },
      { id: "net", name: "Networks", tier: "SS", effort: 7 },
    ],
    availability: { name: "Week", windows: Array.from({length:5}, (_,day) =>
      ({id:String(day), day, start:540, end:720, kind:"study"})) },
    targetHours: { law: 3, net: 5 },
  };
  return normalizeState({ phases:[phase] });
}

test("a near exam changes a suggestion without changing saved goals or slots", () => {
  const phase = sample().phases[0];
  const before = structuredClone(phase);
  const early = suggestForAvailability(phase, "2026-10-05");
  const late = suggestForAvailability(phase, "2027-01-04");
  assert.ok(early.targetHours.law < early.targetHours.net);
  assert.ok(late.targetHours.law > late.targetHours.net);
  assert.equal(suggestForAvailability(phase, "2027-01-18").targetHours.law, 0);
  assert.deepEqual(phase, before);
});

test("phase-specific effort and deadlines round-trip through local storage and imports", () => {
  const data = sample();
  const copy = normalizeState(migrateExport(JSON.parse(JSON.stringify(validateState(data)))));
  assert.deepEqual(copy.phases, data.phases);
  for (const bad of [{effort:11}, {deadlines:{}}, {examDate:"2027-02-29"}]) {
    const malformed = structuredClone(data);
    Object.assign(malformed.phases[0].subjects[0], bad);
    assert.throws(() => validateState(malformed));
    assert.throws(() => migrateExport(malformed));
  }
});

test("an approaching intermediate deadline boosts the weekly suggestion on its own", () => {
  const phase = sample().phases[0];
  const [law, networks] = phase.subjects;
  delete law.examDate;
  networks.effort = law.effort;
  const early = suggestForAvailability(phase, "2026-10-05");
  const near = suggestForAvailability(phase, "2027-01-08");
  assert.deepEqual(early.targetHours, { law: 7.5, net: 7.5 });
  assert.ok(near.targetHours.law > near.targetHours.net);
  assert.equal(near.totalTarget, 15);
});

test("saved manual targets and limits survive storage and apply only to a successful draft suggestion", () => {
  const saved = sample();
  const phase = saved.phases[0];
  phase.manualTargets = { law: true };
  phase.subjects[1].maxHours = 9;
  const restored = normalizeState(migrateExport(JSON.parse(JSON.stringify(validateState(saved))))).phases[0];
  assert.deepEqual(restored.manualTargets, { law: true });
  assert.equal(restored.subjects[1].maxHours, 9);
  const draft = suggestForAvailability(restored, "2027-01-08");
  assert.deepEqual(draft.targetHours, { law: 3, net: 9 });
  assert.deepEqual(draft.slots, restored.slots);
  assert.deepEqual(restored.targetHours, { law: 3, net: 5 });

  restored.subjects[1].minHours = 4;
  restored.availability.windows = [];
  const infeasible = suggestForAvailability(restored, "2027-01-08");
  assert.match(infeasible.allocationErrors.join(" "), /exceed available study time/);
  assert.deepEqual(infeasible.targetHours, { law: 3, net: 5 });
  assert.deepEqual(infeasible.slots, restored.slots);
});
