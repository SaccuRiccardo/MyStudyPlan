import { lectureWeek, weekDates } from "../src/lib/lectureWeek.js";
import test from "node:test";
import assert from "node:assert/strict";
import { freshPhase, normalizeState } from "../src/lib/planner.js";
import { migrateExport } from "../src/lib/legacy.js";
import { validateState } from "../server/storage.js";
import { createDatedSchedule, weekWorkload } from "../src/lib/datedSchedule.js";
import { lectureError, lectureOccurrences, learningTasks, phaseType } from "../src/lib/lectures.js";
import { changedStudy, proposeTasks, taskStatus } from "../src/lib/learningPlan.js";
import { calendarConflicts, calendarShortfalls } from "../src/lib/calendarReview.js";
import { emptyCalendar } from "../src/lib/academicCalendar.js";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";
import { allocateWeek, planningWindows } from "../src/lib/allocationEngine.js";
import { optimiseTimetable } from "../src/lib/fillTimetable.js";
import { recommendStudyPlan } from "../src/lib/recommendationEngine.js";
import { approveCollection, generate } from "../src/lib/collections.js";
import { saveJournalEntry, preserveJournalHistory } from "../src/lib/studyJournal.js";
import { getSchedulePosition, parseDate, blockKey } from "../src/lib/time.js";

const monday = "2026-12-21", tuesday = "2026-12-22", sunday = "2026-12-27";
const start = parseDate(monday);
const course = { id: "s", name: "Mechanics", effort: 5, tier: "A", color: "#123456" };
const meeting = {
  id: "series", subjectId: "s", title: "Dynamics", activity: "lecture",
  date: monday, weekly: true, until: "2027-01-11", mode: "live", mandatory: true,
  start: 600, end: 720, before: 30, after: 15,
};
const task = {
  id: "quiz", subjectId: "s", title: "Forces", activity: "preparation", occurrenceId: "series@" + monday,
  minutes: 30, mandatory: true, dependencies: [], earliest: monday, preferred: monday,
  due: monday, reason: "Prepare for the demonstration",
};
const phase = (overrides = {}) => ({
  ...freshPhase(), id: "p", name: "Term", academicType: "lecture", subjects: [course],
  targetHours: { s: 8 }, lectures: [meeting], slots: [],
  availability: { name: "Daytime", windows: [0, 1].map(day =>
    ({ id: "w" + day, day, start: 540, end: 900, kind: "study" })) }, ...overrides,
});
const rest = { ...emptyCalendar(), events: [{ title: "Rest", id: "off", start: monday, end: monday,
  annual: false, effect: "rest", type: "rest" }] };

test("legacy phases and independent periods retain allocation, optimisation and recommendations", () => {
  const legacy = phase({ lectures: [] });
  delete legacy.academicType;
  const input = normalizeState({ phases: [legacy], version: 6 });
  const explicit = { ...input.phases[0], academicType: "independent" };
  assert.equal(phaseType(input.phases[0]), "independent");
  assert.equal(phaseType(freshPhase()), "independent");
  for (const candidate of [explicit, { ...explicit, academicType: "lecture" }]) {
    assert.equal(lectureError(candidate), null);
    assert.deepEqual(allocateWeek(candidate, monday), allocateWeek(input.phases[0], monday));
    assert.deepEqual(optimiseTimetable(candidate, { asOf: monday }), optimiseTimetable(input.phases[0], { asOf: monday }));
    assert.deepEqual(recommendStudyPlan(candidate, { asOf: monday }).allocation,
      recommendStudyPlan(input.phases[0], { asOf: monday }).allocation);
  }
});

test("changes are keyed by original occurrence across years, including one-time, optional and recorded attendance", () => {
  const changes = [
    { original: monday, date: monday, start: 600, end: 720, mode: "live", cancelled: true },
    { original: "2026-12-28", date: "2027-01-02", start: 780, end: 870, mode: "live", cancelled: false },
    { original: "2027-01-04", date: "2027-01-04", start: 600, end: 720, mode: "recording", cancelled: false },
  ];
  const input = phase({ lectures: [{ ...meeting, changes },
    { ...meeting, id: "lab", activity: "lab", weekly: false, mandatory: false, mode: "skip" }] });
  assert.equal(lectureError(input), null);
  const meetings = lectureOccurrences(input);
  assert.deepEqual(meetings.map(item => item.date), [monday, "2027-01-02", "2027-01-04", "2027-01-11"]);
  const schedule = createDatedSchedule(input);
  assert.equal(schedule.slotsOn(start).length, 0);
  assert.equal(schedule.slotsOn(parseDate("2027-01-02"))[0].occurrenceId, "series@2026-12-28");
  assert.equal(schedule.slotsOn(parseDate("2027-01-04")).length, 0);
  assert.equal(learningTasks(input).length, 1);
  input.lectures[1].mandatory = true;
  assert.ok(lectureError(input));
});

