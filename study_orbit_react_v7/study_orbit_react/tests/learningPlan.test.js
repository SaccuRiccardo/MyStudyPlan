import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { comparePlans, semester, meeting, task, date, from, until } from "../scripts/benchmark-learning.mjs";
import { planLearning } from "../src/lib/learningPlan.js";
import { activityEffort, lectureError, learningTasks } from "../src/lib/lectures.js";
import { learningSettings } from "../src/lib/learningPolicy.js";
import { createDatedSchedule, weekWorkload } from "../src/lib/datedSchedule.js";
import { saveJournalEntry, journalValidationError } from "../src/lib/studyJournal.js";
import { calendarShortfalls } from "../src/lib/calendarReview.js";
import { optimiseTimetable } from "../src/lib/fillTimetable.js";
import { normalizeState } from "../src/lib/planner.js";
import { migrateExport } from "../src/lib/legacy.js";
import { validateState } from "../server/storage.js";
import { parseDate, blockKey } from "../src/lib/time.js";

const range = { from, until };
function one(extra = {}) {
  const { phase } = semester();
  const subject = { ...phase.subjects[0] };
  delete subject.examDate;
  delete phase.learningPolicy;
  return { ...phase, subjects: [subject], lectures: [], targetHours: { a: 0 }, ...extra };
}
const plan = (phase, options = {}) => planLearning(phase, undefined, { ...range, ...options });
const activities = result => result.additions.map(row => row.task.activity);
const history = (day, feedback, extra = {}) => {
  const state = {};
  saveJournalEntry(state, { id: "history", phaseId: "semester", subjectId: "a", date: date(day), ...extra },
    { done: true, feedback });
  return state.journal;
};

test("synthetic weekly comparison with Independent Study keeps feasibility separate from workload fit", () => {
  for (const backlog of [0, 35]) {
    const { learning, baseline, baselineValid } = comparePlans(backlog);
    assert.ok(baselineValid);
    for (const result of [baseline, learning]) {
      assert.equal(result.violations, 0);
      assert.equal(result.holiday, 0);
      assert.equal(result.shortfall, 0);
      assert.equal(result.subjects, 5);
    }
    assert.equal(learning.overLimitDays, 0);
    assert.ok(learning.heavy <= 60 && learning.light > 0 && learning.lectureFree > 0);
    assert.ok(learning.peak < baseline.peak && baseline.overLimitDays > 0);
    assert.ok(learning.studyMinutes < baseline.studyMinutes);
  }
});

test("bounded planning is reproducible and explains every activity without applying any", () => {
  const { phase, calendar, options } = semester(120);
  const old = structuredClone({ phase, calendar, options });
  const start = performance.now();
  const result = planLearning(phase, calendar, options);
  assert.ok(performance.now() - start < 3000, "backlog preview took over 3 seconds");
  assert.deepEqual(result, planLearning(phase, calendar, options));
  assert.deepEqual(old, { phase, calendar, options });
  assert.ok(result.deferred.length > 50);
  for (const row of result.additions) {
    assert.match(row.why, /preferred .* effort-minutes/);
    assert.ok(row.why.includes("adds " + row.task.minutes + " × " + activityEffort(phase, row.task)));
    const task = result.draft.placements.find(p => p.id === row.task.id);
    assert.equal(task.reason, row.why);
  }
});

test("orientation, active reconstruction, spaced recall and correction respect actual class timing and the configured gap", () => {
  const phase = one({ lectures: [meeting("Class", 0, 600, 660, { before: 30, after: 15 })],
    learningPolicy: { gap: 2, recovery: 12, preview: 17 } });
  const result = plan(phase);
  assert.deepEqual(activities(result).sort(), ["consolidation", "preparation", "retrieval", "retrieval"]);
  const intro = result.additions.find(a => a.task.activity === "preparation");
  assert.equal(intro.end, 558);
  const check = result.additions.find(a => a.task.activity === "consolidation");
  assert.equal(check.start, 687);
  assert.match(check.why, /Close the notes/);
  assert.doesNotMatch(check.why, /Attendance marked/);
  assert.deepEqual(result.additions.filter(a => a.task.activity === "retrieval").map(a => a.date), [date(2), date(4)]);
  assert.deepEqual(plan(result.draft).additions, []);
  const moved = structuredClone(result.draft);
  moved.placements.find(p => p.id === check.task.id).date = date(1);
  assert.ok(createDatedSchedule(moved).day(parseDate(date(2))).sessions[0].calendarConflict);
});

