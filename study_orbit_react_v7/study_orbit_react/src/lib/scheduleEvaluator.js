import { datedPlanningInput } from "./datedSchedule.js";
import { daysBetween, effortOf, priorityOf } from "./priorityEngine.js";
import { locked, scheduleConstraints, subjectRequirements } from "./scheduleConstraints.js";
import { MAX_STUDY_BLOCK_MINUTES, SHORT_STUDY_BLOCK_MINUTES } from "./studyBlocks.js";
import { dateKey, HANDOFF_MINUTES, mondayFor, parseDate, WEEK_MINUTES } from "./time.js";

// Relative planning preferences. Effort is a user rating, not a fatigue measurement.
export const DEFAULT_PREFERENCE_WEIGHTS = Object.freeze({
  frequency: 0.08, spacing: 0.06, urgency: 0.09, preference: 0.12, stability: 0.07,
  duration: 0.04, consecutive: 0.12, imbalance: 0.06, switching: 0.04,
  overhead: 0.6, short: 0.08, diversity: 0.12,
});

const lectureWeights = Object.freeze({ ...DEFAULT_PREFERENCE_WEIGHTS, short: 1 });
export const defaultWeights = phase => phase.academicType === "lecture" && phase.lectures?.length ? lectureWeights : DEFAULT_PREFERENCE_WEIGHTS;

const sum = values => values.reduce((total, x) => total + x, 0);
const ratio = (x, total) => total ? x / total : 0;
const position = s => [s.day, s.start, s.end, s.subjectId];
const key = s => JSON.stringify(position(s));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const chronological = (a, b) => a.day - b.day || a.start - b.start ||
  a.end - b.end || compare(a.subjectId, b.subjectId);

/** Array.sort comparator, best first. Compare results for the same phase and options.
 * Exact ordering does not depend on floating point packing of the summary score. */
export function compareScheduleEvaluations(a, b) {
  return Number(b.valid) - Number(a.valid) ||
    a.mandatoryViolationMinutes - b.mandatoryViolationMinutes ||
    b.onTimeMinutes - a.onTimeMinutes ||
    a.unallocatedMinutes - b.unallocatedMinutes ||
    a.excessMinutes - b.excessMinutes ||
    b.quality - a.quality || compare(a.tieBreak, b.tieBreak);
}

// Each whole minute dominates all lower levels. Valid non-overlapping weeks
// contain at most WEEK_MINUTES. The comparator resolves any rounding ties.
function summaryScore(valid, mandatory, onTime, credited, excess, quality) {
  if (!valid) return -Number.MAX_VALUE;
  const weekly = credited + (quality / 4 - excess) / (WEEK_MINUTES + 1);
  // Among equal mandatory shortfalls, retain on-time work even when a
  // larger weekly minimum masks the deadline deficit.
  const secondary = onTime + weekly / (WEEK_MINUTES + 1);
  return mandatory ? -1 - mandatory + secondary / (WEEK_MINUTES + 2) : weekly;
}

function courseData(phase, subject, asOf, monday, firstDay, horizon, capacity, options) {
  const { id } = subject;
  const p = priorityOf(subject, asOf);
  const target = Math.round((phase.targetHours?.[id] ?? 0) * 60);
  const untilExam = daysBetween(asOf, subject.examDate);
  const span = untilExam > 0 && !subject.continueAfterExam ? Math.min(horizon, untilExam) : horizon;
  const opportunities = capacity.slice(firstDay, firstDay + span).filter(Boolean).length;
  const wanted = Math.max(1, Math.min(opportunities, Math.ceil(target / MAX_STUDY_BLOCK_MINUTES)));
  const prior = daysBetween(monday, options.lastStudy?.[id]);
  return {
    id, target, wanted, gap: span / wanted, prior: prior < 0 ? prior : null,
    effort: effortOf(subject), priority: p.eligible ? options.weights?.[id] ?? p.score : 0,
    pressure: options.deadlinePlacement === false ? 0 : Math.max(p.urgency / 3, p.boost / 2),
    preferred: subject.preferredDay,
    requirements: subjectRequirements(phase, subject, asOf, firstDay * 1440, target),
  };
}