test("travel protects study windows without adding hours or deadline credit", () => {
  const input = phase({ subjects: [{ ...course, deadlines: [
    { id: "lab", name: "Report", status: "open", importance: "high", date: monday, requiredHours: 2 },
  ] }] });
  const schedule = createDatedSchedule(input);
  assert.deepEqual(schedule.day(start).usable, [{ start: 540, end: 570 }, { start: 735, end: 900 }]);
  assert.equal(weekWorkload(input, undefined, start).lectureHours, 2);
  assert.equal(calendarShortfalls(input, schedule, monday)[0].minutes, 120);
  assert.ok(planningWindows(input, monday).filter(row => !row.day).every(row => row.end <= 570 || row.start >= 735));
  const result = optimiseTimetable(input, { asOf: monday });
  assert.ok(result.slots.length > 0);
  assert.ok(result.slots.filter(row => !row.day).every(row => row.end <= 570 || row.start >= 735));
  assert.equal(getSchedulePosition(input, new Date(2026, 11, 21, 10, 30), schedule).event.slot.activity, "lecture");
});

test("lecture load affects effort distribution independently of equal clock capacity", () => {
  const lecture = phase({ lectures: [{ ...meeting, start: 60, end: 420, before: 0, after: 0 }],
    activityEffort: { lecture: 8, problems: 7 } });
  const plain = phase({ lectures: [] });
  const slot = { id: "practice", subjectId: "s", day: 0, start: 540, end: 600, activity: "problems" };
  const evaluate = createScheduleEvaluator(lecture, monday);
  const busy = evaluate([slot]);
  const free = createScheduleEvaluator(plain, monday)([slot]);
  assert.equal(busy.capacityMinutes, free.capacityMinutes);
  assert.equal(busy.days[0].workload, 360 * 8 + 50 * 7);
  assert.ok(busy.workload > free.workload);
  assert.ok(busy.components.imbalance.normalized > evaluate([{ ...slot, day: 1 }]).components.imbalance.normalized);
});

test("rest, locks and colliding mandatory meetings remain explicit conflicts", () => {
  const input = phase();
  const schedule = createDatedSchedule(input, rest);
  assert.ok(schedule.slotsOn(start)[0].calendarConflict);
  assert.equal(weekWorkload(input, rest, start).totalHours, 0);
  assert.equal(calendarConflicts([input], rest, emptyCalendar(), monday, start).length, 1);
  assert.equal(optimiseTimetable(input, { asOf: monday, academicCalendar: rest }).status, "invalid");
  const lock = { day: 0, id: "lock", start: 570, end: 630, subjectId: "s", protected: true };
  const fixed = phase({ slots: [lock] });
  assert.equal(createDatedSchedule(fixed).slotsOn(start).filter(item => item.calendarConflict).length, 2);
  assert.ok(allocateWeek(fixed, monday).errors.length);
  assert.ok(changedStudy(fixed).length);
  assert.deepEqual(fixed.slots, [lock]);
  const overlap = phase({ lectures: [meeting, { ...meeting, id: "lab", activity: "lab" }] });
  assert.equal(weekWorkload(overlap, undefined, start).conflicts.length, 2);
});

