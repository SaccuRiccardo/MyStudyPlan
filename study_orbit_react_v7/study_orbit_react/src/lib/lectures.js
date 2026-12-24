import { policyError } from "./learningPolicy.js";
import { eventsOn, isHoliday, validDateKey } from "./academicCalendar.js";
import { daysBetween, effortOf } from "./priorityEngine.js";
import { dateKey, datedTime, mondayIndex, parseDate, shiftDate } from "./time.js";

export const PHASE_TYPES = { independent: "Independent Study Period", lecture: "Lecture Period" };
export const CLASS_TYPES = { lecture: "Lecture", lab: "Laboratory", tutorial: "Tutorial", exercise: "Exercise session" };
export const STUDY_TYPES = {
  study: "Independent study", preparation: "Pre-lecture preparation", consolidation: "Post-lecture consolidation",
  retrieval: "Retrieval practice", problems: "Problem-solving", labPrep: "Laboratory preparation",
  project: "Project work", cumulative: "Cumulative review", exam: "Examination preparation",
};
export const ACTIVITIES = { ...CLASS_TYPES, recording: "Recorded lecture viewing", ...STUDY_TYPES };
// Legacy phases stay byte-compatible when merely opened and exported.
export const phaseType = phase => phase?.academicType ?? "independent";
export const isLecture = phase => phaseType(phase) === "lecture";
export const isClass = (activity) => Object.hasOwn(CLASS_TYPES, activity) || activity === "recording";
export const activityEffort = (phase, slot) => phase.activityEffort?.[slot.activity || "study"] ??
  effortOf(phase.subjects.find((subject) => subject.id === slot.subjectId) || {});
export const withinPeriod = (phase, date) =>
  !phase.period || (date >= phase.period.from && date <= phase.period.until);

const text = value => typeof value === "string" && value.trim().length > 0;
const validMinutes = value => Number.isInteger(value) && value >= 0 && value <= 720;
const validTimes = ({ start, end }, row) => Number.isInteger(start) && Number.isInteger(end) &&
  start >= row.before && end + row.after <= 1440 && end > start && end - start <= 720;
const validMode = mode => ["live", "recording", "skip"].includes(mode);
const unique = rows => new Set(rows.map(row => row.id)).size === rows.length;

export function lectureDates(row) {
  const count = row.weekly ? daysBetween(row.date, row.until) : 0;
  if (!validDateKey(row.date) || !(count >= 0 && count <= 366)) return [];
  return Array.from({ length: Math.floor(count / 7) + 1 }, (_, index) =>
    dateKey(shiftDate(parseDate(row.date), index * 7)));
}

// Identity follows the original meeting through moves, cancellations and changes of attendance.
export function lectureOccurrences(phase, calendar) {
  if (!isLecture(phase)) return [];
  return (phase.lectures || []).flatMap(row => lectureDates(row).flatMap(original => {
    const change = row.changes?.find(item => item.original === original);
    const date = change?.date ?? original;
    if (change?.cancelled || !withinPeriod(phase, date) || eventsOn(calendar, date).some(isHoliday)) return [];
    const mode = change?.mode ?? row.mode;
    const occurrenceId = row.id + "@" + original;
    return [{ ...row, date, original, occurrenceId, mode, start: change?.start ?? row.start,
      end: change?.end ?? row.end, day: mondayIndex(parseDate(date)) }];
  })).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}

export function learningTasks(phase, occurrences = lectureOccurrences(phase)) {
  if (!isLecture(phase)) return [];
  const units = new Map(occurrences.map(item => [item.occurrenceId, item]));
  const tasks = (phase.learningTasks || []).flatMap(task => {
    const unit = units.get(task.occurrenceId);
    if (task.occurrenceId && (!unit || unit.mode === "skip")) return [];
    const followsRecording = unit?.mode === "recording" && ["consolidation", "retrieval"].includes(task.activity);
    const watch = "watch@" + unit?.occurrenceId;
    const dependencies = followsRecording && !task.dependencies.includes(watch)
      ? [...task.dependencies, watch] : task.dependencies;
    return [{ ...task, unit, dependencies }];
  });
  for (const unit of occurrences.filter(item => item.mode === "recording")) {
    tasks.push({
      id: "watch@" + unit.occurrenceId, occurrenceId: unit.occurrenceId, subjectId: unit.subjectId,
      title: unit.title, activity: "recording", mandatory: unit.mandatory, unit,
      minutes: unit.recordingMinutes || unit.end - unit.start, earliest: unit.date,
      preferred: unit.date, dependencies: [], reason: "Watch the recording after the live session ends.",
    });
  }
  return tasks;
}

