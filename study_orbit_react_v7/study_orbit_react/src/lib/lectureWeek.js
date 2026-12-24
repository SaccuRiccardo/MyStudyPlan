import { EFFECTS, eventsOn, isHoliday } from "./academicCalendar.js";
import { createDatedSchedule } from "./datedSchedule.js";
import { studyWindows } from "./availability.js";
import { lectureOccurrences, withinPeriod } from "./lectures.js";
import { dateKey, mondayFor, parseDate, shiftDate } from "./time.js";

export function weekDates(date) {
  const monday = mondayFor(parseDate(date));
  return Array.from({ length: 7 }, (_, day) => dateKey(shiftDate(monday, day)));
}

// Keep dated meetings out of reusable availability presets. The scheduling engine
// reserves the same live meetings and travel on their actual dates.
export function lectureWeek(phase, dates, calendar) {
  const meetings = lectureOccurrences(phase, calendar).filter(row =>
    dates[row.day] === row.date && Number.isInteger(row.start) && Number.isInteger(row.end) &&
    row.start >= 0 && row.end <= 1440 && row.end > row.start);
  const busy = meetings.filter(row => row.mode === "live").map(row => ({
    ...row, start: Math.max(0, row.start - row.before), end: Math.min(1440, row.end + row.after),
  }));
  const holidays = dates.flatMap((date, day) => eventsOn(calendar, date).filter(isHoliday)
    .map(event => ({ day, date, title: event.title, effect: EFFECTS[event.effect] })));
  const windows = phase.availability?.windows || [];
  let usable = studyWindows(windows, busy);
  const outside = dates.map(date => !withinPeriod(phase, date));
  if (holidays.length || outside.some(Boolean)) {
    // Resolve the editable template without adding existing timetable slots to availability.
    const schedule = createDatedSchedule({ ...phase, slots: [] }, calendar);
    usable = dates.flatMap((date, day) => {
      const row = schedule.day(parseDate(date));
      return row.optional ? [] : row.usable.map((window, i) => ({ ...window, day, id: date + "-" + i }));
    });
  }
  const hours = usable.reduce((total, row) => total + row.end - row.start, 0) / 60;
  return { dates, meetings, busy, holidays, usable, hours, outside };
}