test("past classes need actual evidence, a change to recording requires viewing first and cancellation suspends the chain", () => {
  const phase = one({ lectures: [meeting("Session", -1, 540, 600)] });
  assert.deepEqual(plan(phase).additions, []);
  const journal = history(-1, { gap: "open" }, { activity: "lecture", occurrenceId: "Session@" + date(-1) });
  const seen = plan(phase, { journal });
  assert.match(seen.additions[0].why, /Attendance marked complete/);
  assert.match(seen.additions[0].why, /unresolved concepts/);
  phase.lectures[0].mode = "recording";
  const result = plan(phase);
  const [watch, check] = result.additions;
  assert.equal(watch.task.activity, "recording");
  assert.ok(check.start >= watch.end + 10);
  assert.equal(lectureError(result.draft), null);
  result.draft.lectures[0].changes = [{ original: date(-1), date: date(-1), start: 540, end: 600, cancelled: true, mode: "recording" }];
  assert.deepEqual(learningTasks(result.draft), []);
});

test("diary recall changes subject choice, successful recall alone never enables mixed problems", () => {
  const { phase, options } = semester();
  phase.lectures = [];
  delete phase.subjects[2].deadlines;
  const result = plan(phase, { ...options, until: from, lightMinutes: 30 });
  assert.equal(result.additions.length, 1);
  assert.equal(result.additions[0].task.subjectId, "a");
  assert.match(result.additions[0].why, /exam 2026-12-24/);
  assert.match(result.additions[0].why, /Couldn’t recall/);
  assert.ok(!result.additions[0].why.includes("mastery"));
  for (const [feedback, mixed] of [
    [{ recall: "recalled" }, false],
    [{ recall: "missed", practice: "mixed" }, false],
    [{ recall: "recalled", practice: "mixed", gap: "open" }, false],
    [{ recall: "recalled", practice: "mixed" }, true],
  ]) {
    const result = plan(one(), { journal: history(-4, feedback, { activity: "retrieval" }) });
    assert.equal(result.additions[0].why.includes("Mix related"), mixed);
  }
  const recent = plan(one(), { journal: history(-1, { recall: "recalled" }) });
  assert.equal(recent.additions[0].date, date(2));
  assert.equal(plan(one(), { journal: history(1, { gap: "open" }) }).additions.length, 0);
});

test("declining a prerequisite blocks dependants without touching completion, targets or history", () => {
  const { phase, options } = semester();
  const before = structuredClone(options);
  const first = plan(phase, options);
  const parent = first.additions.find(row => row.task.activity === "consolidation");
  const next = plan(phase, { ...options, declined: [parent.task.id] });
  assert.ok(!next.additions.some(a => a.task.id === parent.task.id || a.task.dependencies.includes(parent.task.id)));
  assert.deepEqual(next.draft.targetHours, phase.targetHours);
  assert.deepEqual(options, before);
  const manual = one({ learningTasks: [task("pre"), task("lab", { mandatory: true, dependencies: ["pre"] })] });
  assert.equal(plan(manual, { declined: ["pre"] }).metrics.requiredMinutes, 30);
});

