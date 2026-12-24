import test from "node:test";
import assert from "node:assert/strict";
import {
  generate,
  propose,
  addDays,
  approveCollection,
  collectionCoverage,
} from "../src/lib/collections.js";
import { normalizeState } from "../src/lib/planner.js";
import { getSchedulePosition, parseDate } from "../src/lib/time.js";
import { validateState } from "../server/storage.js";
const start = "2026-03-02";
const date = (n) => addDays(start, n);
const availability = {
  name: "Morning",
  windows: Array.from({ length: 7 }, (_, day) => ({
    day,
    id: String(day),
    kind: "study",
    start: 540,
    end: 660,
  })),
};
const subject = (id, examDate = "") => ({
  id,
  name: id,
  examDate,
  tier: "A",
  color: "#112233",
});
const config = (weeks = 4) => ({
  name: "Spring",
  start,
  end: date(weeks * 7 - 1),
  subjects: [subject("Math"), subject("Art")],
  minimum: 7,
  availability,
  changes: [],
});
const due = (day, hours) => ({
  id: "lab",
  name: "Lab",
  status: "open",
  importance: "high",
  date: date(day),
  requiredHours: hours,
});

for (const weeks of [2, 4, 6, 12])
  test(
    weeks + " weeks: stable priorities, no extra cuts, deterministic",
    () => {
      const c = config(weeks);
      c.subjects[0].examDate = date(500);
      const phases = generate(c);
      assert.equal(phases.length, 1);
      assert.deepEqual(generate(c), phases);
      assert.equal(phases[0].period.until, c.end);
      assert.equal(
        Object.values(phases[0].period.totals).reduce((a, b) => a + b),
        weeks * 14,
      );
    },
  );
test("coincident exams, deadline between exams, retention and minimum exceptions", () => {
  const c = config();
  c.minimum = 14;
  c.subjects = [
    { ...subject("Math", date(3)), minHours: 4 },
    {
      ...subject("Art", date(3)),
      continueAfterExam: true,
      deadlines: [due(5, 2)],
    },
    subject("Logic", date(11)),
    subject("Other"),
  ];
  const before = structuredClone(c);
  const phases = generate(c);
  assert.deepEqual(
    phases.map((p) => p.period.from),
    [start, date(3), date(6), date(11)],
  );
  for (const [i, p] of phases.entries()) {
    if (i) assert.equal(addDays(phases[i - 1].period.until, 1), p.period.from);
    if (i) assert.equal(p.period.totals.Math, 0);
    assert.ok(p.period.totals.Art > 0);
    assert.equal(p.subjects[1].deadlines[0].status, "open");
  }
  assert.equal(phases.at(-1).period.totals.Logic, 0);
  assert.deepEqual(c, before);
});
test("short phase across Sunday and reduced availability, no out-of-range events", () => {
  const c = config();
  c.start = date(5);
  c.changes = [
    {
      date: date(8),
      availability: {
        ...availability,
        windows: availability.windows.slice(0, 2),
      },
    },
  ];
  const [a, b] = generate(c);
  assert.equal(a.totalTarget, 6);
  assert.equal(b.totalTarget, 4);
  assert.deepEqual([...new Set(a.slots.map((s) => s.day))].sort(), [0, 5, 6]);
  assert.equal(
    getSchedulePosition(a, parseDate(date(6))).events.length,
    a.slots.length,
  );
});
test("late-week requirement, infeasible work and no credit after cutoff", () => {
  const c = config(2);
  c.subjects[0].deadlines = [due(13, 22)];
  c.minimum = 14;
  assert.ok(generate(c)[0].period.totals.Math >= 22);
  c.subjects[0].deadlines = [due(1, 30)];
  const [p, q] = generate(c);
  assert.ok(p.period.warnings.some((w) => w.includes("short by")));
  assert.equal(q.period.from, date(2));
  assert.equal(q.subjects[0].deadlines[0].status, "open");
});
test("draft edits, cache, explicit approval, independent legacy phase and reload", () => {
  const c = config();
  const old = {
    id: "legacy",
    name: "Old",
    subjects: c.subjects,
    slots: [
      {
        id: "manual",
        day: 2,
        subjectId: "Art",
        start: 500,
        end: 560,
        fixed: true,
      },
    ],
    targetHours: { Art: 1, Math: 0 },
  };
  const state = normalizeState({
    version: 6,
    phase: old.id,
    phases: [old],
    blocks: { history: { done: true } },
  });
  const before = structuredClone(state);
  const rows = propose(c);
  const cache = new Map();
  rows.push({ name: "Revision", from: date(10), reason: "Split" });
  const draft = generate(c, rows, cache);
  assert.equal(draft[0].period.until, date(9));
  rows[1].name = "Final";
  generate(c, rows, cache);
  assert.equal(cache.size, 2);
  rows.pop();
  assert.equal(generate(c, rows).length, 1);
  assert.deepEqual(state, before);
  approveCollection(state, c.name, draft, "spring");
  validateState(state);
  const invalid = structuredClone(state);
  invalid.phases[1].period.until = date(-1);
  assert.throws(() => validateState(invalid), /date range/);
  const loaded = normalizeState(JSON.parse(JSON.stringify(state)));
  assert.equal(loaded.phase, old.id);
  assert.deepEqual(loaded.phases[0], before.phases[0]);
  assert.deepEqual(loaded.blocks, before.blocks);
  assert.equal(loaded.phases[2].collection.name, c.name);
  assert.equal(loaded.phases[2].name, "Revision");
});