export function orderedTasks(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const pending = new Set(), visited = new Set(), ordered = [];
  function visit(task) {
    if (visited.has(task.id)) return;
    if (pending.has(task.id)) throw new Error("Learning task dependencies form a cycle.");
    pending.add(task.id);
    for (const id of task.dependencies) {
      if (!byId.has(id)) throw new Error("Choose an existing prerequisite.");
      visit(byId.get(id));
    }
    pending.delete(task.id);
    visited.add(task.id);
    ordered.push(task);
  }
  [...tasks].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") ||
    Number(b.mandatory) - Number(a.mandatory) || a.preferred.localeCompare(b.preferred)).forEach(visit);
  return ordered;
}

export function lectureError(phase) {
  if (isLecture(phase) && phase.period !== undefined &&
      !(daysBetween(phase.period?.from, phase.period?.until) >= 0))
    return "Choose both lecture period dates. The end must be on or after the start.";
  if (phase.limitWeeklyFill !== undefined && typeof phase.limitWeeklyFill !== "boolean")
    return "Choose whether to apply learning task limits to weekly Fill.";
  const issue = policyError(phase.learningPolicy);
  if (issue) return issue;
  if (phase.academicType !== undefined && (typeof phase.academicType !== "string" || !Object.hasOwn(PHASE_TYPES, phase.academicType)))
    return "Choose a valid academic period.";
  const { lectures = [], learningTasks: tasks = [], placements = [], activityEffort = {} } = phase;
  if (![lectures, tasks, placements].every(Array.isArray) || !activityEffort ||
      typeof activityEffort !== "object" || Array.isArray(activityEffort) ||
      Object.entries(activityEffort).some(([key, n]) => !Object.hasOwn(ACTIVITIES, key) ||
        !Number.isInteger(n) || n < 1 || n > 10)) return "Use activity effort ratings from 1 to 10.";
  if (phase.slots?.some(slot => slot?.activity !== undefined && !Object.hasOwn(STUDY_TYPES, slot.activity)))
    return "Choose an independent study activity for timetable sessions.";
  const validRow = item => item && text(item.id) && text(item.title) &&
    typeof item.mandatory === "boolean" && phase.subjects.some(subject => subject.id === item.subjectId);
  const links = new Map();
  for (const row of lectures) {
    if (!validRow(row) || !Object.hasOwn(CLASS_TYPES, row.activity) || typeof row.weekly !== "boolean" ||
        !validMinutes(row.before) || !validMinutes(row.after) || !validTimes(row, row) ||
        !validMode(row.mode) || (row.mandatory && row.mode === "skip") ||
        (row.recordingMinutes != null && (!validMinutes(row.recordingMinutes) || !row.recordingMinutes)))
      return "Check the lecture subject, title, attendance, times and travel. Each meeting and its travel must fit one day.";
    const dates = lectureDates(row);
    if (!dates.length) return "Choose lecture dates within a year, starting with the first meeting.";
    for (const date of dates) links.set(row.id + "@" + date, row.subjectId);
    const changes = row.changes ?? [];
    if (!Array.isArray(changes) || changes.some(change => !change || !dates.includes(change.original) ||
        typeof change.cancelled !== "boolean" || !validDateKey(change.date) || !validTimes(change, row) ||
        !validMode(change.mode) || (row.mandatory && change.mode === "skip")) ||
        new Set(changes.map(item => item.original)).size !== changes.length)
      return "Check the original and revised dates, times and attendance. Use one change per meeting.";
  }
  for (const task of tasks) {
    if (!validRow(task) || task.id.startsWith("watch@") || !Object.hasOwn(STUDY_TYPES, task.activity) ||
        !text(task.reason) || !validMinutes(task.minutes) || !task.minutes ||
        !validDateKey(task.earliest) || !validDateKey(task.preferred) || task.preferred < task.earliest ||
        (task.due && (!validDateKey(task.due) || task.due < task.preferred)) ||
        (task.occurrenceId && links.get(task.occurrenceId) !== task.subjectId) ||
        (task.spacingDays !== undefined && (!Number.isInteger(task.spacingDays) || task.spacingDays < 1 || task.spacingDays > 180)) ||
        !Array.isArray(task.dependencies)) return "Check the task, subject, linked meeting, dates, duration and priority explanation.";
  }
  if (placements.some(row => !row || !text(row.id) || !validDateKey(row.date) ||
      !Number.isInteger(row.start) || row.start < 0 || row.start >= 1440 ||
      (row.reason !== undefined && !text(row.reason)) ||
      (row.releases !== undefined && (!Array.isArray(row.releases) || !row.releases.every(text))) ||
      !(tasks.some(task => task.id === row.id) || (row.id.startsWith("watch@") && links.has(row.id.slice(6))))))
    return "Check the approved learning task times and links.";
  if (isLecture(phase) && phase.slots?.some(slot => /^(class|task)@/.test(slot?.id)))
    return "A study block uses an identifier reserved for academic activities.";
  if (![lectures, tasks, placements].every(unique)) return "Lecture, task and placement identifiers must be unique.";
  try { orderedTasks(tasks); } catch (error) { return error.message; }
  return null;
}