test("heavy lecture, estimated effort, lighter day, protected commitments and overnight recovery constrain new work", () => {
  const phase = one({ lectures: [meeting("long", 0, 540, 900)],
    learningTasks: [task("deep", { minutes: 90 })] });
  const options = { until: from, includeIdeas: false };
  assert.equal(plan(phase, options).additions.length, 0);
  phase.lectures[0].end = 600;
  assert.equal(plan(phase, options).additions.length, 1);
  assert.equal(plan(phase, { ...options, lightMinutes: 20 }).additions.length, 0);
  phase.activityEffort = { problems: 9 };
  phase.learningPolicy = { effortLimit: 1000 };
  assert.equal(plan(phase, options).additions.length, 0);
  phase.lectures = [];
  phase.learningPolicy.effortLimit = 1100;
  phase.availability.windows[0] = { day: 0, id: "morning", kind: "study", start: 0, end: 360 };
  phase.slots = [{ id: "lock", subjectId: "a", day: 6, start: 1400, end: 1490, protected: true }];
  const early = plan(phase, options);
  assert.equal(early.additions[0].start, 60);
  assert.equal(early.days[0].study, 140);
  phase.slots.push({ id: "overlap", subjectId: "a", day: 0, start: 180, end: 210, fixed: true });
  phase.lectures = [meeting("collision", 0, 170, 210)];
  const conflict = plan(phase, options);
  assert.equal(conflict.additions.length, 0);
  assert.match(conflict.issues[0], /conflict/);
});

test("actual duration and effort replace, never add to, scheduled budget and are preserved by edits and backups", () => {
  const phase = one({ slots: [{ day: 0, start: 480, end: 540, id: "work", subjectId: "a" }],
    learningTasks: [task("later")], learningPolicy: { effortLimit: 500 } });
  const state = normalizeState({ phases: [phase] });
  const context = { slotId: "work", phaseId: phase.id, subjectId: "a", date: from, start: 480, end: 540 };
  const entry = saveJournalEntry(state, context, { done: true, feedback: { actualMinutes: 40, effort: 10, recall: "partial" } });
  const revised = saveJournalEntry(state, context, { goal: "Keep practice active" });
  assert.deepEqual(revised.feedback, entry.feedback);
  assert.deepEqual(revised.revisions[0].feedback, entry.feedback);
  const restored = normalizeState(migrateExport(JSON.parse(JSON.stringify(state))));
  validateState(restored);
  assert.deepEqual(restored.journal, state.journal);
  const result = plan(phase, { journal: state.journal, minute: 600, includeIdeas: false });
  assert.equal(result.days[0].effort, 400);
  assert.equal(result.days[0].study, 40);
  assert.equal(result.additions[0].date, date(1));
  assert.throws(() => saveJournalEntry(state, context, { feedback: { effort: 11 } }));
  restored.journal[entry.id].feedback.recall = "mastered";
  assert.ok(journalValidationError(restored.journal));
  assert.throws(() => validateState(restored));
});

test("rest, unavailability, reduced days and shortfall reporting do not create extra capacity", () => {
  const phase = one({ learningTasks: [task("required", { minutes: 60, mandatory: true, due: date(2) })] });
  const calendar = { events: ["rest", "optional", "reduced"].map((effect, i) => ({
    id: effect, effect, title: effect, start: date(i), end: date(i), minutes: 30,
  })) };
  const result = planLearning(phase, calendar, range);
  assert.equal(result.metrics.requiredMinutes, 60);
  assert.equal(result.additions.length, 0);
  assert.ok(result.days[0].stop.includes("Protected"));
  assert.equal(result.days[3].studyLimit, learningSettings(phase).studyMinutes);
  phase.availability.windows.push({ id: "busy", kind: "unavailable", day: 0, start: 480, end: 1120 });
  assert.equal(plan(phase, { until: from, minute: 1130 }).additions[0].start, 1130);
});

