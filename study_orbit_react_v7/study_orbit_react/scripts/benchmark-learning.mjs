/** Synthetic Monday–Sunday semester. Run with node scripts/benchmark-learning.mjs.
 * Both planners receive the same calendar and demand per course. Represent live
 * classes as unavailable time for Independent Study. Reattach them for measurement.
 * Evaluate timetable properties only. No variable represents learning gains. */
import { pathToFileURL } from "node:url";
import { freshPhase } from "../src/lib/planner.js";
import { createDatedSchedule, datedMinutes } from "../src/lib/datedSchedule.js";
import { activityEffort, isClass } from "../src/lib/lectures.js";
import { planLearning } from "../src/lib/learningPlan.js";
import { plusDays } from "../src/lib/learningIdeas.js";
import { learningSettings } from "../src/lib/learningPolicy.js";
import { optimiseTimetable } from "../src/lib/fillTimetable.js";
import { emptyCalendar } from "../src/lib/academicCalendar.js";
import { calendarShortfalls } from "../src/lib/calendarReview.js";
import { parseDate, mondayIndex } from "../src/lib/time.js";
import { saveJournalEntry } from "../src/lib/studyJournal.js";

export const from = "2026-12-21";
export const date = offset => plusDays(from, offset);
export const until = date(6);
export const meeting = (id, day, start, end, extra = {}) => ({
  id, activity: "lecture", subjectId: "a", date: date(day), start, end,
  title: id, before: 0, after: 0, weekly: false, mandatory: true, mode: "live", ...extra,
});
export const task = (id, extra = {}) => ({
  id, subjectId: "a", activity: "problems", minutes: 30, earliest: from,
  preferred: from, mandatory: false, title: id, dependencies: [], reason: "Practice set " + id, ...extra,
});
export function semester(backlog = 0) {
  const subjects = ["Algebra", "Circuits", "Design", "Economics", "French"].map((name, i) => ({
    id: "abcde"[i], name, color: "#235689", tier: "A", effort: 5,
  }));
  subjects[0].examDate = date(3);
  subjects[2].deadlines = [{ id: "portfolio", name: "Portfolio", date: date(2),
    status: "open", importance: "high", requiredHours: 2 }];
  const phase = {
    ...freshPhase(), academicType: "lecture", id: "semester", name: "Winter",
    subjects, targetHours: Object.fromEntries(subjects.map(s => [s.id, 3])),
    availability: { name: "Daytime", windows: Array.from({ length: 7 }, (_, day) =>
      ({ day, start: 480, end: 1200, kind: "study", id: "day" + day })) },
    lectures: [
      meeting("Eigenvectors", 0, 540, 720, { before: 20 }),
      meeting("Networks", 0, 780, 960, { subjectId: "b", after: 20 }),
      meeting("Markets", 1, 600, 660, { subjectId: "d" }),
      meeting("Prototypes", 3, 600, 720, { subjectId: "c", activity: "lab" }),
    ],
    learningTasks: Array.from({ length: backlog }, (_, i) => task("set" + i,
      { subjectId: subjects[i % 5].id, mandatory: i % 6 === 0, preferred: date(i % 3) })),
    learningPolicy: { timing: "balanced", order: "coverage", preview: 30, check: 30, gap: 2 },
    slots: [],
  };
  const state = {};
  const feedback = [
    { understanding: "unclear", recall: "missed", gap: "open" },
    { understanding: "developing", recall: "partial", practice: "focused" },
    { understanding: "clear", gap: "open" },
    { understanding: "clear", recall: "recalled", practice: "mixed" },
    { understanding: "clear", recall: "recalled" },
  ];
  for (const [i, subject] of subjects.entries())
    saveJournalEntry(state, { id: subject.id, phaseId: phase.id, subjectId: subject.id, subjectName: subject.name,
      date: date([-5, -4, -3, -6, -1][i]), activity: "retrieval" }, { done: true, feedback: feedback[i] });
  const calendar = { ...emptyCalendar(), events: [{ title: "Winter holiday", id: "off", start: date(4),
    end: date(4), effect: "rest", annual: false, type: "university" }] };
  return { phase, calendar, options: { from, until, journal: state.journal } };
}

// A subject-day is a distinct (subject, date) with independent work. A day
// over any of the three user limits counts once. Peak includes class effort.
// Shortfall is unmet nominal deadline time at the cutoff. Count every conflict,
// overlap with teaching/travel or session on rest as a calendar violation.
function measure(phase, calendar) {
  const schedule = createDatedSchedule(phase, calendar);
  const policy = learningSettings(phase);
  let violations = 0, overLimitDays = 0, peak = 0;
  const subjects = new Set(), subjectDays = new Set(), study = [];
  for (let i = 0; i < 7; i++) {
    const base = parseDate(date(i));
    let total = 0, effort = 0, minutes = 0, last = 0;
    for (const slot of [...schedule.slotsOn(base)].sort((a, b) => a.start - b.start)) {
      if (slot.calendarConflict || schedule.day(base).closed || (slot.occupiedStart ?? slot.start) < last) violations++;
      last = slot.occupiedEnd ?? slot.end;
      const length = datedMinutes(base, slot);
      total += length;
      effort += activityEffort(phase, slot) * length;
      if (!isClass(slot.activity)) {
        minutes += length;
        subjects.add(slot.subjectId);
        subjectDays.add(i + "/" + slot.subjectId);
      }
    }
    study.push(minutes);
    peak = Math.max(peak, effort);
    if (total > policy.totalMinutes || effort > policy.effortLimit || minutes > policy.studyMinutes) overLimitDays++;
  }
  const shortfall = calendarShortfalls(phase, schedule, from).reduce((sum, d) => sum + d.minutes, 0);
  return { violations, overLimitDays, peak, shortfall, subjects: subjects.size, subjectDays: subjectDays.size,
    studyMinutes: study.reduce((sum, n) => sum + n, 0), heavy: study[0], light: study[1], lectureFree: study[2], holiday: study[4] };
}

export function comparePlans(backlog) {
  const { phase, calendar, options } = semester(backlog);
  const start = performance.now();
  const proposal = planLearning(phase, calendar, options);
  const elapsedMs = performance.now() - start;
  const demand = [...proposal.additions, ...proposal.deferred].map(row => row.task);
  const targetHours = Object.fromEntries(phase.subjects.map(s => [s.id,
    demand.filter(t => t.subjectId === s.id).reduce((sum, t) => sum + t.minutes, 0) / 60]));
  const unavailable = phase.lectures.map(row => ({ id: row.id, kind: "unavailable",
    day: mondayIndex(parseDate(row.date)), start: row.start - row.before, end: row.end + row.after }));
  const baseline = { ...phase, academicType: "independent", targetHours, lectures: [], learningTasks: [],
    availability: { ...phase.availability, windows: [...phase.availability.windows, ...unavailable] } };
  const filled = optimiseTimetable(baseline, { asOf: from, academicCalendar: calendar });
  return { demand: demand.length, elapsedMs, baselineValid: filled.evaluation.valid,
    baseline: measure({ ...phase, slots: filled.slots }, calendar),
    learning: measure(proposal.draft, calendar) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  for (const backlog of [0, 35]) console.log(JSON.stringify({ backlog, ...comparePlans(backlog) }));