test("recording proposals need approval, follow the meeting and never count both modes", () => {
  const input = phase({ lectures: [{ ...meeting, weekly: false, mode: "recording", recordingMinutes: 90 }] });
  const copy = structuredClone(input);
  const { placements } = proposeTasks(input, rest, monday, sunday);
  assert.deepEqual(placements, [{ id: "watch@series@" + monday, date: tuesday, start: 540 }]);
  assert.deepEqual(input, copy);
  assert.equal(weekWorkload(input, rest, start).lectureHours, 0);
  input.placements = placements;
  const result = weekWorkload(input, rest, start);
  assert.equal(result.lectureHours, 1.5);
  assert.equal(result.independentHours, 0);
  assert.equal(result.mandatoryHours, 1.5);
  assert.equal(result.totalHours, 1.5);
  input.lectures[0].mode = "live";
  assert.equal(weekWorkload(input, undefined, start).lectureHours, 2);
  assert.equal(createDatedSchedule(input).slotsOn(parseDate(tuesday)).length, 0);
});

test("learning tasks observe prerequisites, dates, subject links and protected windows", () => {
  const review = { ...task, id: "post", activity: "consolidation", dependencies: [task.id] };
  const input = phase({ learningTasks: [review, task] });
  const proposed = proposeTasks(input, undefined, monday, sunday);
  assert.deepEqual(proposed.placements.map(row => [row.id, row.start]), [["quiz", 540], ["post", 735]]);
  assert.equal(proposeTasks(input, rest, monday, sunday).issues.length, 2);
  input.placements = proposed.placements;
  const schedule = createDatedSchedule(input);
  const slot = schedule.slotsOn(start).find(item => item.taskId === "quiz");
  const blocks = { [blockKey(input.id, start, slot.id)]: { done: true } };
  assert.equal(taskStatus(input, task, blocks, schedule), "Complete");
  const workload = weekWorkload(input, undefined, start, { blocks });
  assert.equal(workload.lectureHours, 2);
  assert.equal(workload.independentHours, 1);
  assert.equal(workload.totalHours, 3);
  assert.equal(workload.academicCompleted, 0.5);
  assert.equal(workload.mandatoryHours, 3);
  assert.equal(workload.percent, 16);
  assert.equal(lectureError(input), null);
  assert.match(lectureError(phase({ learningTasks: [review, { ...task, dependencies: ["post"] }] })), /cycle/);
  assert.ok(lectureError(phase({ learningTasks: [{ ...task, subjectId: "missing" }] })));
});

test("mixed collection transitions preserve the decision and stop recurrence at boundaries", () => {
  const input = phase();
  const config = { ...input, start: monday, end: "2027-01-10", minimum: 7, changes: [] };
  const draft = generate(config, [
    { from: monday, name: "Classes", academicType: "lecture" },
    { from: "2026-12-28", name: "Exams", academicType: "independent" },
  ]);
  const state = { phases: [] };
  approveCollection(state, "Winter", draft, "semester");
  const [first, second] = state.phases;
  assert.equal(first.academicType, "lecture");
  assert.equal(second.academicType, "independent");
  assert.equal(lectureOccurrences(first).length, 1);
  assert.equal(lectureOccurrences(second).length, 0);
  assert.deepEqual(createDatedSchedule(first).slotsOn(parseDate("2026-12-28")), []);
});

test("journal snapshots keep original classification and occurrence after cancellation and export", () => {
  const input = phase();
  const state = normalizeState({ phases: [input] });
  const slot = createDatedSchedule(input).slotsOn(start)[0];
  const entry = saveJournalEntry(state, { ...slot, date: monday, phaseId: input.id, slotId: slot.id },
    { done: true, work: "Measured acceleration" });
  preserveJournalHistory(state);
  state.phases[0].lectures = [];
  const restored = normalizeState(migrateExport(JSON.parse(JSON.stringify(state))));
  validateState(restored);
  assert.deepEqual(restored.journal[entry.id], entry);
  assert.equal(entry.activity, "lecture");
  assert.equal(entry.occurrenceId, "series@" + monday);
  restored.phases[0].academicType = "invalid";
  assert.throws(() => validateState(restored), /academic period/);
  assert.throws(() => migrateExport(restored), /academic period/);
});

test("changes to approved times flag dependent tasks and never schedule retrieval before the recording", () => {
  const input = phase({
    lectures: [{ ...meeting, weekly: false, mode: "recording" }],
    learningTasks: [{ ...task, activity: "retrieval", preferred: tuesday, due: tuesday }],
  });
  const result = proposeTasks(input, emptyCalendar(), monday, sunday);
  assert.deepEqual(result.placements.map(row => [row.date, row.start]), [[monday, 720], [tuesday, 540]]);
  input.placements = result.placements;
  const changed = createDatedSchedule(input, rest);
  assert.equal(taskStatus(input, task, {}, changed), "Conflict");
  assert.equal(weekWorkload(input, rest, start).totalHours, 0);
  assert.equal(weekWorkload(input, undefined, start).totalHours, 2.5);
});