test("Fill replacement is explicit, dated, reversible and protects diary work", () => {
  const generated = { id: "template", start: 480, end: 660, day: 0, generated: true, subjectId: "a" };
  const phase = one({ slots: [generated], learningTasks: [task("practice")] });
  const options = { until: from };
  assert.equal(plan(phase, options).additions.length, 0);
  const draft = plan(phase, { ...options, useFill: true }).draft;
  const schedule = createDatedSchedule(draft);
  assert.equal(schedule.slotsOn(parseDate(from)).length, 1);
  assert.equal(schedule.slotsOn(parseDate(from))[0].taskId, "practice");
  assert.deepEqual(schedule.slotsOn(parseDate(date(7))), [generated]);
  draft.placements = [];
  assert.deepEqual(createDatedSchedule(draft).slotsOn(parseDate(from)), [generated]);
  const blocks = { [blockKey(phase.id, parseDate(from), generated.id)]: { done: true } };
  assert.equal(plan(phase, { ...options, useFill: true, blocks }).additions.length, 0);
});

test("lab, project and exam proposals leave no duplicate deadline demand in calendar, Fill or replanning", () => {
  const { phase, calendar, options } = semester();
  const result = planLearning(phase, calendar, options);
  for (const activity of ["labPrep", "project", "exam", "problems", "cumulative", "retrieval"])
    assert.ok(activities(result).includes(activity), activity);
  const projects = result.additions.filter(a => a.task.activity === "project");
  assert.equal(projects.reduce((sum, row) => sum + row.task.minutes, 0), 120);
  assert.ok(projects.every(row => row.date <= date(2)));
  assert.ok(result.additions.every(row => row.task.subjectId !== "a" || row.date < date(3)));
  const schedule = createDatedSchedule(result.draft, calendar);
  assert.deepEqual(calendarShortfalls(result.draft, schedule, from), []);
  const next = planLearning(result.draft, calendar, options);
  assert.ok(!activities(next).includes("project"));
  const fill = optimiseTimetable(result.draft, { asOf: from, academicCalendar: calendar });
  assert.equal(fill.evaluation.mandatoryViolationMinutes, 0);
  const filled = { ...result.draft, slots: fill.slots };
  const week = weekWorkload(filled, calendar, parseDate(from));
  assert.equal(week.conflicts.length, 0);
  assert.equal(week.totalHours, week.independentHours + week.lectureHours);
  for (const day of planLearning(filled, calendar, { ...options, includeIdeas: false }).days) {
    assert.ok(day.effort <= result.policy.effortLimit);
    assert.ok(day.total <= result.policy.totalMinutes);
    assert.ok(day.study <= result.policy.studyMinutes);
  }
  const short = { ...result.draft, placements: result.draft.placements.filter(row => row.id !== projects[0].task.id) };
  assert.equal(calendarShortfalls(short, createDatedSchedule(short, calendar), from)[0].minutes, 30);
});

test("phase and examination cutoffs exclude later days, paused subjects and optional-only study", () => {
  const { phase, calendar, options } = semester();
  phase.period = { from, until: date(1) };
  phase.subjects[1].studyStatus = "paused";
  const result = planLearning(phase, calendar, options);
  assert.ok(result.additions.length);
  assert.ok(result.additions.every(a => a.date <= date(1) && a.task.subjectId !== "b"));
  const exams = { ...result.draft, academicType: "independent", period: { from: date(2), until } };
  assert.throws(() => plan(exams), /Lecture Period/);
  const normal = { ...exams };
  delete normal.learningPolicy;
  const settings = { asOf: date(2), academicCalendar: calendar };
  assert.deepEqual(optimiseTimetable(exams, settings), optimiseTimetable(normal, settings));
});

