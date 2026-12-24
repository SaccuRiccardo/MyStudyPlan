import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyCalendar, calendarError, eventsOn } from "../src/lib/academicCalendar.js";
import { createDatedSchedule, weekWorkload } from "../src/lib/datedSchedule.js";
import { collectionCoverage, generate } from "../src/lib/collections.js";
import { allocateWeek, planningWindows } from "../src/lib/allocationEngine.js";
import { optimiseTimetable } from "../src/lib/fillTimetable.js";
import { createScheduleEvaluator } from "../src/lib/scheduleEvaluator.js";
import { recommendStudyPlan } from "../src/lib/recommendationEngine.js";
import { calendarShortfalls } from "../src/lib/calendarReview.js";
import { progressForWeek } from "../src/lib/progress.js";
import { blockKey, getSchedulePosition, parseDate } from "../src/lib/time.js";
import { datedCalendarSegments } from "../src/lib/weekCalendar.js";
import { normalizeState } from "../src/lib/planner.js";
import { migrateExport } from "../src/lib/legacy.js";

const event = (id, start, end = start, effect = "rest", extra = {}) => ({
  id, title: id, type: "rest", start, end, effect, annual: false, ...extra,
});
const calendar = (...events) => ({ ...emptyCalendar(), events });
const date = parseDate;
const at = (hours) => hours * 60;
const phase = (days = 6) => {
  const slots = Array.from({ length: days }, (_, day) => ({
    id: `session-${day}`, subjectId: "math", day, start: at(9), end: at(16),
  }));
  return {
    id: "term", name: "Winter term", slots,
    subjects: [{ id: "math", name: "Mathematics", tier: "A", color: "#123456" }],
    targetHours: { math: days * 7 },
    availability: { name: "Study week", windows: slots.map(({ id, day, start, end }) =>
      ({ id: `available-${id}`, day, start, end, kind: "study" })) },
  };
};

test("Italian holidays are opt-in, individually configurable and calendar-only by default", () => {
  const prefs = { ...emptyCalendar(), italianEnabled: true };
  for (const [key, holiday] of [["2026-12-25", "christmas"], ["2027-01-01", "new-year"], ["2026-04-06", "easter-monday"]]) {
    const item = eventsOn(prefs, key).find(({ id }) => id === "italy-" + holiday);
    assert.equal(item?.effect, "note");
  }
  assert.equal(eventsOn(prefs, "2025-10-04").length, 0);
  assert.equal(eventsOn(prefs, "2026-10-04").at(0)?.id, "italy-st-francis");
  prefs.holidays.christmas = { enabled: true, effect: "rest", title: "Christmas break" };
  prefs.holidays["new-year"] = { enabled: false, effect: "note" };
  const schedule = createDatedSchedule(phase(), prefs);
  assert.equal(schedule.slotsOn(date("2026-12-25")).length, 0);
  assert.equal(schedule.slotsOn(date("2027-01-01")).length, 1);
  assert.equal(schedule.day(date("2026-12-25")).events[0].title, "Christmas break");
});

test("year-crossing recurring ranges and full weeks preserve the template", () => {
  const input = phase();
  const original = structuredClone(input);
  const prefs = calendar(event("Winter break", "2026-12-24", "2027-01-03", "rest", { annual: true }));
  const schedule = createDatedSchedule(input, prefs);
  for (const key of ["2026-12-25", "2027-01-01", "2027-12-24", "2028-01-03"])
    assert.equal(schedule.day(date(key)).closed, true);
  assert.equal(schedule.slotsOn(date("2027-01-08")).length, 1);
  const week = weekWorkload(input, prefs, date("2026-12-30"), { now: date("2027-01-08") });
  assert.equal(week.normalGoal, 42);
  assert.equal(week.adjustedGoal, 0);
  assert.equal(week.available, 0);
  assert.equal(week.missed, 0);
  assert.equal(week.percent, 100);
  assert.deepEqual(input, original);
});

test("proportional and capped policies and completed work distinguish rest from missed study", () => {
  const input = phase();
  const prefs = calendar(event("Break", "2026-12-25", "2026-12-26"));
  const monday = date("2026-12-21"), now = date("2026-12-28");
  const blocks = Object.fromEntries(input.slots.slice(0, 4)
    .map((slot) => [blockKey(input.id, date(`2026-12-${21 + slot.day}`), slot.id), { done: true }]));
  const adjusted = weekWorkload(input, prefs, monday, { blocks, now });
  assert.equal(adjusted.adjustedGoal, 28);
  assert.equal(adjusted.completedHours, 28);
  assert.equal(adjusted.percent, 100);
  assert.equal(adjusted.missed, 0);
  assert.equal(weekWorkload(input, emptyCalendar(), monday, { blocks, now }).missed, 14);
  input.targetHours.math = 21;
  assert.equal(weekWorkload(input, prefs, monday).adjustedGoal, 14);
  assert.equal(weekWorkload(input, { ...prefs, policy: "capped" }, monday).adjustedGoal, 21);

  const first = blockKey(input.id, monday, "session-0");
  assert.equal(progressForWeek(input, blocks, monday, { [first]: { start: 540, end: 660 } }).markedHours, 23);
  assert.equal(progressForWeek(input, blocks, monday).markedHours, 28);
});