test("repeated allocation respects the remaining study goal and does not compound lecture reductions", () => {
  const input = phase();
  const first = allocateWeek(input, monday);
  assert.deepEqual(allocateWeek({ ...input, targetHours: first.targetHours }, monday), first);
  const lecture = createDatedSchedule(input).slotsOn(start)[0];
  const blocks = { [blockKey(input.id, start, lecture.id)]: { done: true } };
  const totals = weekWorkload(input, undefined, start, { blocks });
  assert.equal(totals.academicCompleted, 2);
  assert.equal(totals.completedHours, 0);
  assert.equal(totals.percent, 100);
});

test("a lecture begins on time immediately after a manual study block", () => {
  const input = phase({ lectures: [{ ...meeting, before: 0 }],
    slots: [{ id: "study", day: 0, subjectId: "s", start: 540, end: 600 }] });
  const current = getSchedulePosition(input, new Date(2026, 11, 21, 10, 0), createDatedSchedule(input));
  assert.equal(current.mode, "study");
  assert.equal(current.event.slot.activity, "lecture");
});

test("full-rest university holiday skips only that occurrence, linked work and travel", () => {
  const holiday = { ...rest, events: [{ ...rest.events[0], type: "university" }] };
  const input = phase({
    slots: [{ id: "study", day: 0, start: 780, end: 840, subjectId: "s" }],
    learningTasks: [task], placements: [{ id: task.id, date: monday, start: 540 }],
  });
  const original = structuredClone(input);
  const schedule = createDatedSchedule(input, holiday);
  assert.deepEqual(schedule.slotsOn(start), []);
  assert.deepEqual(schedule.day(start).usable, []);
  assert.equal(lectureWeek(input, weekDates(monday), holiday).hours, 6);
  assert.deepEqual(calendarConflicts([input], holiday, emptyCalendar(), monday, start), []);
  const filled = optimiseTimetable(input, { asOf: monday, academicCalendar: holiday });
  assert.notEqual(filled.status, "invalid");
  assert.deepEqual(filled.slots.filter(slot => slot.day === 0), input.slots);
  assert.equal(filled.evaluation.days[0].blocks, 0);
  assert.equal(schedule.slotsOn(parseDate("2026-12-28")).filter(s => s.academic).length, 1);
  assert.equal(createDatedSchedule(input, emptyCalendar()).day(start).sessions.length, 2);
  assert.deepEqual(input, original);
});

test("holiday preferences control the freed class and travel time", () => {
  const input = phase();
  for (const [preferences, usable] of [
    [{ effect: "note" }, [{ start: 540, end: 900 }]],
    [{ effect: "custom", windows: [{ start: 480, end: 960 }] }, [{ start: 480, end: 960 }]],
    [{ effect: "reduced", minutes: 120 }, [{ start: 540, end: 660 }]],
    [{ effect: "unavailable" }, []],
  ]) {
    const calendar = { ...rest, events: [{ ...rest.events[0], type: "regional", ...preferences }] };
    const day = createDatedSchedule(input, calendar).day(start);
    assert.deepEqual(day.sessions, []);
    assert.deepEqual(day.usable, usable);
    const preview = lectureWeek(input, weekDates(monday), calendar);
    assert.equal(preview.hours, 6 + usable.reduce((n, w) => n + (w.end - w.start) / 60, 0));
    assert.deepEqual(preview.busy, []);
  }
});

test("Italian holidays respect opt-in, per-holiday switches and rescheduled meeting dates", () => {
  const calendar = { ...emptyCalendar(), italianEnabled: true };
  const christmas = "2026-12-25";
  const input = phase({ lectures: [{ ...meeting, weekly: false,
    changes: [{ original: monday, date: christmas, start: 600, end: 720, mode: "live", cancelled: false }] }] });
  assert.equal(lectureOccurrences(input, emptyCalendar()).length, 1);
  assert.deepEqual(lectureOccurrences(input, calendar), []);
  assert.equal(lectureOccurrences(input, { ...calendar, holidays: { christmas: { enabled: false } } }).length, 1);
  input.lectures[0].changes[0].date = tuesday;
  assert.equal(lectureOccurrences(input, calendar)[0].date, tuesday);
});