test("invalid settings and stale ranges fail validation, legacy phases and new diary entries round-trip", () => {
  const phase = one();
  assert.ok(!Object.hasOwn(normalizeState({ phases: [phase] }).phases[0], "learningPolicy"));
  for (const learningPolicy of [{ effortLimit: -1 }, { studyMinutes: "300" }, { practice: 0 },
    { gap: 1.5 }, { order: "secret" }, { timing: "later" }]) {
    const changed = { ...phase, learningPolicy };
    assert.ok(lectureError(changed));
    assert.throws(() => plan(changed));
    assert.throws(() => validateState({ phases: [changed] }));
  }
  assert.throws(() => plan(phase, { asOf: date(1) }));
  assert.throws(() => plan(phase, { lightMinutes: -5 }));
  assert.throws(() => plan(phase, { until: date(367) }));
  const result = plan(one({ lectures: [meeting("Class", 0, 600, 660)] }));
  const saved = normalizeState({ phases: [result.draft] });
  const restored = normalizeState(migrateExport(JSON.parse(JSON.stringify(saved))));
  validateState(restored);
  assert.deepEqual(saved.phases, restored.phases);
});

test("DST windows preserve real durations, recovery and local calendar dates", () => {
  const script = `
    import { planLearning } from "./src/lib/learningPlan.js";
    import { task } from "./scripts/benchmark-learning.mjs";
    import { datedMinutes, parseDate } from "./src/lib/time.js";
    const phase = ${JSON.stringify(one())};
    const values = [];
    for (const day of ["2026-03-29", "2026-10-25"]) {
      phase.availability.windows[6].start = 60;
      phase.availability.windows[6].end = 300;
      phase.learningTasks = [task("focus", { earliest: day, preferred: day, minutes: 60 })];
      const result = planLearning(phase, undefined, { from: day, until: day });
      const row = result.additions[0];
      values.push([row.date, datedMinutes(parseDate(day), row)]);
    }
    console.log(JSON.stringify(values));`;
  const values = execFileSync(process.execPath, ["--input-type=module", "-e", script],
    { encoding: "utf8", env: { ...process.env, TZ: "Europe/Rome" } });
  assert.deepEqual(JSON.parse(values), [["2026-03-29", 60], ["2026-10-25", 60]]);
});

test("trying a later date recalculates prerequisites, then leaves prior approvals in place", () => {
  const phase = one({ lectures: [meeting("Class", 0, 600, 660)], learningPolicy: { gap: 2 } });
  const result = plan(phase);
  const check = result.additions.find(row => row.task.activity === "consolidation");
  const later = plan(phase, { defer: new Map([[check.task.id, check.later]]) });
  assert.equal(later.additions.find(row => row.task.id === check.task.id).date, date(1));
  assert.deepEqual(later.additions.filter(row => row.task.activity === "retrieval").map(row => row.date), [date(3), date(5)]);
  assert.deepEqual(plan(later.draft).draft.placements, later.draft.placements);
});

test("approved work counts against weekly limits and releasing a project does not duplicate the requirement", () => {
  const phase = one({ learningPolicy: {}, targetHours: { a: 2 } });
  phase.subjects[0].maxHours = 1;
  phase.subjects[0].deadlines = [{ id: "p", name: "Report", status: "open", date: date(2), requiredHours: 1 }];
  const first = plan(phase);
  assert.deepEqual(activities(first), ["project", "project"]);
  const filled = optimiseTimetable(first.draft, { asOf: from });
  assert.equal(filled.slots.length, 0);
  first.draft.placements.pop();
  const next = plan(first.draft);
  assert.equal(next.metrics.requiredMinutes, 0);
  assert.equal(next.draft.learningTasks.length, 2);
});

test("weekly limits include untouched Fill on days that receive no replacement", () => {
  const phase = one({
    slots: [{ day: 1, start: 540, end: 600, generated: true, id: "fill", subjectId: "a" }],
    learningTasks: [task("recall", { due: from })],
  });
  phase.subjects[0].maxHours = 1;
  const kept = plan(phase, { useFill: true });
  assert.equal(kept.additions.length, 0);
  assert.equal(kept.days[1].study, 60);
  delete phase.learningTasks[0].due;
  const replaced = plan(phase, { useFill: true });
  assert.equal(replaced.additions[0].date, date(1));
  assert.deepEqual(replaced.additions[0].releases, ["fill"]);
  assert.equal(replaced.days[1].study, 30);
});