test("overlap takes the strictest limit, intersects custom windows and respects recurring commitments", () => {
  const input = phase();
  input.availability.windows.push({ id: "meal", day: 4, start: at(12), end: at(13), kind: "unavailable" });
  const friday = "2026-12-25";
  const prefs = calendar(
    event("Travel", friday, friday, "custom", { windows: [{ start: at(10), end: at(15) }] }),
    event("Family", friday, friday, "custom", { windows: [{ start: at(11), end: at(16) }] }),
    event("Limited", friday, friday, "reduced", { minutes: 150 }),
    event("Tighter", friday, friday, "reduced", { minutes: 120 }),
  );
  let schedule = createDatedSchedule(input, prefs);
  assert.deepEqual(schedule.day(date(friday)).usable, [
    { start: at(11), end: at(12) }, { start: at(13), end: at(14) },
  ]);
  assert.equal(schedule.slotsOn(date(friday))[0].end, at(12));
  prefs.events.push(event("Optional", friday, friday, "optional"));
  schedule = createDatedSchedule(input, prefs);
  assert.equal(schedule.slotsOn(date(friday)).length, 0);
  assert.equal(weekWorkload(input, prefs, date(friday)).optional, 2);
  prefs.events.push(event("Interrupted", friday));
  assert.equal(createDatedSchedule(input, prefs).day(date(friday)).usable.length, 0);
});

test("custom windows can move a displaced session within an explicitly opened date", () => {
  const input = phase();
  input.slots[4].end = at(11);
  const prefs = calendar(event("Travel", "2026-12-25", "2026-12-25", "custom", {
    windows: [{ start: at(17), end: at(19) }],
  }));
  const schedule = createDatedSchedule(input, prefs);
  assert.deepEqual(schedule.slotsOn(date("2026-12-25")).map(({ id, start, end }) => [id, start, end]),
    [["session-4", at(17), at(19)]]);
  assert.equal(schedule.slotsOn(date("2027-01-01"))[0].start, at(9));
});

test("overnight occurrences check both civil dates, including Sunday wrap and phase boundaries", () => {
  const input = phase();
  input.slots = [{ ...input.slots[0], day: 6, start: at(23), end: at(26) }];
  input.availability.windows = [];
  const prefs = calendar(event("Break", "2026-12-28", "2027-01-04"));
  const schedule = createDatedSchedule(input, prefs);
  const previous = date("2026-12-27");
  assert.equal(schedule.slotsOn(previous)[0].end, at(24));
  assert.equal(datedCalendarSegments(schedule, date("2026-12-28")).length, 0);
  const early = { ...input, period: { from: "2026-12-20", until: "2026-12-27" } };
  const late = { ...phase(), period: { from: "2026-12-28", until: "2027-01-08" } };
  assert.equal(createDatedSchedule(early, prefs).slotsOn(previous)[0].end, at(24));
  assert.equal(createDatedSchedule(late, prefs).slotsOn(date("2027-01-04")).length, 0);
  assert.equal(createDatedSchedule(late, prefs).slotsOn(date("2027-01-05")).length, 1);
  assert.equal(weekWorkload(late, emptyCalendar(), date("2027-01-06")).adjustedGoal, 35);
});

