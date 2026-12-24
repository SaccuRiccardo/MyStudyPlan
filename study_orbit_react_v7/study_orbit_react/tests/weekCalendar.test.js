import test from "node:test";
import assert from "node:assert/strict";
import { calendarSegments, calendarRange, calendarStudyDate, visibleRange, milestones } from "../src/lib/weekCalendar.js";
test("calendar shows full weeks and splits overnight sessions on their civil days", () => {
  const slots = [
    { id: "mon", day: 0, start: 1380, end: 1530 },
    { id: "sun", day: 6, start: 1500, end: 1620 },
    { id: "wed", day: 2, start: 540, end: 660 },
  ];
  const result = calendarSegments(slots);
  assert.deepEqual(
    result.map(({ slot, day, start, end, continued }) => [
      slot.id,
      day,
      start,
      end,
      continued,
    ]),
    [
      ["sun", 0, 60, 180, false],
      ["mon", 0, 1380, 1440, false],
      ["mon", 1, 0, 90, true],
      ["wed", 2, 540, 660, false],
    ],
  );
  assert.equal(
    result.reduce((sum, s) => sum + s.end - s.start, 0),
    slots.reduce((sum, s) => sum + s.end - s.start, 0),
  );
  assert.deepEqual(calendarRange(result), { start: 420, end: 1320 });
});
test("midnight endpoints do not produce empty cells and all timetables show 07:00 through 22:00", () => {
  const slots = [
    { id: "math", day: 0, start: 550, end: 675 },
    { id: "law", day: 1, start: 1380, end: 1440 },
  ];
  const result = calendarSegments(slots);
  assert.equal(result.length, 2);
  assert.deepEqual(calendarRange(result), { start: 420, end: 1320 });
  assert.deepEqual(calendarSegments([]), []);
  assert.deepEqual(calendarRange([]), { start: 420, end: 1320 });
  assert.deepEqual(calendarRange(calendarSegments([
    { id: "daytime", day: 2, start: 600, end: 720 },
  ])), { start: 420, end: 1320 });
});

test("dated clicks resolve overnight continuations to the original study date", () => {
  const segments = calendarSegments([
    { id: "mon", day: 0, start: 1380, end: 1530 },
    { id: "sun", day: 6, start: 1380, end: 1530 },
    { id: "sun-late", day: 6, start: 1560, end: 1620 },
  ]);
  const week = new Date(2026, 10, 11); // Wednesday in the week beginning 9 November.
  const sessionDate = (id, day) => calendarStudyDate(
    segments.find((segment) => segment.slot.id === id && segment.day === day),
    week,
  );
  assert.equal(sessionDate("mon", 0), "2026-11-09");
  assert.equal(sessionDate("mon", 1), "2026-11-09");
  assert.equal(sessionDate("sun", 6), "2026-11-15");
  assert.equal(sessionDate("sun", 0), "2026-11-08");
  assert.equal(sessionDate("sun-late", 0), "2026-11-08");
  assert.equal(calendarStudyDate(
    segments.find((segment) => segment.slot.id === "sun" && segment.day === 0),
    new Date(2027, 0, 1),
  ), "2026-12-27");
});

test("live marker follows local civil time, including seconds and midnight rollover", async () => {
  const { calendarNow } = await import("../src/lib/weekCalendar.js");
  const mid = calendarNow(new Date(2026, 10, 5, 12, 0, 30), 540, 1080);
  assert.equal(mid.day, 3);
  assert.equal(mid.time, "12:00");
  assert.ok(mid.percent > 33.33 && mid.percent < 33.5);
  assert.equal(mid.outside, null);
  assert.equal(calendarNow(new Date(2026, 10, 8, 23, 59), 0, 1440).day, 6);
  const monday = calendarNow(new Date(2026, 10, 9, 0, 0), 0, 1440);
  assert.equal(monday.day, 0);
  assert.equal(monday.percent, 0);
  assert.equal(
    calendarNow(new Date(2026, 10, 5, 8, 0), 540, 1080).outside,
    "Before shown hours",
  );
  assert.equal(
    calendarNow(new Date(2026, 10, 5, 20, 0), 540, 1080).percent,
    100,
  );
});

test("milestones order open work and exams by date without completed or cancelled work", () => {
  const phase = { subjects: [{ name: "Math", examDate: "2027-03-10", deadlines:
    ["completed", "open", "cancelled"].map(status => ({ name: status, date: "2027-02-01", status })) }] };
  assert.deepEqual(milestones(phase).map(item => item.label), ["Math · open", "Math exam"]);
});

test("visible grid keeps default hours but includes every minute across midnight", () => {
  assert.deepEqual(visibleRange([]), calendarRange());
  const slots = [{ day: 6, start: 1365, end: 1455 }];
  assert.deepEqual(visibleRange(calendarSegments(slots)), { start: 0, end: 1440 });
  assert.deepEqual(visibleRange([{ start: 353, end: 1360 }]), { start: 300, end: 1380 });
});

test("display groups touch only within a civil day and retain original study records", async () => {
  const { groupStudySegments } = await import("../src/lib/weekCalendar.js");
  const segments = calendarSegments([
    { id: "first", day: 0, start: 540, end: 600, subjectId: "math" },
    { id: "second", day: 0, start: 600, end: 660, subjectId: "math", fixed: true },
    { id: "class", day: 0, start: 660, end: 720, subjectId: "math", activity: "lecture" },
    { id: "practice", day: 0, start: 720, end: 780, subjectId: "math", activity: "retrieval" },
    { id: "gap", day: 0, start: 795, end: 840, subjectId: "math" },
    { id: "different", day: 0, start: 840, end: 900, subjectId: "history" },
    { id: "conflict", day: 0, start: 900, end: 960, subjectId: "history", calendarConflict: true },
    { id: "later", day: 0, start: 960, end: 1020, subjectId: "history" },
    { id: "overnight", day: 0, start: 1380, end: 1500, subjectId: "history" },
    { id: "early", day: 1, start: 60, end: 120, subjectId: "history" },
  ]);
  const groups = groupStudySegments(segments);
  assert.deepEqual(groups.map(group => group.members.map(member => member.slot.id)), [
    ["first", "second"], ["class"], ["practice"], ["gap"], ["different"], ["conflict"], ["later"], ["overnight"], ["overnight", "early"],
  ]);
  assert.equal(groups[0].end, 660);
  assert.equal(segments[0].end, 600);
  assert.equal(groups.at(-1).members[0].dayOffset, 1);
});
