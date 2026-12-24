import { DAYS, formatSlotTime } from "./time.js";
import { studyWindows } from "./availability.js";

const range = row => formatSlotTime(row.start) + "–" + formatSlotTime(row.end);
const name = (phase, id) => phase.subjects.find(s => s.id === id)?.name || "Unassigned";
const label = (phase, slot) => [name(phase, slot.subjectId), slot.title, DAYS[slot.day], range(slot)].filter(Boolean).join(" · ");

// Violation indices refer to the preserved candidate, not the original timetable.
export function explainViolations(phase, fixed, violations) {
  const available = studyWindows(phase.availability?.windows || []);
  return violations.map(v => {
    const conflict = phase.datedWorkload?.conflicts.find(c => c.slot.id === v.id);
    const slot = fixed[v.index] || conflict?.slot || v;
    const prefix = slot.day == null ? "Timetable" : label(phase, slot);
    const move = slot.protected ? "Adjust the protected commitment or its availability." :
      slot.fixed ? "Unlock the session before moving it." : "Move or shorten the session.";
    switch (v.code) {
      case "outsideAvailability": {
        const times = available.filter(w => w.day === slot.day).map(range);
        return prefix + " falls outside the study windows for Fill. " + DAYS[slot.day] +
          " windows after restrictions: " + (times.join(", ") || "none") + ". Extend study time or change the session. " + move;
      }
      case "overlap": return prefix + " overlaps " + label(phase, fixed[v.otherIndex]) + ". " + move;
      case "academicConflict":
      case "lockedCalendarConflict":
        return prefix + (v.code === "lockedCalendarConflict" ? " has a locked calendar conflict" : " conflicts with the calendar") + (conflict ? " on " + conflict.date : "") +
          ". Check class times, travel, scheduled tasks and unavailable dates. " + (slot.academic ? "Edit the meeting or task in Classes." : move);
      case "invalidAvailability": return "Correct the invalid study or unavailable window before filling.";
      case "unknownSubject": return prefix + " has no matching subject. Choose a subject in Timetable.";
      case "duplicateId": return prefix + " has a duplicate identifier. Remove and recreate the duplicate row.";
      case "invalidDuration": return prefix + " has an invalid duration. Check the end time and day offset.";
      case "blockTooLong": return prefix + " exceeds the generated block limit. Split it in Timetable.";
      case "ineligibleSubject": return prefix + " is outside the subject’s eligible dates. Check its exam and study status.";
      default: return prefix + " failed the " + v.code + " check. Review the locked or protected commitment.";
    }
  });
}

export function remainingWork(phase, evaluation) {
  return evaluation.subjects.flatMap(s => {
    const gaps = [];
    if (s.unallocatedMinutes) gaps.push(s.unallocatedMinutes + " min short of goal");
    if (s.belowMinimum) gaps.push(s.belowMinimum + " min below minimum");
    if (s.aboveMaximum) gaps.push(s.aboveMaximum + " min above maximum");
    for (const due of s.deadlines.filter(d => d.missingMinutes))
      gaps.push(due.placedMinutes + " of " + due.requiredMinutes + " min by " + due.date);
    const weekly = Math.round((phase.targetHours[s.subjectId] || 0) * 60);
    if (weekly !== s.targetMinutes)
      gaps.push("calendar-adjusted goal " + s.targetMinutes + " min (weekly goal " + weekly + " min)");
    return gaps.length ? [name(phase, s.subjectId) + " · " + s.scheduledMinutes + " min scheduled · " + gaps.join(" · ")] : [];
  });
}

export function dailyRestrictions(days) {
  return days.flatMap(({ date, remaining, usable, budget, limits, recovery, unavailable }) => {
    if (unavailable) return [date + " · " + unavailable];
    if (remaining === usable) return [];
    const cap = limits.length ? " Budget " + budget + " min due to " + limits.join(" and ") + "." : "";
    return [date + " · " + remaining + " min free after commitments and breaks. " + usable +
      " min fit in 30-minute blocks with " + recovery + " min breaks." + cap];
  });
}