// A day's share of credited minutes, not its block count, determines concentration.
// Inverse Simpson concentration gives the equivalent number of equally sized visits.
// Spacing uses substantial visits only. A token fragment cannot create a new interval.
function practice(course, minutes, actual) {
  const { wanted, gap, prior, target } = course;
  const days = actual.flatMap((m, day) => m ? [day] : []);
  const total = sum(actual);
  const shares = actual.map(m => ratio(m, total));
  const effectiveDays = ratio(1, sum(shares.map(x => x ** 2)));
  const minimum = Math.min(SHORT_STUDY_BLOCK_MINUTES, target / wanted);
  const visits = days.filter(d => minutes[d] > 0 && minutes[d] >= minimum);
  const visitMinutes = visits.map(d => minutes[d]);
  const effectiveVisits = ratio(sum(visitMinutes) ** 2, sum(visitMinutes.map(m => m ** 2)));
  const intervals = prior === null ? visits : [prior, ...visits];
  const gaps = intervals.slice(1).map((day, i) => day - intervals[i]);
  // Symmetric relative fit penalises bunching and long gaps. Saturate at
  // the desired visit count, so extra visits earn no count bonus.
  const fit = gaps.map(n => Math.min(n / gap, gap / n));
  const spacing = wanted === 1 && prior === null ? 0 : ratio(sum(fit), Math.max(
    gaps.length, wanted - Number(prior === null)));
  return {
    days, distinctDays: days.length, minutesByDay: actual, peakShare: Math.max(...shares), effectiveDays,
    wantedDays: wanted, idealGap: gap, visits, gaps, spacing,
    frequency: Math.min(1, effectiveVisits / wanted),
  };
}

function dailyMetrics(day, capacityMinutes, slots, courses, preferred, overhead, phase) {
  const subjects = new Set();
  let scheduledMinutes = 0, productiveMinutes = 0;
  let workload = phase.datedWorkload?.academicDays?.[day].reservedEffort || 0;
  let transitions = 0, runs = 0, switching = 0, consecutive = 0;
  let shortBlocks = 0, short = 0, duration = 0;
  let previous, previousEffort, previousProductive;
  for (const s of slots) {
    const minutes = s.end - s.start;
    const productive = Math.max(0, minutes - overhead);
    const customEffort = phase.academicType === "lecture" ? phase.activityEffort?.[s.activity || "study"] : null;
    const effort = customEffort ?? courses.get(s.subjectId).effort;
    subjects.add(s.subjectId);
    scheduledMinutes += minutes;
    productiveMinutes += productive;
    workload += productive * effort;
    if (minutes < SHORT_STUDY_BLOCK_MINUTES) shortBlocks++;
    short += minutes * Math.max(0, 1 - minutes / SHORT_STUDY_BLOCK_MINUTES);
    duration += minutes * (Math.min(1, minutes / MAX_STUDY_BLOCK_MINUTES) * effort / 10) ** 2;
    if (!previous || previous.end !== s.start || previous.subjectId !== s.subjectId) runs++;
    if (previous) {
      const residual = 60 / (60 + Math.max(0, s.start - previous.end));
      consecutive += residual * Math.min(productive, previousProductive) * (effort * previousEffort / 100) ** 2;
      if (previous.subjectId !== s.subjectId) {
        transitions++;
        switching += residual;
      }
    }
    previous = s;
    previousEffort = effort;
    previousProductive = productive;
  }
  return {
    day, capacityMinutes, scheduledMinutes, productiveMinutes, workload,
    workloadPerAvailableMinute: ratio(workload, capacityMinutes),
    subjectIds: [...subjects], distinctSubjects: subjects.size,
    diversityPenalty: Math.max(0, subjects.size - preferred) ** 2,
    transitions, blocks: slots.length, runs, extraRuns: runs - subjects.size,
    shortBlocks, short, duration, switching, consecutive,
  };
}