test("lecture Fill uses all 35 open hours and can replace a previous 9h suggestion", async () => {
  const { suggestForAvailability, suggestTimetable } = await import("../src/lib/flexiblePlanner.js");
  const { weeklyFillCapacity } = await import("../src/lib/allocationEngine.js");
  const input = phase({
    smartPlanning: true, learningPolicy: {}, subjects: [{ ...course, effort: 10 }],
    targetHours: { s: 9 },
    lectures: [monday, tuesday].map(date => ({ ...meeting, id: date, date,
      weekly: false, start: 480, end: 720, before: 0, after: 0 })),
    availability: { name: "Afternoons", windows: Array.from({ length: 5 }, (_, day) =>
      ({ day, id: String(day), kind: "study", start: 780, end: 1200 })) },
  });
  assert.equal(weeklyFillCapacity(input, monday), 35);
  const suggested = suggestForAvailability(input, monday);
  assert.equal(suggested.targetHours.s, 35);
  const filled = suggestTimetable(suggested, { asOf: monday });
  assert.equal(filled.report.status, "complete");
  assert.equal(filled.report.evaluation.subjects[0].scheduledMinutes, 35 * 60);
  assert.ok(filled.phase.slots.every(row => row.start >= 780 && row.end <= 1200));
  assert.ok(filled.phase.slots.every(row => row.end - row.start >= 90));
  const limited = { ...input, limitWeeklyFill: true };
  assert.equal(weeklyFillCapacity(limited, monday), 9);
  assert.equal(suggestForAvailability(limited, monday).targetHours.s, 9);
  assert.equal(suggestForAvailability({ ...input, manualTargets: { s: true } }, monday).targetHours.s, 9);
  assert.equal(weeklyFillCapacity({ ...input, learningPolicy: { studyMinutes: 60 } }, monday), 3);
});

test("standalone lecture periods include both endpoints and survive save and import", () => {
  const period = { from: "2027-02-22", until: "2027-06-07" };
  const input = phase({ period, lectures: [{ ...meeting, date: "2027-02-15", until: "2027-06-14" }],
    slots: [{ id: "study", day: 0, start: 780, end: 840, subjectId: "s" }] });
  const state = normalizeState({ phases: [input] });
  validateState(state);
  const restored = normalizeState(migrateExport(JSON.parse(JSON.stringify(state))));
  validateState(restored);
  const saved = restored.phases[0];
  assert.deepEqual(saved.period, period);
  const schedule = createDatedSchedule(saved);
  for (const date of ["2027-02-15", "2027-06-14"]) {
    assert.deepEqual(schedule.slotsOn(parseDate(date)), []);
    assert.equal(lectureWeek(saved, weekDates(date)).hours, 0);
  }
  for (const date of [period.from, period.until]) {
    assert.equal(schedule.slotsOn(parseDate(date)).length, 2);
    assert.equal(lectureWeek(saved, weekDates(date)).meetings.length, 1);
  }
  saved.period = { from: period.until, until: period.from };
  assert.throws(() => validateState(restored), /lecture period dates/);
});

test("partial weeks respect exact dates, including moved meetings and preserved study rows", () => {
  const input = phase({ period: { from: tuesday, until: "2026-12-29" },
    lectures: [{ ...meeting, changes: [{ original: "2026-12-28", date: "2026-12-30",
      start: 600, end: 720, mode: "live", cancelled: false }] }],
    slots: [{ id: "manual", day: 0, start: 780, end: 840, subjectId: "s" }] });
  assert.deepEqual(lectureOccurrences(input), []);
  const first = lectureWeek(input, weekDates(tuesday));
  assert.deepEqual(first.outside, [true, false, false, false, false, false, false]);
  assert.equal(first.hours, 6);
  assert.deepEqual(lectureWeek(input, weekDates("2026-12-29")).outside,
    [false, false, true, true, true, true, true]);
  const fill = optimiseTimetable(input, { asOf: monday });
  assert.notEqual(fill.status, "invalid");
  assert.deepEqual(fill.slots.filter(s => s.id === "manual"), input.slots);
});
