// Scheduling foundation recovered from an interrupted implementation.
// Not connected to the phase builder or automatic plan updates yet.
import { planningWindows } from "./allocationEngine.js";
import { daysBetween, effortOf, priorityOf } from "./priorityEngine.js";
import { dateKey, HANDOFF_MINUTES, mondayFor, parseDate } from "./time.js";

// Trade-offs in hour-equivalent points. These are engineering preferences,
// not estimates of retention, cognitive capacity or an optimal break length.
const value = {
  frequency: 0.08, spacing: 0.06, urgency: 0.09, preference: 0.12, stability: 0.07,
  duration: 0.04, consecutive: 0.12, imbalance: 0.06, switching: 0.04,
  overhead: 0.6, short: 0.08,
};

// Integer minute fields in the planner range from 0 to 2880, inclusive.
const position = (s) => (s.day * 2881 + s.start) * 2881 + s.end;

/**
 * Build once per problem. Score only legal candidates, including their fixed
 * slots, sorted by study day then start. The optimiser enforces feasibility.
 * The returned closure reuses scratch space but never mutates its inputs.
 * One evaluation takes O(subjects + slots + 7) time.
 */
export function createScheduleEvaluator(phase, asOf, options = {}) {
  const monday = dateKey(mondayFor(parseDate(asOf)));
  const firstDay = daysBetween(monday, asOf);
  const through = daysBetween(monday, phase.planUntil);
  const endDay = Number.isFinite(through) ? Math.min(7, through + 1) : 7;
  const horizon = Math.max(1, endDay - firstDay);
  const fixed = (phase.slots ?? []).filter((s) => s.fixed || s.protected);
  const free = planningWindows({ ...phase, slots: fixed }, asOf)
    .filter((s) => s.end - s.start >= 60);
  const capacity = new Float64Array(7);
  for (const s of [...free, ...fixed])
    if (s.day >= firstDay && s.day < endDay) capacity[s.day] += (s.end - s.start) / 60;
  const totalCapacity = capacity.reduce((sum, h) => sum + h, 0);

  const lookup = new Map();
  let sum = 0, count = 0;
  const courses = phase.subjects.map((subject) => {
    const { id } = subject;
    const p = priorityOf(subject, asOf);
    const target = Math.max(0, Number(phase.targetHours?.[id]) || 0);
    const priority = p.eligible ? options.weights?.[id] ?? p.score : 0;
    if (target > 0 && priority > 0) {
      sum += priority;
      count++;
    }
    const untilExam = daysBetween(asOf, subject.examDate);
    const span = untilExam > 0 && !subject.continueAfterExam
      ? Math.min(horizon, untilExam) : horizon;
    let availableDays = 0;
    for (let d = firstDay; d < firstDay + span; d++)
      if (capacity[d]) availableDays++;
    // One distinct day per three nominal hours, limited by real opportunities.
    const wanted = Math.max(1, Math.min(availableDays, Math.ceil(target / 3)));
    const prior = daysBetween(monday, options.lastStudy?.[id]);
    const course = {
      target, priority, weight: 0,
      intensity: effortOf(subject) / 10,
      pressure: options.deadlinePlacement === false ? 0 : Math.max(p.urgency / 3, p.boost / 2),
      preferred: subject.preferredDay,
      reference: new Set(),
      prior: prior < 0 ? prior : null,
      wanted, gap: span / wanted,
      hours: 0, days: 0, separated: 0, last: null,
    };
    lookup.set(id, course);
    return course;
  });
  const mean = count ? sum / count : 1;
  for (const c of courses) {
    // Targets already reflect priority. Compress its second influence to
    // (0.6, 1.4) to keep an hour on a low-weight manual goal worthwhile.
    if (c.priority > 0) c.weight = 0.6 + 0.8 * c.priority / (c.priority + mean);
  }
  for (const s of options.reference ?? phase.slots ?? [])
    if (!s.fixed && !s.protected) lookup.get(s.subjectId)?.reference.add(position(s));

  const load = new Float64Array(7);
  return function evaluate(slots) {
    load.fill(0);
    for (const c of courses) {
      c.hours = c.days = c.separated = 0;
      c.last = c.prior;
    }
    let scheduledMinutes = 0, overheadMinutes = 0;
    let useful = 0, frequency = 0, spacing = 0, urgency = 0, preference = 0, stability = 0;
    let fatigue = 0, imbalance = 0, switching = 0, fragmentation = 0;
    let previous = null, previousEffort = 0, previousHours = 0;
    for (const s of slots) {
      const c = lookup.get(s.subjectId);
      const minutes = s.end - s.start;
      const h = minutes / 60;
      const effort = c?.intensity ?? 0;
      scheduledMinutes += minutes;
      overheadMinutes += Math.min(HANDOFF_MINUTES, minutes);
      fragmentation += value.short * Math.max(0, 1 - h / 1.5);
      load[s.day] += h * effort;
      fatigue += value.duration * h * (h * effort / 3) ** 2;
      if (previous && previous.day === s.day) {
        const residual = 60 / (60 + Math.max(0, s.start - previous.end));
        fatigue += value.consecutive * residual * Math.min(h, previousHours)
          * (effort * previousEffort) ** 2;
        if (previous.subjectId !== s.subjectId) switching += value.switching * residual;
      }
      previous = s;
      previousEffort = effort;
      previousHours = h;

      // No positive credit beyond the goal. Locks count toward it exactly
      // once. Productive minutes are a separate estimate, never a goal unit.
      if (!c?.weight || c.hours >= c.target) continue;
      const credited = Math.min(h, c.target - c.hours);
      c.hours += credited;
      if (c.last !== s.day) {
        if (c.last !== null) c.separated += Math.min(1, (s.day - c.last) / c.gap);
        c.last = s.day;
        c.days++;
      }
      urgency += value.urgency * credited * c.pressure
        * Math.max(0, endDay - Math.max(firstDay, s.day)) / horizon;
      if (s.day === c.preferred) preference += value.preference * credited;
      if (!s.fixed && !s.protected && c.reference.has(position(s)))
        stability += value.stability * credited;
    }
    fragmentation += value.overhead * overheadMinutes / 60;

    for (const c of courses) {
      if (!c.hours) continue;
      // Concave, still increasing at the target (slope 0.75 * weight).
      useful += c.weight * c.hours * (1.25 - 0.25 * c.hours / c.target);
      frequency += value.frequency * c.hours * Math.min(1, c.days / c.wanted);
      const intervals = Math.max(c.wanted, c.days) - (c.prior === null ? 1 : 0);
      // A one-day goal with no prior visit has no interval to improve.
      if (c.wanted > 1 || c.prior !== null)
        spacing += value.spacing * c.hours * c.separated / intervals;
    }
    // Capacity-weighted variance of load per available hour, in hours.
    if (totalCapacity) {
      let totalLoad = 0;
      for (let d = firstDay; d < endDay; d++) totalLoad += load[d];
      const average = totalLoad / totalCapacity;
      for (let d = firstDay; d < endDay; d++)
        if (capacity[d])
          imbalance += value.imbalance * (load[d] - average * capacity[d]) ** 2 / capacity[d];
    }
    const score = useful + frequency + spacing + urgency + preference + stability
      - fatigue - imbalance - switching - fragmentation;
    return {
      score, useful, frequency, spacing, urgency, preference, stability,
      fatigue, imbalance, switching, fragmentation, scheduledMinutes,
      productiveMinutes: scheduledMinutes - overheadMinutes, overheadMinutes,
    };
  };
}