test("spring-forward gaps and fall-back repeated hours use the local clock", () => {
  const result = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { datedMinutes } from './src/lib/datedSchedule.js';
    import { parseDate, datedTime } from './src/lib/time.js';
    const spring = parseDate('2026-03-29'), autumn = parseDate('2026-10-25');
    console.log(JSON.stringify([
      datedMinutes(spring, { start: 60, end: 240 }),
      datedMinutes(autumn, { start: 60, end: 240 }),
      datedMinutes(spring, { start: 130, end: 160 }),
      datedTime(spring, 150).getHours(),
    ]));
  `], { cwd: new URL("..", import.meta.url), env: { ...process.env, TZ: "Europe/Rome" }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(result), [120, 240, 0, 3]);
});

test("protected occurrences stay visible and fail dated validation instead of disappearing", () => {
  const input = phase();
  input.slots[4].protected = true;
  const prefs = calendar(event("Rest", "2026-12-25"));
  const schedule = createDatedSchedule(input, prefs);
  assert.deepEqual(schedule.slotsOn(date("2026-12-25"))[0], { ...input.slots[4], calendarConflict: true });
  assert.equal(getSchedulePosition(input, new Date(2026, 11, 25, 10), schedule).mode, "free");
  assert.equal(weekWorkload(input, prefs, date("2026-12-25")).conflicts.length, 1);
  assert.match(allocateWeek(input, "2026-12-21", { academicCalendar: prefs }).errors.join(), /locked calendar/);
  const report = optimiseTimetable(input, { asOf: "2026-12-21", academicCalendar: prefs });
  assert.equal(report.status, "invalid");
  assert.ok(report.evaluation.violations.some(({ code }) => code === "lockedCalendarConflict"));
});

test("allocation, optimisation and recommendations detect a deadline with no eligible study time", () => {
  const input = phase();
  input.subjects[0].deadlines = [{ id: "lab", name: "Lab", status: "open", importance: "high", date: "2026-12-22", requiredHours: 2 }];
  const prefs = calendar(event("Break", "2026-12-21", "2026-12-22"));
  const asOf = "2026-12-21";
  const schedule = createDatedSchedule(input, prefs);
  assert.deepEqual(calendarShortfalls(input, schedule, asOf).map((item) => item.minutes), [120]);
  assert.ok(planningWindows(input, asOf, { academicCalendar: prefs }).every(({ day }) => day >= 2));
  assert.equal(allocateWeek(input, asOf, { academicCalendar: prefs }).totalTarget, 28);
  const result = optimiseTimetable(input, { asOf, academicCalendar: prefs, maxEvaluations: 24 });
  assert.equal(result.status, "infeasible");
  assert.ok(result.slots.every(({ day }) => day >= 2));
  const report = recommendStudyPlan(input, { asOf, academicCalendar: prefs });
  assert.equal(report.deadlineShortfalls[0].missingMinutes, 120);
  assert.equal(report.allocation.totalTarget, 28);
  assert.equal(createScheduleEvaluator(input, asOf, { academicCalendar: prefs })(input.slots).valid, false);
});

test("collection generation and coverage count dated occurrences without changing recurrence", () => {
  const input = phase();
  input.subjects[0].deadlines = [{ id: "lab", name: "Lab", status: "open", importance: "high", date: "2027-01-03", requiredHours: 2 }];
  const prefs = calendar(event("Shutdown", "2026-12-21", "2027-01-03"));
  const config = { name: "Winter", start: "2026-12-21", end: "2027-01-03", subjects: input.subjects,
    changes: [], availability: input.availability, minimum: 7, academicCalendar: prefs };
  const result = generate(config);
  const generated = result.map((item, index) => ({ ...item, id: String(index), collection: { id: "winter" } }));
  assert.ok(generated.some((item) => item.slots.length));
  assert.ok(generated.every((item) => item.period.totals.math === 0));
  assert.equal(collectionCoverage(generated.at(-1), generated, prefs)[0].missing, 120);
});

test("legacy exports, JSON round trips and isolated backups keep calendar data intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "study-orbit-academic-"));
  process.env.STUDY_ORBIT_DATA_ROOT = root;
  const storage = await import("../server/storage.js?academic-calendar-test");
  try {
    const old = await storage.getState();
    assert.equal(old.academicCalendar, undefined);
    assert.deepEqual(normalizeState(migrateExport(old)).academicCalendar, emptyCalendar());
    const prefs = calendar(event("Winter break", "2026-12-24", "2027-01-01", "rest", { annual: true }));
    const current = normalizeState({ ...old, academicCalendar: prefs });
    const parsed = JSON.parse(JSON.stringify(current));
    assert.deepEqual(normalizeState(migrateExport(parsed)).academicCalendar, prefs);
    await storage.putState(current);
    const { name } = await storage.createBackup();
    await storage.putState(normalizeState(old));
    await storage.restoreBackup(name);
    assert.deepEqual((await storage.getState()).academicCalendar, prefs);
    const invalid = { ...prefs, events: [{ ...prefs.events[0], start: "2026-02-30" }] };
    assert.ok(calendarError(invalid));
    assert.throws(() => migrateExport({ ...old, academicCalendar: invalid }), /Check the name, dates/);
    await assert.rejects(() => storage.putState({ ...old, academicCalendar: invalid }), /Check the name, dates/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