function qualityMetrics(days, rewards, weights, subjectCount, preferred) {
  const total = field => sum(days.map(day => day[field]));
  const minutes = total("scheduledMinutes");
  const productive = total("productiveMinutes");
  const workload = total("workload");
  const capacityMinutes = total("capacityMinutes");
  // Total variation distance between productive effort and capacity shares.
  const imbalance = workload ? sum(days.map(d => Math.abs(
    d.workload / workload - ratio(d.capacityMinutes, capacityMinutes)))) / 2 : 0;
  const active = days.filter(d => d.blocks).length;
  // Extra runs are diagnostic only. Handoffs charge lost time, short charges
  // block length, and switching charges actual changes of subject.
  const penalties = {
    imbalance,
    diversity: ratio(total("diversityPenalty"), active * Math.max(1, subjectCount - preferred) ** 2),
    switching: ratio(total("switching"), total("blocks")),
    overhead: ratio(minutes - productive, minutes),
    short: ratio(total("short"), minutes),
    duration: ratio(total("duration"), minutes),
    consecutive: ratio(total("consecutive"), productive),
  };
  const components = {};
  let net = 0;
  for (const [name, weight] of Object.entries(weights)) {
    const reward = Object.hasOwn(rewards, name);
    const normalized = reward ? rewards[name] : penalties[name];
    const contribution = normalized * weight * (reward ? 1 : -1);
    components[name] = { normalized, weight, contribution };
    net += contribution;
  }
  const cost = name => -components[name].contribution;
  return {
    components, quality: ratio(net, sum(Object.values(weights))),
    capacityMinutes, workload, scheduledMinutes: minutes, productiveMinutes: productive,
    overheadMinutes: minutes - productive, imbalance: cost("imbalance"), switching: cost("switching"),
    fatigue: cost("duration") + cost("consecutive"), fragmentation: cost("overhead") + cost("short"),
    ...Object.fromEntries(Object.keys(rewards).map(name => [name, components[name].contribution])),
  };
}

/** Build once per phase. Pass complete candidates in any order, including fixed
 * and protected sessions. options.weights are subject priorities, separate
 * from preferenceWeights. Weekly targets and deadlines use nominal minutes. */
