import test from "node:test";
import assert from "node:assert/strict";
import {
  daysBetween,
  effortOf,
  priorityErrors,
  priorityOf,
} from "../src/lib/priorityEngine.js";

const today = "2026-03-20";
const project = {
  id: "project",
  name: "Course project",
  date: "2026-03-25",
  importance: "normal",
  status: "open",
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test("date differences use civil days even across DST, year and leap boundaries", () => {
  assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2);
  assert.equal(daysBetween("2026-10-26", "2026-10-24"), -2);
  assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2);
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.ok(Number.isNaN(daysBetween(today, "2026-02-29")));
  assert.throws(() => priorityOf({}, "2026-04-31"), RangeError);
});

test("v7 phase subjects have defaults without modifying stored tiers", () => {
  const subjects = ["B", "A", "S", "SS"].map((tier) => Object.freeze({ tier }));
  assert.deepEqual(priorityErrors({ subjects }), []);
  assert.deepEqual(subjects.map(effortOf), [2, 5, 8, 10]);
  assert.equal(effortOf({ tier: "B", effort: 10 }), 10);
  assert.equal(priorityOf({ effort: 1 }, today).score, 1);
  near(priorityOf({ effort: 10, examDate: "" }, today).score, 2.8);
});

test("exam contribution doubles every ten days with increasing daily increments", () => {
  const subject = { effort: 5, examDate: "2026-04-09" };
  const at = (date) => priorityOf(subject, date).urgency;
  near(at(today), 0.75);
  near(at("2026-03-30"), 1.5);
  near(at("2026-04-09"), 3);
  assert.ok(at("2026-04-08") - at("2026-04-07") > at("2026-03-21") - at(today));
  near(priorityOf(subject, today).score, 1.8 + 0.75);
});

test("exam cutoff does not complete an objective or transfer its bonus to past dates", () => {
  const s = Object.freeze({ effort: 5, examDate: today, studyStatus: "active" });
  for (const date of [today, "2026-03-21"]) {
    assert.equal(priorityOf(s, date).eligible, false);
    assert.equal(priorityOf(s, date).score, 0);
  }
  assert.equal(priorityOf({ ...s, examDate: "2026-04-01" }, today).eligible, true);
  const continued = { ...s, continueAfterExam: true };
  assert.equal(priorityOf(continued, today).eligible, true);
  near(priorityOf(continued, "2026-03-21").score, 1.8);
  for (const studyStatus of ["paused", "excluded", "completed"]) {
    const p = priorityOf({ ...continued, studyStatus, deadlines: [project] }, today);
    assert.equal(p.eligible, false);
    assert.equal(p.score, 0);
  }
});

test("open deadlines combine by bounded complement, including overdue items", () => {
  const calc = (...deadlines) => priorityOf({ effort: 3, deadlines }, today);
  near(calc(project).boost, 0.7);
  near(calc({ ...project, importance: undefined }).boost, 0.7);
  const due = { ...project, id: "due", importance: "low", date: today };
  near(calc(project, due).boost, 2 * (1 - 0.65 * 0.6));
  assert.equal(calc(due).overdue, false);
  const late = { ...project, date: "2025-01-03" };
  assert.equal(calc(late).overdue, true);
  near(calc(late).boost, 1.4);
  assert.equal(calc({ ...due, importance: "high" }, late).boost, 2);
  assert.ok(calc(...Array(1000).fill(project)).boost <= 2);
  for (const status of ["completed", "cancelled"]) {
    const p = calc({ ...late, status });
    assert.equal(p.overdue, false);
    assert.equal(p.boost, 0);
    assert.equal(p.score, p.base);
  }
  assert.ok(calc({ ...project, date: "2027-03-20" }).boost > 0);
  assert.equal(calc({ ...project, date: "" }).boost, 0);
});

test("validation rejects bad optional metadata and duplicate deadlines", () => {
  const errors = (subject) => priorityErrors({ subjects: [{ name: "Laws", ...subject }] });
  assert.deepEqual(errors({ effort: 2, examDate: "", deadlines: [{ ...project, requiredHours: 1.5 }] }), []);
  for (const bad of [
    { effort: 0 }, { effort: 4.1 }, { effort: 11 }, { effort: "6" },
    { examDate: "2026-04-31" }, { examDate: "2026-01-01T22:00Z" },
    { studyStatus: "expired" }, { continueAfterExam: "true" },
    { deadlines: null }, { deadlines: [null] }, { deadlines: [project, project] },
  ]) assert.ok(errors(bad).length > 0);
  for (const bad of [
    { id: "" }, { name: " " }, { date: "2026-02-29" }, { date: "" },
    { importance: "toString" }, { status: "deleted" }, { requiredHours: -1 },
    { requiredHours: 1.2 }, { requiredHours: "3" }, { requiredHours: Infinity },
  ]) assert.ok(errors({ deadlines: [{ ...project, ...bad }] }).length > 0);
});
