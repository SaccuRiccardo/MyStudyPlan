// Scheduling controls, not measurements of memory or universal time limits.
// The planner shows these assumptions and the evidence for the activities together.
export const LEARNING_LIMITS = {
  studyMinutes: ["Independent minutes per day", 0, 1440, 180],
  totalMinutes: ["Total academic minutes per day", 0, 1440, 420],
  effortLimit: ["Daily effort-minutes", 0, 14400, 2400],
  recovery: ["Break between activities (min)", 0, 120, 10],
  preview: ["Orientation (min, 0 to skip)", 0, 180, 15],
  check: ["Initial recall (min, 0 to skip)", 0, 180, 15],
  practice: ["Practice or project block (min)", 5, 180, 30],
  gap: ["Minimum days between reviews", 1, 180, 3],
  repeats: ["Later recalls per class", 0, 5, 2],
  lookahead: ["Assessment lead time (days)", 1, 180, 14],
};

export const LEARNING_DEFAULTS = Object.freeze({
  ...Object.fromEntries(Object.entries(LEARNING_LIMITS).map(([name, row]) => [name, row[3]])),
  order: "needs", timing: "preferred",
});
export const learningSettings = phase => ({ ...LEARNING_DEFAULTS, ...phase.learningPolicy });

export function policyError(value) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !Object.hasOwn(LEARNING_DEFAULTS, key)))
    return "Invalid learning policy settings.";
  const settings = { ...LEARNING_DEFAULTS, ...value };
  for (const [name, [label, low, high]] of Object.entries(LEARNING_LIMITS)) {
    const n = settings[name];
    if (!Number.isInteger(n) || n < low || n > high)
      return label + " must be a whole number from " + low + " to " + high + ".";
  }
  if (!["coverage", "needs"].includes(settings.order) || !["preferred", "balanced"].includes(settings.timing))
    return "Choose a learning priority and timing preference.";
  return null;
}

export const FEEDBACK = {
  understanding: ["Understanding", { unclear: "Unclear", developing: "Developing", clear: "Clear" }],
  recall: ["Unaided retrieval", { missed: "Couldn’t recall", partial: "Partial", recalled: "Recalled and checked" }],
  gap: ["Unresolved concepts", { open: "Still unresolved", resolved: "Resolved" }],
  practice: ["Practice preference", { focused: "One method", mixed: "Mix related problem types when ready" }],
};

export function validFeedback(value) {
  return value === undefined || (value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, n]) => {
      if (key === "effort" || key === "actualMinutes")
        return Number.isInteger(n) && n >= 1 && n <= (key === "effort" ? 10 : 1440);
      return Object.hasOwn(FEEDBACK, key) && typeof n === "string" && Object.hasOwn(FEEDBACK[key][1], n);
    }));
}

// The recipe is an extrapolation. Quizzing with correction has classroom evidence
// (Yang et al. 2021, doi:10.1037/bul0000309). Mixing is domain-dependent
// (Brunmair & Richter 2019, doi:10.1037/bul0000209).
export function practicePrompt(activity, mixed = false) {
  switch (activity) {
    case "preparation": return "Preview the objectives, try a question from memory and mark what is unclear.";
    case "labPrep": return "Recall the method, check the lab brief and list questions for the instructor.";
    case "consolidation": return "Close the notes. Reconstruct the main idea and an example, then check and correct them.";
    case "retrieval": return "Answer without notes. Check the answer, repair errors and record what still needs work.";
    case "problems": return mixed
      ? "Mix related problem types. Choose and justify the method before checking each solution."
      : "Try one method without the example. Compare your reasoning with a worked solution and correct errors.";
    case "project": return "Choose a concrete deliverable, produce a draft and check it against the requirements.";
    case "exam": return "Attempt an exam question unaided, mark it and correct the errors.";
    case "cumulative": return "Recall earlier topics without notes, connect them and verify your explanation.";
    case "study": return "Explain one idea from memory, check it and record a question.";
    default: return "Pause to explain a key step from memory. Capture relationships and questions.";
  }
}

// Older drafts stored {} even when the user never configured daily limits.
export const limitsWeeklyFill = phase => phase.limitWeeklyFill ??
  ["studyMinutes", "totalMinutes", "effortLimit", "recovery"].some(key =>
    Object.hasOwn(phase.learningPolicy || {}, key));