export function createScheduleEvaluator(input, asOf, options = {}) {
  const phase = datedPlanningInput({ ...input, slots: input.slots ?? [] }, options.academicCalendar, asOf);
  const monday = dateKey(mondayFor(parseDate(asOf)));
  const firstDay = daysBetween(monday, asOf);
  const through = daysBetween(monday, phase.planUntil);
  const endDay = Number.isFinite(through) ? Math.min(7, through + 1) : 7;
  const horizon = Math.max(1, endDay - firstDay);
  const { capacity, validate } = scheduleConstraints(phase, asOf, firstDay * 1440, options.recurring);
  // Like the default handoff, these are allowances inside nominal timetable
  // minutes. They never add credit or change the live Pomodoro settings.
  const planning = options.planningMinutes ?? phase.planningMinutes ?? HANDOFF_MINUTES;
  const rest = options.breakMinutes ?? phase.breakMinutes ?? 0;
  if (![planning, rest].every(n => Number.isSafeInteger(n) && n >= 0))
    throw new RangeError("Use nonnegative whole minutes for breaks and planning.");
  const preferred = options.preferredDailySubjects ?? phase.preferredDailySubjects ?? 2;
  if (!Number.isInteger(preferred) || preferred < 1) throw new RangeError("Choose a positive daily subject count.");
  const weights = {};
  for (const [name, fallback] of Object.entries(defaultWeights(phase))) {
    const weight = options.preferenceWeights?.[name] ?? phase.preferenceWeights?.[name] ?? fallback;
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid preference weight: ${name}`);
    weights[name] = weight;
  }
  // Finite individual preferences can still overflow when added. Rescale
  // only at the numeric extremes, preserving relative influence and saved values.
  const largest = Math.max(...Object.values(weights));
  if (largest && (largest < 1e-200 || !Number.isFinite(sum(Object.values(weights)))))
    for (const name in weights) weights[name] /= largest;
  const courses = new Map(phase.subjects.map(s =>
    [s.id, courseData(phase, s, asOf, monday, firstDay, horizon, capacity, options)]));
  const targets = [...courses.values()];
  const totalTarget = sum(targets.map(c => c.target));
  const priorities = targets.filter(c => c.target && c.priority > 0).map(c => c.priority);
  const mean = ratio(sum(priorities), priorities.length);
  const reference = new Set((options.reference ?? phase.slots).filter(s => !locked(s)).map(key));

  return function evaluate(candidate) {
    const { violations, slots } = validate(candidate);
    const ordered = slots.filter(s => courses.has(s.subjectId)).sort(chronological);
    const days = capacity.map((minutes, day) =>
      dailyMetrics(day, minutes, ordered.filter(s => s.day === day), courses, preferred, planning + rest, phase));
    let useful = 0;
    const rewards = { frequency: 0, spacing: 0, urgency: 0, preference: 0, stability: 0 };
    const subjects = targets.map(c => {
      const sessions = ordered.filter(s => s.subjectId === c.id);
      const minutes = Array(7).fill(0);
      const actual = Array(7).fill(0);
      let scheduled = 0;
      for (const s of sessions) {
        const length = s.end - s.start;
        const credit = Math.min(length, Math.max(0, c.target - scheduled));
        scheduled += length;
        actual[s.day] += length;
        minutes[s.day] += credit;
        const share = ratio(credit, totalTarget);
        rewards.urgency += share * c.pressure * Math.max(0, endDay - Math.max(firstDay, s.day)) / horizon;
        if (s.day === c.preferred) rewards.preference += share;
        if (!locked(s) && reference.has(key(s))) rewards.stability += share;
      }
      const distribution = practice(c, minutes, actual);
      const credit = sum(minutes);
      rewards.frequency += ratio(credit, totalTarget) * distribution.frequency;
      rewards.spacing += ratio(credit, totalTarget) * distribution.spacing;
      // Preserve the original priority-weighted coverage diagnostic. Priority
      // already shaped allocation and must not override actual target minutes.
      const weight = c.priority > 0 ? 0.6 + 0.8 * c.priority / (c.priority + mean) : 0;
      useful += weight * credit / 60 * (1.25 - 0.25 * ratio(credit, c.target));
      return { ...c.requirements(sessions, scheduled), distribution, effort: c.effort };
    });
    const mandatory = sum(subjects.map(s => s.mandatoryViolationMinutes));
    const onTimeMinutes = sum(subjects.map(s => s.onTimeMinutes));
    const unallocated = sum(subjects.map(s => s.unallocatedMinutes));
    const excess = sum(subjects.map(s => s.excessMinutes));
    const metrics = qualityMetrics(days, rewards, weights, courses.size, preferred);
    const valid = !violations.length;
    return {
      valid, violations, feasible: valid && !mandatory, mandatoryViolationMinutes: mandatory, onTimeMinutes,
      targetMinutes: totalTarget, unallocatedMinutes: unallocated, unallocatedHours: unallocated / 60,
      excessMinutes: excess, targetsMet: !unallocated && !excess,
      capacityShortfallMinutes: Math.max(0, totalTarget - metrics.capacityMinutes),
      subjects, days, preferredDailySubjects: preferred, useful, ...metrics,
      score: summaryScore(valid, mandatory, onTimeMinutes, totalTarget - unallocated, excess, metrics.quality),
      tieBreak: JSON.stringify(ordered.map(position)),
    };
  };
}
