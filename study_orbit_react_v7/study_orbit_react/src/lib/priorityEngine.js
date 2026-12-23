const tierEffort = { SS: 10, S: 8, A: 5, B: 2 };
const importance = { low: 0.4, normal: 0.7, high: 1 };
const validEffort = (n) => Number.isInteger(n) && n >= 1 && n <= 10;

/** Tier values are starting points only. Reading an older plan never edits it. */
export function effortOf(subject) {
  if (validEffort(subject.effort)) return subject.effort;
  return Object.hasOwn(tierEffort, subject.tier) ? tierEffort[subject.tier] : 5;
}

// Encode civil dates at UTC midnight solely to count days across DST changes.
// Reject rolled-over dates such as February 30 and non-canonical input.
function dayNumber(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000"))
    return NaN;
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date
    ? time / 86400000
    : NaN;
}

export function daysBetween(from, to) {
  return dayNumber(to) - dayNumber(from);
}

/** Scores are relative weights, independent of capacity and of other subjects. */
export function priorityOf(subject, asOf) {
  const today = dayNumber(asOf);
  if (!Number.isFinite(today)) throw new RangeError("Choose a valid priority date.");
  const base = 1 + 0.2 * (effortOf(subject) - 1);
  const days = dayNumber(subject.examDate) - today;
  const urgency = days >= 0 ? 3 * 2 ** (-days / 10) : 0;
  const eligible =
    (subject.studyStatus ?? "active") === "active" &&
    (!subject.examDate || days > 0 || subject.continueAfterExam === true);

  // Sum log complements so even distant contributions survive rounding.
  // A high-importance item due today gives log(0), hence exactly the cap.
  let logRemaining = 0;
  let overdue = false;
  for (const item of subject.deadlines ?? []) {
    if (item.status !== "open") continue;
    const left = dayNumber(item.date) - today;
    if (!Number.isFinite(left)) continue; // An unfinished draft has no due date yet.
    if (left < 0) overdue = true;
    const weight = Object.hasOwn(importance, item.importance)
      ? importance[item.importance]
      : importance.normal;
    const fraction = weight * 2 ** (-Math.max(0, left) / 5);
    logRemaining += Math.log1p(-fraction);
  }
  const boost = logRemaining === 0 ? 0 : -2 * Math.expm1(logRemaining);
  return { score: eligible ? base + urgency + boost : 0, base, urgency, boost, eligible, overdue };
}

/** Validate optional metadata at the draft and storage boundaries, including dates on closed items. */
export function priorityErrors(phase) {
  const errors = [];
  if (phase.smartPlanning !== undefined && typeof phase.smartPlanning !== "boolean")
    errors.push("Choose whether to use smart planning.");
  for (const subject of phase.subjects ?? []) {
    const name = subject.name || "Subject";
    if (subject.effort !== undefined && !validEffort(subject.effort))
      errors.push(`${name} needs a whole effort rating from 1 to 10.`);
    if (subject.examDate !== undefined && subject.examDate !== "" && !Number.isFinite(dayNumber(subject.examDate)))
      errors.push(`Choose a valid exam date for ${name} or clear it.`);
    if (subject.studyStatus !== undefined && !["active", "paused", "completed", "excluded"].includes(subject.studyStatus))
      errors.push(`Choose a study status for ${name}.`);
    if (subject.continueAfterExam !== undefined && typeof subject.continueAfterExam !== "boolean")
      errors.push(`Choose whether to continue ${name} after its exam.`);
    if (subject.deadlines === undefined) continue;
    if (!Array.isArray(subject.deadlines)) {
      errors.push(`${name} needs a list of deadlines.`);
      continue;
    }
    const ids = new Set();
    for (const item of subject.deadlines) {
      if (typeof item?.id !== "string" || !item.id.trim() || ids.has(item.id)) {
        errors.push(`Each deadline for ${name} needs a unique ID.`);
        continue;
      }
      ids.add(item.id);
      if (typeof item.name !== "string" || !item.name.trim())
        errors.push(`Name each deadline for ${name}.`);
      if (!Number.isFinite(dayNumber(item.date)))
        errors.push(`Choose a valid deadline date for ${name}.`);
      if (typeof item.importance !== "string" || !Object.hasOwn(importance, item.importance))
        errors.push(`Choose a deadline importance for ${name}.`);
      if (!["open", "completed", "cancelled"].includes(item.status))
        errors.push(`Choose a deadline status for ${name}.`);
      if (item.requiredHours !== undefined &&
          (typeof item.requiredHours !== "number" || item.requiredHours < 0 ||
           !Number.isSafeInteger(item.requiredHours * 2)))
        errors.push(`Use nonnegative whole or half hours for ${name} deadlines.`);
    }
  }
  return errors;
}
