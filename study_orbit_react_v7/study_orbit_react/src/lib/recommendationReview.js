import { recommendStudyPlan, recommendationSnapshot, needsRecommendationRecalculation } from "./recommendationEngine.js";
import { optimiseTimetable } from "./fillTimetable.js";
import { mondayIndex, parseDate } from "./time.js";

export function assessReview(phase, day, stored, academicCalendar) {
  const snapshot = recommendationSnapshot(phase, day);
  const calendarKey = academicCalendar && JSON.stringify(academicCalendar);
  const same = stored?.calendarKey === calendarKey && stored?.snapshot?.phase?.id === phase.id &&
    !needsRecommendationRecalculation(stored.snapshot, phase, day);
  const previous = same ? stored.previous : stored?.snapshot?.phase?.id === phase.id ? stored.snapshot : snapshot;
  // Older phases do not record goal provenance. The phase editor treats
  // their existing targets as manual, so apply the same rule during review.
  const inputs = phase.manualTargets == null ? { ...phase, manualTargets:
    Object.fromEntries(Object.keys(phase.targetHours ?? {}).map(id => [id, true])) } : phase;
  const report = recommendStudyPlan(inputs, { asOf: day, previous, academicCalendar });
  const actionable = report.meaningful || report.status === "infeasible";
  const proposal = JSON.stringify([report.allocation.targetHours, report.allocation.errors,
    report.deadlineShortfalls, report.comparisons.map(row => row.currentPriority?.eligible)]);
  const stillDeclined = ["dismissed", "rejected"].includes(stored?.status) &&
    stored.calendarKey === calendarKey && stored.proposal === proposal && !needsRecommendationRecalculation(stored.snapshot, phase, stored.snapshot.asOf);
  const status = same || stillDeclined ? stored.status : actionable ? "pending" : "unchanged";
  return { report, record: { snapshot, previous, status, proposal, calendarKey } };
}

export function hoursDraft(phase, review, day) {
  if (!review.report.allocation.targetHours ||
      needsRecommendationRecalculation(review.record.snapshot, phase, day)) return null;
  return structuredClone({ ...phase, targetHours: review.report.allocation.targetHours,
    totalTarget: review.report.allocation.totalTarget });
}

// The planner stores recurring session IDs. Protect any ID carrying dated work
// and earlier study days while exploring the rest of the week.
export function previewReview(phase, review, day, blocks, journal, academicCalendar) {
  if (review.record.calendarKey !== (academicCalendar && JSON.stringify(academicCalendar))) return null;
  const draft = hoursDraft(phase, review, day);
  if (!draft) return null;
  const history = new Set(Object.values(journal || {}).filter(e => e?.phaseId === phase.id).map(e => e.slotId));
  const prefix = phase.id + ":";
  for (const key of Object.keys(blocks || {}))
    if (key.startsWith(prefix)) history.add(key.slice(prefix.length + 11));
  const weekday = mondayIndex(parseDate(day));
  draft.slots = draft.slots.map(slot => history.has(slot.id) || slot.day < weekday
    ? { ...slot, fixed: true } : slot);
  return optimiseTimetable(draft, { asOf: day, academicCalendar });
}
