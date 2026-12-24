import { cutoffMinutes, planningWindows, requiredBy } from "./allocationEngine.js";
import { studyWindows, validWindow } from "./availability.js";
import { slotsOverlap } from "./planner.js";
import { isGeneratedSession, MAX_STUDY_BLOCK_MINUTES, preserveSession } from "./studyBlocks.js";
import { HALF_HOUR_MINUTES } from "./halfHours.js";

export const locked = s => s.fixed || s.protected;
const startOf = s => s.day * 1440 + s.start;
const endOf = s => s.day * 1440 + s.end;
// studyWindows may split long continuous periods into adjacent 12-hour rows.
function covers(windows, slot, dated) {
  let cursor = dated ? startOf(slot) : slot.start;
  const end = dated ? endOf(slot) : slot.end;
  for (const w of windows) {
    if (dated && startOf(w) <= cursor) cursor = Math.max(cursor, endOf(w));
    if (!dated && w.day === slot.day && w.start <= cursor) cursor = Math.max(cursor, w.end);
    if (cursor >= end) return true;
  }
  return false;
}

function matches(lock, slot) {
  return (lock.id == null || lock.id === slot.id) &&
    lock.subjectId === slot.subjectId && lock.day === slot.day &&
    lock.start === slot.start && lock.end === slot.end &&
    (!lock.fixed || slot.fixed) && (!lock.protected || slot.protected);
}

/** Check the complete candidate against immutable phase data, including locks. */
export function scheduleConstraints(phase, asOf, from, recurring) {
  const locks = phase.slots.filter(locked);
  // A partial refill keeps earlier manual work. It still needs to fit the
  // original availability, and never credits a future deadline.
  const priorManual = phase.slots.filter(s => !locked(s) && preserveSession(s) && startOf(s) < from);
  const windows = phase.availability?.windows ?? [];
  const valid = windows.filter(validWindow);
  const available = studyWindows(valid);
  // No speculative recovery buffers. The current generator permits touching blocks.
  const dated = Boolean(phase.datedWorkload);
  const open = planningWindows({ ...phase, availability: { windows: valid }, slots: [] }, asOf, { recurring });
  const capacity = Array(7).fill(0);
  for (const w of open)
    if (w.end - w.start >= HALF_HOUR_MINUTES) capacity[w.day] += w.end - w.start;
  for (const s of [...locks, ...priorManual])
    if (endOf(s) <= from && covers(available, s, dated)) capacity[s.day] += s.end - s.start;
  const cutoffs = new Map(phase.subjects.map(s => [s.id, cutoffMinutes(s, asOf)]));
  const invalidWindows = valid.length !== windows.length;

  function validate(candidate) {
    const violations = invalidWindows ? [{ code: "invalidAvailability" }] : [];
    for (const { slot } of phase.datedWorkload?.conflicts || [])
      if (slot.academic) violations.push({ code: "academicConflict", id: slot.id, subjectId: slot.subjectId });
    const slots = [];
    const ids = new Set();
    for (const [index, s] of candidate.entries()) {
      const report = code => violations.push({ code, index, id: s?.id });
      if (!s || !Number.isInteger(s.day) || s.day < 0 || s.day > 6 ||
          !Number.isInteger(s.start) || !Number.isInteger(s.end) ||
          s.start < 0 || s.end > 2880 || s.end <= s.start || s.end - s.start > 720) {
        report("invalidDuration");
        continue;
      }
      // Refilled templates retain these rows for ordinary weeks without credit on the holiday.
      if (phase.datedWorkload?.excused?.some(row => matches(row, s))) continue;
      if (!cutoffs.has(s.subjectId)) report("unknownSubject");
      if (s.id != null && ids.has(s.id)) report("duplicateId");
      ids.add(s.id);
      if (s.calendarConflict && !locked(s)) report("academicConflict");
      const original = locks.some(lock => matches(lock, s));
      if (original && locks.some(lock => lock.calendarConflict && matches(lock, s))) report("lockedCalendarConflict");
      if (locked(s) && !original) report("unexpectedLock");
      const earlier = !isGeneratedSession(s) && priorManual.some(m => matches(m, s));
      if (!covers(original || earlier ? available : open, s, dated)) report("outsideAvailability");
      if (isGeneratedSession(s)) {
        if (s.end - s.start > MAX_STUDY_BLOCK_MINUTES) report("blockTooLong");
        if ((s.end - s.start) % HALF_HOUR_MINUTES) report("invalidDuration");
        if (!original && endOf(s) > cutoffs.get(s.subjectId)) report("ineligibleSubject");
      }
      for (const other of slots)
        if (slotsOverlap(s, other.slot))
          violations.push({ code: "overlap", index, otherIndex: other.index });
      slots.push({ slot: s, index });
    }
    for (const lock of locks)
      if (!candidate.some(s => s && matches(lock, s)))
        violations.push({ code: lock.protected ? "mandatoryCommitment" : "lockedSession",
          id: lock.id, subjectId: lock.subjectId, day: lock.day, start: lock.start, end: lock.end });
    return { violations, slots: slots.map(item => item.slot) };
  }
  return { capacity, validate };
}

/** Cumulative due amounts include earlier deadlines. Count the largest prefix
 * deficit once, even when the same minutes would also fulfil the weekly floor. */
export function subjectRequirements(phase, subject, asOf, from, targetMinutes) {
  const due = requiredBy(phase, subject, asOf);
  const min = (subject.minHours ?? 0) * 60;
  const max = subject.maxHours == null ? Infinity : subject.maxHours * 60;
  return (slots, scheduledMinutes) => {
    const future = slots.filter(s => startOf(s) >= from);
    const futureMinutes = future.reduce((sum, s) => sum + s.end - s.start, 0);
    const deadlines = due.map(({ date, cutoff, hours }) => {
      const requiredMinutes = hours * 60;
      const placedMinutes = future.reduce((sum, s) =>
        endOf(s) <= cutoff ? sum + s.end - s.start : sum, 0);
      const missingMinutes = Math.max(0, requiredMinutes - placedMinutes);
      const lateMinutes = Math.min(missingMinutes, futureMinutes - placedMinutes);
      return { date, cutoff, requiredMinutes, placedMinutes, missingMinutes, lateMinutes,
        unscheduledMinutes: missingMinutes - lateMinutes, satisfied: !missingMinutes };
    });
    const deadlineDeficit = Math.max(0, ...deadlines.map(d => d.missingMinutes));
    const belowMinimum = Math.max(0, min - scheduledMinutes);
    const aboveMaximum = Math.max(0, scheduledMinutes - max);
    return {
      subjectId: subject.id, deadlines, belowMinimum, aboveMaximum,
      deadlineShortfallMinutes: deadlineDeficit,
      onTimeMinutes: (deadlines.at(-1)?.requiredMinutes ?? 0) - deadlineDeficit,
      mandatoryViolationMinutes: Math.max(deadlineDeficit, belowMinimum) + aboveMaximum,
      targetMinutes, scheduledMinutes,
      unallocatedMinutes: Math.max(0, targetMinutes - scheduledMinutes),
      excessMinutes: Math.max(0, scheduledMinutes - targetMinutes),
    };
  };
}
