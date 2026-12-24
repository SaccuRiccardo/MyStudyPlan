import { lectureOccurrences } from "./lectures.js";
import { dateKey, mondayFor, parseDate, shiftDate } from "./time.js";

export function weekDates(date) {
  const monday = mondayFor(parseDate(date));
  return Array.from({ length: 7 }, (_, day) => dateKey(shiftDate(monday, day)));
}

// Keep dated meetings out of reusable availability presets. The scheduling engine
// reserves the same live meetings and travel on their actual dates.
export function lectureWeek(phase, dates) {
  const meetings = lectureOccurrences(phase).filter(row =>
    dates[row.day] === row.date && Number.isInteger(row.start) && Number.isInteger(row.end) &&
    row.start >= 0 && row.end <= 1440 && row.end > row.start);
  const busy = meetings.filter(row => row.mode === "live").map(row => ({
    ...row, start: Math.max(0, row.start - row.before), end: Math.min(1440, row.end + row.after),
  }));
  return { dates, meetings, busy };
}