export function taskTimeAllowed(task, date, start, end) {
  if (date < task.earliest || (task.due && date > task.due) || end > 1440) return false;
  const unit = task.unit;
  if (!unit) return true;
  if (["preparation", "labPrep"].includes(task.activity))
    return date < unit.date || (date === unit.date && end <= unit.start);
  if (["recording", "consolidation", "retrieval"].includes(task.activity))
    return date > unit.date || (date === unit.date && start >= unit.end);
  return true;
}

export function academicSessions(phase, calendar) {
  const byDate = new Map();
  if (!isLecture(phase)) return byDate;
  const occurrences = lectureOccurrences(phase, calendar);
  function add(row, id) {
    const slot = { id, day: mondayIndex(parseDate(row.date)), subjectId: row.subjectId, title: row.title,
      start: row.start, end: row.end, activity: row.activity, mandatory: row.mandatory,
      occurrenceId: row.occurrenceId, academic: true, fixed: true,
      occupiedStart: row.start - (row.before || 0), occupiedEnd: row.end + (row.after || 0) };
    if (row.taskId) {
      slot.taskId = row.taskId;
      slot.dependencies = row.dependencies;
      slot.reason = row.reason;
      slot.releases = row.releases;
    }
    if (row.invalid || datedTime(parseDate(row.date), row.end) <= datedTime(parseDate(row.date), row.start))
      slot.calendarConflict = true;
    const sessions = byDate.get(row.date) || [];
    sessions.push(slot);
    byDate.set(row.date, sessions);
  }
  for (const unit of occurrences) {
    if (unit.mode === "live") add(unit, "class@" + unit.occurrenceId);
  }
  const tasks = new Map(learningTasks(phase, occurrences).map(task => [task.id, task]));
  const placements = new Map((phase.placements || []).map(item => [item.id, item]));
  for (const { id, date, start, reason, releases } of placements.values()) {
    const task = tasks.get(id);
    if (!task || !withinPeriod(phase, date)) continue;
    const end = start + task.minutes;
    const invalid = !taskTimeAllowed(task, date, start, end) || task.dependencies.some(dep => {
      const earlier = placements.get(dep);
      return !earlier || !tasks.has(dep) || !withinPeriod(phase, earlier.date) || earlier.date > date ||
        (task.spacingDays && daysBetween(earlier.date, date) < task.spacingDays) ||
        (earlier.date === date && earlier.start + tasks.get(dep).minutes > start);
    });
    add({ ...task, reason: reason || task.reason, releases, date, start, end: Math.min(end, 1440), taskId: id, invalid }, "task@" + id);
  }
  return byDate;
}
