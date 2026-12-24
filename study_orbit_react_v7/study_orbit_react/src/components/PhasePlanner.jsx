import { limitsWeeklyFill, learningSettings } from "../lib/learningPolicy.js";
import { dailyRestrictions, remainingWork } from "../lib/timetableDiagnostics.js";
import { lectureWeek, weekDates } from "../lib/lectureWeek.js";
import LecturePlanner from "./LecturePlanner.jsx";
import { AcademicTotals } from "./LectureOverview.jsx";
import { PHASE_TYPES, STUDY_TYPES, isLecture, lectureError, lectureOccurrences, learningTasks } from "../lib/lectures.js";
import { changedStudy } from "../lib/learningPlan.js";
import { WorkloadSummary } from "./AcademicCalendar.jsx";
import { calendarConflicts, previewCalendarWeek } from "../lib/calendarReview.js";
import {
  copyAvailabilityRows,
  assignedTimetable,
  syncAvailabilityRows,
  splitTimetableRow,
} from "../lib/manualTimetable.js";
import { roundHalfHours, isHalfHourGoal } from "../lib/halfHours.js";
import { boundsErrors, weeklyLimitErrors, weeklyFillCapacity } from "../lib/allocationEngine.js";
import { isGeneratedSession, preserveSession } from "../lib/studyBlocks.js";
import AvailabilityEditor from "./AvailabilityEditor.jsx";
import { Preferences, TemplateDetails } from "./PlanningDetails.jsx";
import PriorityEditor from "./PriorityEditor.jsx";
import { effortOf, priorityErrors, priorityOf } from "../lib/priorityEngine.js";
import {
  availableHours,
  starterWindows,
  presetErrors,
  studyWindows,
} from "../lib/availability.js";
import {
  useAvailability,
  suggestForAvailability,
  suggestTimetable,
  flexibleErrors,
  planningWarnings,
} from "../lib/flexiblePlanner.js";
import { useDialog } from "../hooks/useDialog.js";
import { useEffect, useMemo, useState, useRef } from "react";
import {
  BookOpen,
  GraduationCap,
  X,
  ChevronLeft,
  ChevronRight,
  Plus,
  Sparkles,
  Trash2,
  LockKeyhole,
  Unlock,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { DAYS, dateKey, duration, formatHours, formatSlotTime, mondayFor, parseDate } from "../lib/time.js";
import {
  clone,
  freshPhase,
  flexibleStudySubject,
  priorityLabel,
  STUDY_PRIORITIES,
  forgetAutoFillGroup,
  hoursBySubject,
  scheduledHours,
  subjectName,
  SUBJECT_COLORS,
  targetSum,
  TIERS,
  uid,
} from "../lib/planner.js";

const PATHS = {
  independent: [-1, 0, 1, 2, 3, 4],
  lecture: [0, "classes", -1, 1, 2, 3, 4],
};
const STEP_NAMES = {
  [-1]: "Availability", 0: "Subjects", classes: "Classes", 1: "Priorities",
  2: "Study needs", 3: "Timetable", 4: "Review",
};
/** @brief Split study-day minutes into a clock input and explicit day offset. */
function timeParts(value) {
  return {
    time: `${String(Math.floor((value % 1440) / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`,
    offset: String(Math.floor(value / 1440)),
  };
}
/** @brief Give each planner step a clear task heading. */
function title(step, lecture) {
  if (step === "period") return "What kind of period are you planning?";
  if (step === "classes") return "When are your classes?";
  if (lecture && step === -1) return "When can you study around classes?";
  if (step === -1) return "When can you study this semester?";
  return [
    "What are you studying?",
    "Choose your study effort",
    "What does each subject need?",
    "Create your weekly rhythm",
    "Does the plan feel right?",
  ][step];
}
/** @brief Explain the decision the user makes at each planner step. */
function description(step, lecture) {
  if (step === "period") return "Choose a starting point for this phase. You can change it later.";
  if (lecture && step === 2) return "Suggest weekly goals from your available study time. Fill prefers sessions of at least 90 minutes when possible.";
  if (lecture && step === 0) return "Add the courses you attend and any other subjects you want to study.";
  if (step === "classes") return "Choose a course, then drag over its hours or use + for exact times. Select a class to edit it.";
  if (lecture && step === -1) return "Draw your weekly study time. Live classes and travel take priority on the dates they occur.";
  if (step === -1)
    return "Mark your weekly study time and block other commitments, or choose a saved preset.";
  return [
    "Add any course, project or regular study activity. Choose from your library or add a new subject. Renaming a subject updates its name everywhere.",
    "Set cognitive effort, exam dates and deadlines. Higher priorities receive more suggested time.",
    "Suggest weekly hours, adjust any goals, then choose Fill timetable to optimise your draft. Continue skips automatic filling.",
    "Review or edit sessions, then continue to check time and deadlines. +1 day supports studying after midnight.",
    "Review your available time, subject goals and proposed sessions. A partial plan is fine; conflicts still need correcting.",
  ][step];
}

/** @brief Keep an independent availability-first semester draft; unmet goals remain warnings, not save barriers. */
export default function PhasePlanner({
  initialPhase,
  phases,
  library = [],
  presets = [],
  initialPreset = null,
  academicCalendar,
  previewDate,
  blocks = {},
  manageLectures,
  journal,
  startLearning,
  onSavePreset,
  mode,
  onSave,
  onClose,
}) {
  const [draft, setDraft] = useState(() => {
    const phase = initialPhase ? clone(initialPhase) : { ...freshPhase(), smartPlanning: true };
    phase.academicType ??= "independent";
    // Existing plans predate goal provenance. Keep those goals until the user
    // explicitly allows suggestions to replace them.
    phase.manualTargets = Object.fromEntries(
      phase.subjects.map(({ id }) => [
        id,
        phase.manualTargets == null
          ? Object.hasOwn(phase.targetHours, id)
          : phase.manualTargets[id] === true,
      ]),
    );
    phase.targetHours = Object.fromEntries(
      phase.subjects.map((subject) => [
        subject.id,
        roundHalfHours(phase.targetHours[subject.id] || 0),
      ]),
    );
    if (!phase.availability) {
      const windows = initialPhase
        ? phase.slots.map((slot) => ({
            id: uid(),
            day: slot.day,
            start: slot.start,
            end: slot.end,
            kind: "study",
          }))
        : [];
      return copyAvailabilityRows(
        useAvailability(
          phase,
          initialPreset || { name: "My semester week", windows },
        ),
      );
    }
    return copyAvailabilityRows({ ...phase, planningMode: "flexible" });
  });
  const [acceptedCalendarConflict, setAcceptedCalendarConflict] = useState(false);
  const lecture = isLecture(draft);
  const steps = lecture ? PATHS.lecture : PATHS.independent;
  const [step, setStep] = useState(manageLectures ? "classes" :
    ["duplicate", "recommendation"].includes(mode) ? 4 : mode === "create" ? "period" : steps[0]);
  const choosing = step === "period";
  const stepIndex = steps.indexOf(step);
  const stepName = id => lecture && id === -1 ? "Study time" : STEP_NAMES[id];
  const [visited, setVisited] = useState(mode === "create" ? 0 : steps.length - 1);
  const [subjectText, setSubjectText] = useState("");
  const [presetNotice, setPresetNotice] = useState("");
  const [error, setError] = useState("");
  const [suggestedHours, setSuggestedHours] = useState(() =>
    mode === "recommendation" ? draft.targetHours : {});
  const [filling, setFilling] = useState(false);
  const [diagnosis, setDiagnosis] = useState(null);
  const diagnosisRef = useRef(null);
  function explain(title, messages, destinations) {
    setError("");
    setFillNotice("");
    setDiagnosis({ title, messages, destinations });
  }
  useEffect(() => {
    if (diagnosis && !filling) {
      diagnosisRef.current?.focus({ preventScroll: true });
      diagnosisRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [diagnosis, filling]);
  const [fillNotice, setFillNotice] = useState("");
  const asOf = dateKey(new Date());
  const [classOptions, setClassOptions] = useState({ weekly: true });
  const [weekDate, setWeekDate] = useState(() => {
    const date = previewDate || asOf;
    return draft.period && (date < draft.period.from || date > draft.period.until) ? draft.period.from : date;
  });
  const week = useMemo(() => lecture && (step === "classes" || step === -1)
    ? { ...lectureWeek(draft, weekDates(weekDate), academicCalendar), selectedDate: weekDate, setWeekDate } : null, [lecture, step, draft, weekDate, academicCalendar]);
  const [fillFrom, setFillFrom] = useState(() => dateKey(mondayFor(draft.period || manageLectures ? parseDate(weekDate) : new Date())));
  const effortLabel = (subject) => draft.smartPlanning
    ? `Effort ${effortOf(subject)}/10 · Priority ${priorityOf(subject, asOf).score.toFixed(2)}`
    : priorityLabel(subject.tier);
  /** @brief Apply an isolated edit to the current planner draft. */
  const update = (fn) => {
    setDiagnosis(null);
    setAcceptedCalendarConflict(false);
    setFillNotice("");
    setDraft((current) => {
      const next = clone(current);
      return syncAvailabilityRows(fn(next) || next);
    });
    setError("");
  };
  /** @brief Confirm before discarding unsaved planner configuration. */
  const close = () => {
    if (window.confirm("Close the planner? Unsaved changes will be lost."))
      onClose();
  };
  /** @brief Add a new subject or reuse its existing library identity. */
  const addSubject = (event) => {
    event.preventDefault();
    const name = subjectText.trim();
    if (!name) return;
    if (draft.subjects.some((s) => s.name.toLowerCase() === name.toLowerCase()))
      return setError("That subject already exists.");
    const shared = library.find(
      (s) => s.name.toLowerCase() === name.toLowerCase(),
    );
    update((d) => {
      const id = shared?.id || uid();
      d.subjects.push(
        shared
          ? clone(shared)
          : {
              id,
              name,
              tier: "A",
              color: SUBJECT_COLORS[d.subjects.length % SUBJECT_COLORS.length],
            },
      );
      d.targetHours[id] = 0;
    });
    setSubjectText("");
  };
  /** @brief Remove a phase member while guarding protected commitments. */
  const removeSubject = (subject) => {
    if ([...(draft.lectures || []), ...(draft.learningTasks || [])].some(item => item.subjectId === subject.id))
      return setError("Remove this subject’s classes and learning tasks first.");
    if (draft.slots.some((s) => s.protected && s.subjectId === subject.id))
      return setError("A protected mandatory block uses this subject.");
    update((d) => {
      for (const slot of d.slots.filter((s) => s.subjectId === subject.id))
        forgetAutoFillGroup(d, slot.id);
      d.subjects = d.subjects.filter((s) => s.id !== subject.id);
      d.slots = d.slots.filter((s) => s.subjectId !== subject.id);
      delete d.targetHours[subject.id];
      delete d.manualTargets[subject.id];
    });
  };
  /** @brief Edit a flexible block and discard stale auto-fill capacity metadata. */
  const changeSlot = (slotId, patch) => {
    const slot = draft.slots.find((item) => item.id === slotId);
    if (!slot || slot.protected || (slot.fixed && patch.fixed !== false))
      return;
    if (patch.fixed && !slot.subjectId)
      return setError("Choose a subject before locking this session.");
    if (patch.fixed && (slot.end <= slot.start || slot.end - slot.start > 720))
      return setError(
        "The end must be after the start and each session must be at most 12 hours. For overnight study, set the end to +1 day before locking.",
      );
    update((d) => {
      const item = d.slots.find((item) => item.id === slotId);
      forgetAutoFillGroup(d, slotId);
      Object.assign(item, patch);
      if (patch.fixed === undefined) item.generated = false;
    });
  };
  /** @brief Convert the time input and day offset into study-day minutes. */
  const changeTime = (slot, field, time, offset) => {
    if (!time) return;
    const [h, m] = time.split(":").map(Number);
    changeSlot(slot.id, { [field]: Number(offset) * 1440 + h * 60 + m });
  };
  /** @brief Append an editable block to the selected study day. */
  const addSlot = (day) => {
    const available = studyWindows(
      draft.availability?.windows || [],
      draft.slots,
    ).find((window) => window.day === day && window.end - window.start >= 30);
    if (!available) {
      const freeRow = draft.slots.find(
        (slot) =>
          slot.day === day &&
          !slot.subjectId &&
          !slot.fixed &&
          !slot.protected &&
          slot.end - slot.start >= 2,
      );
      if (freeRow) {
        update((d) => splitTimetableRow(d, freeRow.id));
        return;
      }
    }
    const start =
      available?.start ??
      Math.max(
        540,
        ...draft.slots
          .filter((slot) => slot.day === day)
          .map((slot) => slot.end),
      );
    if (start >= 2880)
      return setError(
        `${DAYS[day]} already reaches the end of +1 day. Shorten or split a session, or add time on another day.`,
      );
    update((d) => {
      d.slots.push({
        id: uid(),
        day,
        start,
        end: Math.min(start + 120, available?.end ?? 2880),
        subjectId: "",
        fixed: false,
      });
    });
  };
  const selectSubject = (subject) => {
    if (draft.subjects.some((item) => item.id === subject.id)) {
      removeSubject(subject);
    } else {
      update((phase) => {
        phase.subjects.push(clone(subject));
        phase.targetHours[subject.id] = 0;
      });
    }
  };
  const flexibleSubject =
    draft.subjects.find((subject) => subject.kind === "flexible") ||
    library.find((subject) => subject.kind === "flexible");
  const dialogRef = useRef(null);
  useDialog(dialogRef, close);
  const stepTitle = useRef(null);
  useEffect(() => {
    if (!filling) stepTitle.current?.focus({ preventScroll: true });
  }, [step, filling]);
  /** @brief Search for a fill after painting feedback; locks are validated and preserved verbatim. */
  const fill = async () => {
    if (!targetSum(draft) && !draft.slots.some(preserveSession) && !draft.subjects.some(s => s.minHours || s.deadlines?.some(d => d.requiredHours)))
      return setError("Suggest hours or enter a weekly goal in Study needs before filling.");
    const preserved = draft.slots.filter(preserveSession);
    const errors = flexibleErrors({
      ...draft,
      name: draft.name || "Draft",
      slots: preserved,
    });
    if (errors.length) return explain("Fix these conflicts before filling", errors, [3, -1, 0]);
    if (lectureError(draft)) return setError(lectureError(draft));
    if (!fillFrom) return setError("Choose a start date for Fill in Study needs.");
    const limits = draft.subjects.flatMap(weeklyLimitErrors);
    if (limits.length) return explain("Check weekly limits", limits, [2]);
    setDiagnosis(null);
    setAcceptedCalendarConflict(false);
    setFilling(true);
    setError("");
    setFillNotice("");
    try {
      await new Promise((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0)),
      );
      const { phase: next, report } = suggestTimetable(draft, {
        academicCalendar: isLecture(draft) ? academicCalendar : undefined,
        asOf: fillFrom, recurring: parseDate(fillFrom).getDay() === 1,
      });
      const { status, evaluation, reason } = report;
      if (!evaluation.valid)
        return explain("Fill stopped · your draft is unchanged", report.diagnostics, [3, -1, "classes", 2]);
      const outcome = {
        complete: "All weekly goals and requirements covered.",
        infeasible: reason,
        "budget-exhausted": "Search limit reached. A complete timetable may still be possible.",
        "not-found": "No complete timetable found. A different arrangement may work.",
      }[status];
      if (status !== "complete") {
        explain("Partial timetable · " + fillFrom, [
          outcome, ...remainingWork(next, evaluation),
          ...dailyRestrictions(report.dailyLimits),
          ...(reason ? [] : ["Try adding an earlier study window, moving a preserved session or adjusting a goal. Then run Fill timetable again."]),
          ...(lecture && limitsWeeklyFill(draft) ? ["Review daily limits and breaks in Classes → Learning tasks, recordings and workload settings → Workload, practice and timing."] : []),
        ], [2, -1, 1, "classes", 3]);
      }
      setDraft(copyAvailabilityRows(next));
      setStep(3);
      setVisited((value) => Math.max(steps.indexOf(3), value));
      setFillNotice(
        [
          `Scheduled ${formatHours(scheduledHours(next))}h from ${fillFrom}. Kept ${preserved.length} manual or locked session${preserved.length === 1 ? "" : "s"}.`,
          status === "complete" && outcome,
          `${evaluation.unallocatedMinutes} min unallocated.`,
          evaluation.excessMinutes ? `${evaluation.excessMinutes} min above goals.` : "",
          `Estimated focus time is ${formatHours(evaluation.productiveMinutes / 60)}h after planning and breaks.`,
          ...(status === "complete" ? boundsErrors(next, fillFrom, academicCalendar) : []),
        ].filter(Boolean).join(" "),
      );
    } catch (error) {
      setError(`Could not fill the timetable: ${error.message}`);
    } finally {
      setFilling(false);
    }
  };
  /** @brief Validate each wizard stage and save only a consistent final plan. */
  const goNext = () => {
    if (step !== 0 && academicIssue) return setError(academicIssue);
    if (step === 1 && priorityErrors(draft).length)
      return setError(priorityErrors(draft)[0]);
    if (step === "classes" && draft.period && week.outside.every(Boolean))
      setWeekDate(draft.period.from);
    if (step === -1) {
      const errors = presetErrors(draft.availability);
      if (errors.length) return setError(errors[0]);
      if (lecture && mode === "create" && visited < steps.indexOf(2) && !week.outside.every(Boolean))
        setFillFrom(week.dates.find((_, index) => !week.outside[index]));
      setDraft((current) => copyAvailabilityRows(current));
    }
    if (step === 0 && subjectText.trim()) return setError("Add the typed subject or clear its name before continuing.");
    if (step === 0 && !draft.subjects.length)
      return setError("Add at least one subject.");
    if (step === 2 || step === 4) {
      const limits = draft.subjects.flatMap(weeklyLimitErrors);
      if (limits.length) return explain("Check weekly limits", limits, [2]);
    }
    if (step === 2) {
      if (
        draft.subjects.some(
          (subject) => !isHalfHourGoal(draft.targetHours[subject.id]),
        )
      )
        return setError(
          "Use whole or half hours for each subject (12, 12.5, 13…).",
        );
    }
    if (step === 4) {
      const saved = assignedTimetable(draft);
      const errors = flexibleErrors(saved);
      if ((lockedCalendarConflicts.length || studyChanges.length) && !acceptedCalendarConflict)
        return setError("Review the dated study changes and calendar conflicts before saving.");
      if (errors.length) return explain("Fix these issues before saving", errors, [3, -1, 2, 0]);
      onSave({ ...saved, totalTarget: targetSum(saved) });
      return;
    }
    setStep(steps[stepIndex + 1]);
    setVisited((value) => Math.max(value, stepIndex + 1));
    setError("");
  };
  const assigned = useMemo(() => assignedTimetable(draft), [draft]);
  const academicIssue = lectureError(assigned);
  const studyChanges = useMemo(() => step === 4 && !academicIssue && isLecture(assigned)
    ? changedStudy(assigned, academicCalendar) : [], [step, academicIssue, assigned, academicCalendar]);
  const reviewDate = lecture && mode === "create" ? fillFrom || previewDate : previewDate;
  const calendarPreview = step === 4 && !academicIssue && reviewDate && academicCalendar
    ? previewCalendarWeek(assigned, academicCalendar, reviewDate) : null;
  const lockedCalendarConflicts = useMemo(() => step === 4 && !academicIssue && reviewDate && academicCalendar
    ? calendarConflicts([assigned], academicCalendar, null, reviewDate) : [],
    [assigned, academicCalendar, reviewDate, step, academicIssue]);
  const actual = hoursBySubject(assigned);
  const issues = flexibleErrors({ ...assigned, name: draft.name || "Draft" });
  const warnings = planningWarnings(assigned);
  const capacity = useMemo(() => lecture && !academicIssue && (step === 2 || step === 3)
    ? weeklyFillCapacity(draft, fillFrom || asOf, academicCalendar)
    : availableHours(draft.availability.windows), [lecture, step, draft, fillFrom, asOf, academicCalendar, academicIssue]);
  const policy = learningSettings(draft);
  function choosePeriod(type) {
    if (draft.academicType !== type) {
      update(phase => {
        phase.academicType = type;
        if (isLecture(phase)) phase.learningPolicy ??= {};
        else if (!phase.collection) delete phase.period;
      });
      setVisited(mode === "create" ? 0 : PATHS[type].length - 1);
      if (mode === "create") setFillFrom(dateKey(mondayFor(new Date())));
    }
    setStep(PATHS[type][0]);
    setError("");
  }
  return (
    <div className="dialog-backdrop planner-backdrop">
      <section
        className={`planner-dialog${choosing ? " period-dialog" : ""}`}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="plannerHeading"
      >
        <div className="planner-header">
          <div>
            <span className="dialog-caption">{choosing ? "Study planner" : `${PHASE_TYPES[draft.academicType]} · Step ${stepIndex + 1} of ${steps.length} · ${stepName(step)}`}</span>
            <h2 id="plannerHeading">
              {mode === "recommendation" ? "Review suggested hours" : mode === "edit"
                ? "Edit study phase"
                : mode === "duplicate"
                  ? "Duplicate study phase"
                  : "Create study phase"}
            </h2>
          </div>
          <button
            className="close-button"
            onClick={close}
            disabled={filling}
            aria-label="Close planner"
          >
            <X size={20} />
          </button>
        </div>
        {!choosing && <div className="step-navigation" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
          {steps.map((id, index) => (
            <button
              key={id}
              aria-current={id === step ? "step" : undefined}
              type="button"
              disabled={filling || index > visited}
              className={id === step ? "active" : ""}
              onClick={() => {
                if (index > stepIndex && step === 0 && !draft.subjects.length)
                  return setError("Add at least one subject.");
                if (index > stepIndex && step === "classes" && academicIssue) return setError(academicIssue);
                if (step === -1 && index > stepIndex) {
                  const errors = presetErrors(draft.availability);
                  if (errors.length) return setError(errors[0]);
                  setDraft((current) => copyAvailabilityRows(current));
                }
                setStep(id);
                setError("");
              }}
            >
              <span>{index + 1}</span>
              <strong>{stepName(id)}</strong>
            </button>
          ))}
        </div>}
        <div key={step} className="planner-content" inert={filling}>
          <div className="step-heading">
            <h3 tabIndex={-1} ref={stepTitle}>{title(step, lecture)}</h3>
            <p>{description(step, lecture)}</p>
          </div>
          {diagnosis && !choosing && <section className="constraint-help" tabIndex={-1} ref={diagnosisRef} role="alert">
            <h4>{diagnosis.title}</h4>
            <ul>{diagnosis.messages.map((message, index) => <li key={index}>{message}</li>)}</ul>
            <div className="edit-buttons">
              {diagnosis.destinations.filter(id => steps.includes(id)).map(id =>
                <button key={id} type="button" onClick={() => {
                  setStep(id);
                  setVisited(value => Math.max(value, steps.indexOf(id)));
                  setDiagnosis(null);
                  requestAnimationFrame(() => {
                    const content = stepTitle.current?.closest(".planner-content");
                    const target = content?.querySelector(id === 2 ? ".weekly-goal-row input" :
                      id === 3 ? ".slot-editor select" : id === -1 ? ".availability-calendar-scroll" : "h3");
                    target?.focus();
                  });
                }}>Edit {stepName(id)}</button>)}
            </div>
          </section>}
          {choosing && <div className="period-options">
            <button type="button" onClick={() => choosePeriod("lecture")}>
              <GraduationCap size={30} />
              <strong>{PHASE_TYPES.lecture}</strong>
              <span>Build your class calendar, then choose when to study around lectures and travel.</span>
              <b>Subjects → Classes → Study time</b>
            </button>
            <button type="button" onClick={() => choosePeriod("independent")}>
              <BookOpen size={30} />
              <strong>{PHASE_TYPES.independent}</strong>
              <span>{draft.lectures?.length
                ? "Keep your subjects and study windows. Saved classes stay inactive until you switch back."
                : "Plan revision or exam preparation with a weekly schedule you control."}</span>
              <b>Availability → Subjects → Priorities</b>
            </button>
          </div>}
          {step === -1 && (
            <>
              <details className="lecture-row" open={!!initialPreset}>
              <summary>Study presets and notes</summary>
              <div className="preset-bar">
                <label>
                  Use a saved preset
                  <select
                    aria-label="Use a saved preset"
                    value=""
                    onChange={(event) => {
                      const selected = presets.find(
                        (preset) => preset.id === event.target.value,
                      );
                      if (selected) {
                        setDraft((current) =>
                          syncAvailabilityRows(
                            useAvailability(current, selected),
                          ),
                        );
                        setDiagnosis(null);
                        setPresetNotice("Preset copied into this phase.");
                      }
                    }}
                  >
                    <option value="">Choose a preset…</option>
                    {presets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  onClick={() =>
                    update((phase) => {
                      phase.availability.windows = starterWindows("classic");
                    })
                  }
                >
                  Start with 3 + 2 + 2
                </button>
                <button
                  onClick={() =>
                    update((phase) => {
                      phase.availability.windows = starterWindows("night");
                    })
                  }
                >
                  Night owl
                </button>
              </div>
              <label className="phase-name-label">
                Week / preset name
                <input
                  value={draft.availability.name}
                  maxLength={90}
                  onChange={(event) =>
                    update((phase) => {
                      phase.availability.name = event.target.value;
                    })
                  }
                />
              </label>
              <label className="phase-name-label">
                Study needs / constraints
                <textarea
                  rows={2}
                  value={draft.availability.notes || ""}
                  maxLength={1000}
                  onChange={(event) =>
                    update((phase) => {
                      phase.availability.notes = event.target.value;
                    })
                  }
                  placeholder="Keep weekends light; university hours may change…"
                />
              </label>
              <div className="edit-buttons">
                <button
                  onClick={() => {
                    const errors = presetErrors(draft.availability);
                    if (errors.length) return setError(errors[0]);
                    onSavePreset({ id: uid(), ...clone(draft.availability) });
                    setPresetNotice(
                      "Saved a reusable preset. You can keep building this phase.",
                    );
                  }}
                >
                  Save a copy as preset
                </button>
              </div>
              {presetNotice && (
                <p role="status" className="form-success">
                  {presetNotice}
                </p>
              )}
              </details>
              <AvailabilityEditor visual week={week} windows={draft.availability.windows}
                onChange={windows => update(phase => { phase.availability.windows = windows; })} />
            </>
          )}
          {step === 0 && (
            <>
              {library.some((subject) => subject.kind !== "flexible") && (
                <div className="subject-picker-section">
                  <h4>Choose from your library</h4>
                  <p>
                    Click a card to include or remove a subject in this phase.
                  </p>
                  <div
                    className="subject-picker"
                    aria-label="Subjects from your library"
                  >
                    {library
                      .filter((subject) => subject.kind !== "flexible")
                      .map((subject) => {
                        const selected = draft.subjects.some(
                          (item) => item.id === subject.id,
                        );
                        return (
                          <button
                            type="button"
                            key={subject.id}
                            className={`subject-choice ${selected ? "is-selected" : ""}`}
                            aria-pressed={selected}
                            onClick={() => selectSubject(subject)}
                          >
                            <span
                              className="subject-swatch"
                              style={{ background: subject.color }}
                            />
                            <span className="subject-choice-copy">
                              <strong>{subject.name}</strong>
                              <small>
                                {selected
                                  ? "Included in this phase"
                                  : "Add to this phase"}
                              </small>
                            </span>
                            <span
                              className="subject-choice-check"
                              aria-hidden="true"
                            >
                              {selected ? (
                                <CheckCircle2 size={22} />
                              ) : (
                                <Plus size={22} />
                              )}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
              <button
                type="button"
                className={`subject-choice flexible-study-choice ${draft.subjects.some((subject) => subject.kind === "flexible") ? "is-selected" : ""}`}
                aria-pressed={draft.subjects.some(
                  (subject) => subject.kind === "flexible",
                )}
                onClick={() =>
                  selectSubject(flexibleSubject || flexibleStudySubject())
                }
              >
                <span className="subject-choice-copy">
                  <strong>Flexible study time</strong>
                  <small>
                    Reserve time for any subject. Set its weekly hours alongside
                    your courses.
                  </small>
                </span>
                <span className="subject-choice-check" aria-hidden="true">
                  {draft.subjects.some(
                    (subject) => subject.kind === "flexible",
                  ) ? (
                    <CheckCircle2 size={22} />
                  ) : (
                    <Plus size={22} />
                  )}
                </span>
              </button>
              <form
                className="add-subject planner-add-subject"
                onSubmit={addSubject}
              >
                <label htmlFor="newSubjectName">
                  Add a new subject
                  <input
                    id="newSubjectName"
                    value={subjectText}
                    maxLength={75}
                    onChange={(e) => setSubjectText(e.target.value)}
                    placeholder="Course name, e.g. Linear Algebra"
                  />
                </label>
                <button
                  className="primary-button"
                  type="submit"
                  disabled={!subjectText.trim()}
                >
                  <Plus size={18} /> Add subject
                </button>
              </form>
              <h4 className="selected-subjects-heading">
                In this phase <span>{draft.subjects.length}</span>
              </h4>
              <div className="editor-list">
                {draft.subjects.map((subject) => (
                  <div className="subject-editor" key={subject.id}>
                    <span
                      className="subject-swatch"
                      style={{ background: subject.color }}
                    />
                    <input
                      className="subject-name-input"
                      aria-label={`${subject.name} name`}
                      value={subject.name}
                      onChange={(e) =>
                        update((d) => {
                          d.subjects.find((s) => s.id === subject.id).name =
                            e.target.value;
                        })
                      }
                    />
                    <small>
                      {subject.kind === "flexible"
                        ? "Any subject"
                        : effortLabel(subject)}{" "}
                      · {formatHours(draft.targetHours[subject.id])}h
                    </small>
                    <button
                      className="subject-remove"
                      aria-label={`Remove ${subject.name} from this phase`}
                      title="Remove subject"
                      onClick={() => removeSubject(subject)}
                    >
                      <Trash2 size={17} /> <span>Remove</span>
                    </button>
                  </div>
                ))}
              </div>
              {!draft.subjects.length && (
                <p className="empty-small">
                  Your subject list is empty. Start with one course.
                </p>
              )}
            </>
          )}
          {step === "classes" && <LecturePlanner
            phase={assigned} update={update} calendar={academicCalendar} blocks={blocks} journal={journal}
            week={week} onRangeChange={period => {
              update(phase => {
                if (period) phase.period = period;
                else delete phase.period;
              });
              setClassOptions(current => ({ ...current, repeatEnd: undefined }));
              if (period?.from) {
                setWeekDate(period.from);
                setFillFrom(period.from);
              }
            }} options={classOptions} setOptions={setClassOptions} startOpen={startLearning} date={previewDate || asOf} />}
          {step === 1 && (
            <>
              <div className="edit-buttons" role="group" aria-label="Planning method">
                {[[true, "Effort & deadlines"], [false, "Classic tiers"]].map(([smart, label]) => (
                  <button key={label} aria-pressed={!!draft.smartPlanning === smart}
                    className={!!draft.smartPlanning === smart ? "primary-button" : ""}
                    onClick={() => update((phase) => { phase.smartPlanning = smart; })}>
                    {label}
                  </button>
                ))}
              </div>
              {draft.smartPlanning ? (
                <PriorityEditor draft={draft} update={update} asOf={asOf} />
              ) : (
              <>
              <div className="editor-list">
                {draft.subjects.map((s) => (
                  <div className="subject-editor tier-editor" key={s.id}>
                    <span
                      className="subject-swatch"
                      style={{ background: s.color }}
                    />
                    <strong>{s.name}</strong>
                    <div
                      className="priority-options"
                      role="group"
                      aria-label={`${s.name} study priority`}
                    >
                      {TIERS.map((t) => (
                        <button
                          key={t}
                          className={`priority-option ${s.tier === t ? "active" : ""}`}
                          aria-pressed={s.tier === t}
                          onClick={() =>
                            update((d) => {
                              d.subjects.find((x) => x.id === s.id).tier = t;
                            })
                          }
                        >
                          <strong>{STUDY_PRIORITIES[t].label}</strong>
                          <small>{STUDY_PRIORITIES[t].description}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="hint-block">
                Choose based on the effort you need this semester, not how good
                you are at a subject. These priorities guide suggested hours;
                your own goals take precedence.
              </p>
              </>
              )}
            </>
          )}
          {step === 2 && (
            <>
              <div className="hours-metrics">
                <div className="hours-figure">
                  <span>{lecture ? "Fill capacity from " + (fillFrom || asOf) : "Usable study time"}</span>
                  <strong>{formatHours(capacity)}h</strong>
                </div>
                <div className="hours-figure">
                  <span>Subject goals</span>
                  <strong>{formatHours(targetSum(draft))}h</strong>
                </div>
              </div>
              {lecture && <div className="class-options">
                <label className="academic-check">
                  <input type="checkbox" checked={limitsWeeklyFill(draft)}
                    onChange={event => {
                      const checked = event.target.checked;
                      update(phase => { phase.limitWeeklyFill = checked; });
                    }} />
                  Apply learning task limits to weekly Fill
                </label>
                <p className="card-desc">{limitsWeeklyFill(draft)
                  ? `Daily limits: ${policy.studyMinutes} study minutes, ${policy.totalMinutes} academic minutes, ${policy.effortLimit} effort-minutes. Breaks: ${policy.recovery} min between half-hour blocks.`
                  : "Use available half-hour blocks around classes, travel and calendar commitments. Learning task limits still apply to task suggestions."}
                  {" "}Choose Suggest hours by priority to recalculate goals. Kept goals stay fixed.
                </p>
              </div>}
              <div className="edit-buttons">
                <button
                  onClick={() => {
                    const issue = academicIssue || priorityErrors(draft)[0];
                    if (issue) return setError(issue);
                    const suggested = suggestForAvailability(draft, isLecture(draft) ? fillFrom || asOf : asOf, academicCalendar);
                    if (suggested.allocationErrors?.length)
                      return explain("Hours could not be suggested", suggested.allocationErrors, [2, -1, 1, 3, "classes"]);
                    setDiagnosis(null);
                    setFillNotice("");
                    setDraft(suggested);
                    setSuggestedHours(Object.fromEntries(Object.entries(suggested.targetHours)
                      .filter(([id]) => !draft.manualTargets[id])));
                    setFillNotice("Weekly goals updated. Review the hours below, then fill your timetable.");
                    setError("");
                  }}
                >
                  <Sparkles size={16} />
                  Suggest hours by priority
                </button>
                <button
                  className="primary-button"
                  onClick={fill}
                  disabled={filling}
                >
                  <Sparkles size={15} />
                  Fill timetable
                </button>
                <button onClick={() => setStep(-1)}>Change availability</button>
              </div>
              {fillNotice && <p role="status">{fillNotice}</p>}
              <div className="editor-list">
                {draft.subjects.map((s) => (
                  <div className="subject-editor hours-editor weekly-goal-row" key={s.id}>
                    <span
                      className="subject-swatch"
                      style={{ background: s.color }}
                    />
                    <strong>
                      {s.name}
                      <small>{effortLabel(s)}</small>
                      <small>{draft.manualTargets[s.id] ? "Manual · kept" : suggestedHours[s.id] === draft.targetHours[s.id] ? "Suggested hours" : "Adjustable hours"}</small>
                    </strong>
                    <input
                      type="number"
                      min="0"
                      max="168"
                      step="0.5"
                      aria-invalid={!isHalfHourGoal(draft.targetHours[s.id])}
                      aria-label={`${s.name} weekly hours`}
                      value={draft.targetHours[s.id] ?? 0}
                      onChange={(e) =>
                        update((d) => {
                          d.targetHours[s.id] = Number(e.target.value);
                          d.manualTargets[s.id] = true;
                        })
                      }
                      onBlur={() =>
                        update((d) => {
                          d.targetHours[s.id] = roundHalfHours(
                            d.targetHours[s.id],
                          );
                        })
                      }
                    />
                    {!isHalfHourGoal(draft.targetHours[s.id]) && (
                      <span role="status">Rounds to {roundHalfHours(draft.targetHours[s.id])}h when you leave this field.</span>
                    )}
                    <label className="keep-weekly-goal">
                      <input
                        type="checkbox"
                        aria-label={`Keep goal for ${s.name} when suggesting hours`}
                        checked={draft.manualTargets[s.id] === true}
                        onChange={(e) => update((d) => {
                          d.manualTargets[s.id] = e.target.checked;
                        })}
                      />
                      Keep goal
                    </label>
                    {[["minHours", "Min"], ["maxHours", "Max"]].map(([key, label]) => (
                      <label key={key} className="weekly-goal-limit">
                        {label}
                        <input
                          type="number"
                          min="0"
                          max="168"
                          step="0.5"
                          aria-label={`${s.name} weekly ${key === "minHours" ? "minimum" : "maximum"} hours`}
                          value={s[key] ?? ""}
                          placeholder={key === "minHours" ? "0" : "None"}
                          onChange={(e) => update((d) => {
                            const subject = d.subjects.find(({ id }) => id === s.id);
                            if (e.target.value === "") delete subject[key];
                            else subject[key] = Number(e.target.value);
                          })}
                        />
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <Preferences value={draft} update={update}>
                <p>Choose Monday for a full weekly template or a later date for the remaining days. This date applies only to this draft.</p>
                <label>Fill from
                  <input type="date" value={fillFrom} onChange={(e) => {
                    setDiagnosis(null);
                    setFillFrom(e.target.value);
                    setFillNotice("");
                  }} />
                </label>
              </Preferences>
              <p className="hint-block">
                Goals and limits are in hours per week, in half-hour steps. Editing a goal keeps it in future suggestions.
              </p>
              <p className="hint-block">
                {targetSum(draft) > capacity
                  ? "Your goals exceed available time. If you choose Fill timetable, it will prioritise requirements and share remaining time while keeping your goals visible."
                  : "Spare time can stay free. You do not need to fill every window or match an exact weekly total."}
              </p>
            </>
          )}
          {step === 3 && (
            <>
              <div className="preset-bar">
                <button
                  className="primary-button"
                  onClick={fill}
                  disabled={filling}
                >
                  <Sparkles size={15} />
                  Fill timetable
                </button>
                <button onClick={() => setStep(-1)}>Change availability</button>
                <span>
                  {formatHours(scheduledHours(assigned))}h scheduled ·{" "}
                  {formatHours(capacity)}h available
                </span>
              </div>
              <p className="hint-block">
                Your available periods are copied below with no subject
                selected. Choose a subject for each period, adjust or split its
                times, or leave it free. Unassigned rows are not saved as study
                sessions. Fill timetable keeps manual and locked sessions and
                refreshes unlocked suggestions. It prefers two- to three-hour
                blocks and uses shorter blocks when they help cover a goal.
                A subject can return after a gap. Fill starts on {fillFrom || "the date you choose"}
                and uses the preferences in Study needs.
              </p>
              {fillNotice && (
                <p className={diagnosis ? "draft-note" : "form-success"} role="status">
                  {fillNotice}
                </p>
              )}
              {warnings.length > 0 && (
                <div className="hint-block warning">
                  <ul>
                    {warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
              {DAYS.map((day, di) => {
                const slots = draft.slots
                  .filter((s) => s.day === di)
                  .sort((a, b) => a.start - b.start);
                return (
                  <div className="day-editor" key={day}>
                    <div className="day-editor-title">
                      <strong>{day}</strong>
                      <small>
                        {formatHours(
                          slots.reduce((total, s) => total + duration(s), 0),
                        )}
                        h in rows ·{" "}
                        {slots.filter((slot) => !slot.subjectId).length} to
                        assign
                      </small>
                    </div>
                    {slots.map((slot) => (
                      <div
                        key={slot.id}
                        data-slot-id={slot.id}
                        className={`slot-editor ${slot.protected || slot.fixed ? "protected" : ""}`}
                      >
                        <label>
                          Subject {slot.subjectId && <small aria-hidden="true">{slot.fixed || slot.protected ? "· Locked" :
                            isGeneratedSession(slot) ? "· Generated" : "· Manual"}</small>}
                          <select
                            aria-label={`Subject · ${slot.fixed || slot.protected ? "Locked" : !slot.subjectId ? "Free" :
                              isGeneratedSession(slot) ? "Generated" : "Manual"} · ${day} ${formatSlotTime(slot.start)}`}
                            disabled={!!(slot.protected || slot.fixed)}
                            value={slot.subjectId}
                            onChange={(e) =>
                              changeSlot(slot.id, {
                                subjectId: e.target.value,
                                title: undefined,
                              })
                            }
                          >
                            <option value="">
                              Choose subject / leave free
                            </option>
                            {draft.subjects.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {isLecture(draft) && slot.subjectId && <label>Study activity
                          <select value={slot.activity || "study"} disabled={!!(slot.fixed || slot.protected)}
                            onChange={event => changeSlot(slot.id, { activity: event.target.value })}>
                            {Object.entries(STUDY_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                          </select>
                        </label>}
                        {["start", "end"].map((field) => {
                          const parts = timeParts(slot[field]);
                          return (
                            <label key={field}>
                              {field === "start" ? "Starts" : "Ends"}
                              <span className="time-controls">
                                <input
                                  type="time"
                                  aria-label={`${field === "start" ? "Starts" : "Ends"} · ${day} ${formatSlotTime(slot.start)}`}
                                  disabled={!!(slot.protected || slot.fixed)}
                                  value={parts.time}
                                  onChange={(e) =>
                                    changeTime(
                                      slot,
                                      field,
                                      e.target.value,
                                      parts.offset,
                                    )
                                  }
                                />
                                <select
                                  aria-label={`${field === "start" ? "Starts" : "Ends"} · ${day} ${formatSlotTime(slot.start)} day offset`}
                                  disabled={!!(slot.protected || slot.fixed)}
                                  value={parts.offset}
                                  onChange={(e) =>
                                    changeTime(
                                      slot,
                                      field,
                                      parts.time,
                                      e.target.value,
                                    )
                                  }
                                >
                                  <option value="0">Today</option>
                                  <option value="1">+1 day</option>
                                  {parts.offset === "2" && (
                                    <option value="2">
                                      +2 days (midnight)
                                    </option>
                                  )}
                                </select>
                              </span>
                            </label>
                          );
                        })}
                        <div className="slot-editor-actions">
                          {slot.protected ? (
                            <span className="protected-badge">
                              <LockKeyhole size={13} /> Protected
                            </span>
                          ) : (
                            <>
                              <button
                                className="secondary-button"
                                disabled={
                                  !!slot.fixed || slot.end - slot.start < 2
                                }
                                aria-label={`Split ${day} ${formatSlotTime(slot.start)} session`}
                                onClick={() => update((d) => splitTimetableRow(d, slot.id))}
                              >
                                Split
                              </button>
                              <button
                                className={`secondary-button lock-session ${slot.fixed ? "is-locked" : ""}`}
                                aria-pressed={!!slot.fixed}
                                aria-label={`${slot.fixed ? "Unlock" : "Lock"} ${day} ${formatSlotTime(slot.start)} ${subjectName(draft, slot.subjectId)}`}
                                onClick={() =>
                                  changeSlot(slot.id, { fixed: !slot.fixed })
                                }
                              >
                                {slot.fixed ? (
                                  <Unlock size={14} />
                                ) : (
                                  <LockKeyhole size={14} />
                                )}{" "}
                                {slot.fixed ? "Unlock" : "Lock"}
                              </button>
                              <button
                                title="Remove block"
                                disabled={!!slot.fixed}
                                aria-label={`Remove ${day} ${formatSlotTime(slot.start)} session`}
                                className="icon-button tiny"
                                onClick={() =>
                                  update((d) => {
                                    d.slots = d.slots.filter(
                                      (s) => s.id !== slot.id,
                                    );
                                  })
                                }
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                    <button className="add-slot" onClick={() => addSlot(di)}>
                      <Plus size={15} /> Add time slot
                    </button>
                  </div>
                );
              })}
            </>
          )}
          {step === 4 && (
            <>
              <label className="phase-name-label">
                Phase name
                <input
                  value={draft.name}
                  maxLength={90}
                  onChange={(e) =>
                    update((d) => {
                      d.name = e.target.value;
                    })
                  }
                  placeholder="e.g. Winter exam preparation"
                />
              </label>
              <div className="review-metrics">
                <div>
                  <small>SUBJECT GOALS</small>
                  <strong>{formatHours(targetSum(draft))}h</strong>
                </div>
                <div>
                  <small>SCHEDULED</small>
                  <strong>{formatHours(scheduledHours(assigned))}h</strong>
                </div>
                <div>
                  <small>SUBJECTS</small>
                  <strong>{draft.subjects.length}</strong>
                </div>
              </div>
              <h4>{PHASE_TYPES[draft.academicType]}</h4>
              {academicIssue && <p role="alert">{academicIssue}</p>}
              {isLecture(draft) && calendarPreview && <>
                <AcademicTotals workload={calendarPreview} />
                <p>{learningTasks(assigned, lectureOccurrences(assigned, academicCalendar)).filter(task => !assigned.placements?.some(row => row.id === task.id)).length} unscheduled tasks or recordings. Review times in Classes.</p>
              </>}
              <p className="draft-note">Review this draft before saving. Save phase makes it active.</p>
              <TemplateDetails phases={phases} phase={assigned} from={fillFrom} academicCalendar={academicCalendar} />
              {calendarPreview?.affected && <div className="academic-section">
                <h4>Calendar-adjusted week containing {reviewDate}</h4>
                <WorkloadSummary workload={calendarPreview} />
              </div>}
              {studyChanges.length > 0 && <details className="lecture-row">
                <summary>Review {studyChanges.length} study changes for classes, travel or tasks</summary>
                {studyChanges.map(({ date, slot, proposed }) => <p key={date + slot.id}>
                  {date} · {subjectName(assigned, slot.subjectId)} · {formatSlotTime(slot.start)}–{formatSlotTime(slot.end)} → {
                    !proposed ? "Excused" : proposed.calendarConflict ? "Conflict" :
                      formatSlotTime(proposed.start) + "–" + formatSlotTime(proposed.end)}
                </p>)}
              </details>}
              {(lockedCalendarConflicts.length > 0 || studyChanges.length > 0) && <label className="academic-check academic-warning">
                <input type="checkbox" checked={acceptedCalendarConflict} onChange={(e) => setAcceptedCalendarConflict(e.target.checked)} />
                Approve dated study changes and retain {lockedCalendarConflicts.length} flagged commitments
                {lockedCalendarConflicts.length > 0 && " · First conflict on " + lockedCalendarConflicts[0].day}
              </label>}
              <div className="review-columns">
                <div>
                  <h4>Allocated / requested hours</h4>
                  {draft.subjects.map((s) => (
                    <div key={s.id} className="review-subject">
                      <span>
                        <i style={{ background: s.color }} />
                        {s.name} · {effortLabel(s)}
                      </span>
                      <strong>
                        {formatHours(actual[s.id] || 0)}h /{" "}
                        {formatHours(draft.targetHours[s.id])}h
                      </strong>
                    </div>
                  ))}
                </div>
                <div>
                  <h4>Your week</h4>
                  {DAYS.map((day, di) => (
                    <div key={day} className="review-day">
                      <strong>{day}</strong>
                      {assigned.slots
                        .filter((s) => s.day === di)
                        .sort((a, b) => a.start - b.start)
                        .map((s) => (
                          <span key={s.id}>
                            {formatSlotTime(s.start)}–{formatSlotTime(s.end)} ·{" "}
                            {s.title || subjectName(draft, s.subjectId)}
                            {s.fixed || s.protected ? " · Locked" : isGeneratedSession(s) ? " · Generated" : " · Manual"}
                          </span>
                        ))}
                      {!assigned.slots.some((s) => s.day === di) && (
                        <span>Free day</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="edit-buttons">
                <button onClick={() => setStep(2)}>
                  <ChevronLeft size={15} /> Adjust weekly hours
                </button>
                <button onClick={() => setStep(3)}>
                  <ChevronLeft size={15} /> Adjust time slots
                </button>
              </div>
              <div
                className={`hint-block ${issues.length ? "warning" : "good"}`}
              >
                {issues.length ? (
                  <>
                    <AlertTriangle size={16} /> {issues.join(" ")}
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} /> Your timetable has no conflicts.
                    Your timetable is saved as entered. Differences of any size
                    from weekly goals do not prevent saving. Spare time can
                    remain free.
                  </>
                )}
              </div>
              {warnings.length > 0 && (
                <div className="hint-block warning">
                  <div>
                    <strong>Goals and capacity</strong>
                    <ul>
                      {warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                    <p>
                      You can save this plan as it is, then revisit it as the
                      semester changes.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {!choosing && <div className="planner-footer">
          {filling && (
            <span role="status">Searching timetable combinations…</span>
          )}
          <div
            className={`planner-error ${error ? "visible" : ""}`}
            role="alert"
          >
            {error}
          </div>
          <div className="planner-footer-actions">
            <button
              className="secondary-button"
              onClick={() => {
                setStep(stepIndex === 0 ? "period" : steps[stepIndex - 1]);
                setError("");
              }}
              disabled={filling}
            >
              <ChevronLeft size={15} /> {stepIndex === 0 ? "Period type" : "Back"}
            </button>
            <button
              className="primary-button"
              onClick={goNext}
              disabled={filling}
            >
              {step === 4 ? (
                "Save phase"
              ) : (
                <>
                  {lecture && stepIndex < 3 ? "Next: " + stepName(steps[stepIndex + 1]) : "Continue"} <ChevronRight size={15} />
                </>
              )}
            </button>
          </div>
        </div>}
      </section>
    </div>
  );
}
