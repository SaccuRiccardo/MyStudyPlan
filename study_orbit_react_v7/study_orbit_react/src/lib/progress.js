import { occursInPhase, datedTime, blockKey, duration, mondayFor, shiftDate } from "./time.js";

/** @brief Count marked hours for one phase and study week, never claiming measured study time. */
export function progressForWeek(phase, blocks, studyDate, journal = {}) {
  const monday = mondayFor(studyDate);
  const bySubject = {};
  let markedHours = 0;
  for (const slot of phase?.slots || []) {
    if (!occursInPhase(phase, shiftDate(monday, slot.day), slot)) continue;
    const key = blockKey(phase.id, shiftDate(monday, slot.day), slot.id);
    if (!blocks[key]?.done) continue;
    const snapshot = journal[key];
    const base = shiftDate(monday, slot.day);
    const hours = snapshot?.start != null
      ? Math.max(0, (datedTime(base, snapshot.end) - datedTime(base, snapshot.start)) / 3600000)
      : duration(slot);
    markedHours += hours;
    bySubject[slot.subjectId] = (bySubject[slot.subjectId] || 0) + hours;
  }
  return { markedHours, bySubject };
}