test("material shifts respect the minimum and edits cannot erase lifecycle cutoffs", () => {
  const c = config(12);
  c.availability = {
    name: "Extended",
    windows: availability.windows.map((w) => ({ ...w, end: 960 })),
  };
  c.minimum = 14;
  c.subjects[0].examDate = date(80);
  const rows = propose(c);
  assert.ok(rows.some((row) => !row.fixed));
  for (const [i, row] of rows.entries()) {
    if (!row.fixed)
      assert.ok(
        addDays(rows[i - 1].from, 14) <= row.from &&
          addDays(row.from, 14) <= rows[i + 1].from,
      );
  }
  assert.throws(() => generate(c, rows.slice(0, -1)), /Keep exam/);
  assert.throws(() => generate(c, Array(65).fill(rows[0])), /64 phases/);
});
test("overlapping deadline demand never counts one session twice or marks an exam passed", () => {
  const c = config(2);
  c.subjects = [
    {
      ...subject("Science", date(2)),
      deadlines: [due(1, 4), { ...due(1, 3), id: "paper", name: "Paper" }],
    },
  ];
  const [before, after] = generate(c);
  assert.equal(before.period.totals.Science, 4);
  assert.ok(before.period.warnings.some((w) => w.includes("Paper: 3h short")));
  assert.equal(after.slots.length, 0);
  assert.equal(after.subjects[0].studyStatus, undefined);
});

test("Sunday overnight study survives a weekly grid boundary but ends at the phase boundary", () => {
  const c = config(2);
  c.availability = { ...availability, windows: [{ id: "night", day: 6, start: 1380, end: 1500, kind: "study" }] };
  const [p] = generate(c);
  assert.equal(p.slots.reduce((sum, s) => sum + s.end - s.start, 0), 120);
  c.end = date(6);
  assert.equal(generate(c)[0].totalTarget, 1);
});

test("live coverage follows earlier edits, not stored totals, and credits each minute once", () => {
  const c = config(2);
  c.subjects = [{ ...subject("Math"), deadlines: [
    due(6, 12), { ...due(13, 16), id: "paper", name: "Paper" },
  ] }];
  const state = { phases: [] };
  approveCollection(state, c.name, generate(c), "spring");
  const [a, b] = state.phases;
  const coverage = () => collectionCoverage(b, state.phases);
  assert.deepEqual(coverage().map(d => d.missing), [0, 0]);
  a.slots = [];
  const snapshot = structuredClone(state);
  assert.deepEqual(coverage().map(d => d.missing), [720, 120]);
  assert.deepEqual(collectionCoverage({ ...b, slots: [] }, state.phases).map(d => d.onTime), [0, 0]);
  assert.deepEqual(state, snapshot);
  b.subjects[0].deadlines[0].status = "completed";
  assert.equal(coverage().length, 1);
  assert.equal(coverage()[0].changed, true);
  b.subjects[0].deadlines.pop();
  assert.deepEqual(coverage(), []);
});

test("year boundary and overnight credits use complete civil days", () => {
  const phase = {
    id: "p", collection: { id: "winter" },
    period: { from: "2026-12-31", until: "2027-01-02" },
    subjects: [{ ...subject("Math"), deadlines: [
      { ...due(0, 1), date: "2026-12-31" },
      { ...due(0, 2), date: "2027-01-01", id: "paper" },
    ] }],
    slots: [{ day: 3, start: 1380, end: 1500, subjectId: "Math" }],
  };
  assert.deepEqual(collectionCoverage(phase, [phase]).map(d => d.onTime), [0, 120]);
});
