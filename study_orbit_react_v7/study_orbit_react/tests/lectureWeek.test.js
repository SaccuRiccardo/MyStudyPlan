import test from "node:test";
import assert from "node:assert/strict";
import { availableHours, studyWindows } from "../src/lib/availability.js";
import { lectureWeek, weekDates } from "../src/lib/lectureWeek.js";

const meeting = {
  id: "math", subjectId: "algebra", title: "Algebra", activity: "lecture",
  date: "2026-03-23", weekly: true, until: "2026-04-06", mode: "live",
  start: 540, end: 660, before: 30, after: 15, mandatory: true,
};
const phase = { academicType: "lecture", lectures: [meeting] };
const windows = [{ id: "am", kind: "study", day: 0, start: 480, end: 720 }];

test("study hours exclude class and travel only during the selected series", () => {
  const { dates, busy } = lectureWeek(phase, weekDates("2026-03-29"));
  assert.equal(dates[0], meeting.date);
  assert.equal(dates[6], "2026-03-29");
  assert.deepEqual(studyWindows(windows, busy).map(w => [w.start, w.end]), [[480, 510], [675, 720]]);
  assert.equal(availableHours(windows, busy), 1.25);
  assert.equal(availableHours(windows, lectureWeek(phase, weekDates("2026-04-13")).busy), 4);
  assert.equal(availableHours(windows), 4);
});

test("cancelled meetings disappear and changed dates and attendance determine busy time", () => {
  const changes = [
    { original: "2026-03-23", cancelled: true },
    { original: "2026-03-30", date: "2026-03-31", start: 600, end: 720 },
    { original: "2026-04-06", mode: "recording" },
  ];
  const revised = { ...phase, lectures: [{ ...meeting, changes }] };
  assert.deepEqual(lectureWeek(revised, weekDates("2026-03-23")).meetings, []);
  const moved = lectureWeek(revised, weekDates("2026-03-30")).busy;
  assert.deepEqual(moved.map(row => [row.day, row.start, row.end]), [[1, 570, 735]]);
  const recorded = lectureWeek(revised, weekDates("2026-04-06"));
  assert.equal(recorded.meetings.length, 1);
  assert.equal(recorded.busy.length, 0);
});

test("independent study ignores retained lecture dates", () => {
  const week = lectureWeek({ ...phase, academicType: "independent" }, weekDates(meeting.date));
  assert.deepEqual(week.meetings, []);
  assert.equal(availableHours(windows, week.busy), 4);
});
