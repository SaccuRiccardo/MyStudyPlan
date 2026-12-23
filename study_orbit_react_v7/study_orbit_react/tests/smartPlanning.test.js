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
