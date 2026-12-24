import { isClass } from "./lectures.js";
import { dateKey, mondayFor, shiftDate } from "./time.js";

/** Split recurring study-day slots into civil calendar days, including Sunday wrap. */
export function calendarSegments(slots) {
  return slots
    .flatMap((slot) => {
      const segments = [];
      for (let cursor = slot.start; cursor < slot.end;) {
        const offset = Math.floor(cursor / 1440);
        const end = Math.min(slot.end, (offset + 1) * 1440);
        segments.push({
          slot,
          day: (slot.day + offset) % 7,
          dayOffset: offset,
          start: cursor % 1440,
          end: end - offset * 1440,
          continued: cursor !== slot.start,
        });
        cursor = end;
      }
      return segments;
    })
    .sort((a, b) => a.day - b.day || a.start - b.start);
}

/** Show 07:00 through 22:00, even when the timetable is empty. */
export function calendarRange() {
  return { start: 420, end: 1320 };
}

/** Resolve a visible segment to its originating study date, including last Sunday's continuation. */
export function calendarStudyDate(segment, weekDate) {
  return dateKey(
    shiftDate(mondayFor(weekDate), segment.day - segment.dayOffset),
  );
}

/** Place the local clock on its civil day; clamp before/after the visible hours explicitly. */
export function calendarNow(now, start, end) {
  const minutes =
    now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  return {
    day: (now.getDay() + 6) % 7,
    percent: Math.max(
      0,
      Math.min(100, ((minutes - start) / (end - start)) * 100),
    ),
    time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    outside:
      minutes < start
        ? "Before shown hours"
        : minutes > end
          ? "After shown hours"
          : null,
  };
}

/** Keep open work visible even when its due date has passed. */
export function milestones(phase) {
  return phase.subjects.flatMap(subject => [
    ...(subject.examDate ? [{ date: subject.examDate, label: subject.name + " exam", exam: true }] : []),
    ...(subject.deadlines ?? []).filter(d => d.status === "open" && d.date)
      .map(d => ({ date: d.date, label: subject.name + " · " + d.name })),
  ]).sort((a, b) => a.date.localeCompare(b.date));
}

/** Extend the standard grid to whole hours when a civil-day segment falls outside it. */
export function visibleRange(segments) {
  const range = calendarRange();
  for (const { start, end } of segments) {
    range.start = Math.min(range.start, Math.floor(start / 60) * 60);
    range.end = Math.max(range.end, Math.ceil(end / 60) * 60);
  }
  return range;
}

/** Use each occurrence's actual week, including a previous Sunday's overnight block. */
export function datedCalendarSegments(schedule, weekDate) {
  const monday = mondayFor(weekDate);
  return Array.from({ length: 8 }, (_, offset) => offset - 1).flatMap((offset) => {
    const base = shiftDate(monday, offset);
    return calendarSegments(schedule.slotsOn(base))
      .filter((segment) => offset + segment.dayOffset >= 0 && offset + segment.dayOffset < 7)
      .map((segment) => ({ ...segment, date: dateKey(base) }));
  });
}

/** Combine touching study segments for display while preserving each original
 * occurrence. Classes, recordings and calendar conflicts retain their own cards. */
export function groupStudySegments(segments) {
  const groups = [];
  for (const segment of [...segments].sort((a, b) => a.day - b.day || a.start - b.start)) {
    const previous = groups.at(-1);
    const subject = segment.slot.subjectId;
    if (subject && previous?.slot.subjectId === subject && previous.day === segment.day &&
        previous.end === segment.start &&
        [previous.slot, segment.slot].every(slot => !slot.calendarConflict && !isClass(slot.activity))) {
      previous.end = segment.end;
      previous.members.push(segment);
    } else {
      groups.push({ ...segment, members: [segment] });
    }
  }
  return groups;
}
