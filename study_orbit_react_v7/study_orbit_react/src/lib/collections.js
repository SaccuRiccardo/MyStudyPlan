import { createDatedSchedule, datedMinutes } from "./datedSchedule.js";
import { calendarDates } from "./academicCalendar.js";
import { allocateWeek } from "./allocationEngine.js";
import { segmentWeeks, forecastPhase } from "./phaseGenerator.js";
import { daysBetween, priorityErrors, priorityOf } from "./priorityEngine.js";
import { studyWindows, presetErrors } from "./availability.js";
import { recommendStudyPlan } from "./recommendationEngine.js";
import { optimiseTimetable } from "./fillTimetable.js";
import { dateKey, mondayFor, parseDate, mondayIndex, datedTime } from "./time.js";

export const addDays = (date, n) =>
  new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10);
const limit = 64;
const open = (s) => (s.deadlines || []).filter((d) => d.status === "open");
function boundaries(config) {
  const { start, end, subjects, changes, minimum, name } = config;
  const days = daysBetween(start, end) + 1;
  if (!name.trim() || !subjects.length)
    throw Error("Name the collection and choose subjects.");
  if (!(
    days >= 1 &&
    days <= 366 &&
    Number.isInteger(minimum) &&
    minimum >= 1 &&
    minimum <= 366
  ))
    throw Error("Use 1–366 days for the horizon and minimum.");
  const errors = [
    ...priorityErrors(config),
    ...[config, ...changes].flatMap((c) => presetErrors(c.availability)),
  ];
  if (errors.length) throw Error(errors.join(" "));
  const cuts = new Map([[start, "Planning begins"]]);
  function cut(date, reason) {
    if (date >= start && date <= end)
      cuts.set(date, [cuts.get(date), reason].filter(Boolean).join(" · "));
  }
  for (const s of subjects) {
    if (s.examDate) cut(s.examDate, s.name + " exam");
    for (const d of open(s))
      if (d.date >= start && d.date < end)
        cut(addDays(d.date, 1), "After " + s.name + " · " + d.name);
  }
  for (const c of changes) {
    if (
      !(daysBetween(start, c.date) > 0 && c.date <= end) ||
      changes.filter((x) => x.date === c.date).length > 1
    )
      throw Error("Choose distinct availability changes inside the horizon.");
    cut(c.date, "Availability changes");
  }
  return cuts;
}
function availabilityAt(config, from) {
  const source =
    config.changes
      .filter((x) => x.date <= from)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1) || config;
  return source.availability;
}

// Partition independently between compulsory dates. The recovered dynamic
// program penalises extra transitions and weights partial weeks by length.
export function propose(config) {
  const cuts = boundaries(config);
  const hard = [...cuts.keys()].sort();
  for (const [i, start] of hard.entries()) {
    const end = hard[i + 1] ? addDays(hard[i + 1], -1) : config.end;
    if (daysBetween(start, end) + 1 < 2 * config.minimum) continue;
    const phase = forecastPhase(
      { subjects: config.subjects },
      config.start,
      start,
    );
    const availability = availabilityAt(config, start);
    const allocationAt = (subjects, day) => {
      const base = { subjects, availability, slots: [], targetHours: {} };
      const regular = allocateWeek(base, day);
      const { targetHours } = regular.targetHours && config.academicCalendar
        ? allocateWeek({ ...base, targetHours: regular.targetHours }, day, { academicCalendar: config.academicCalendar })
        : regular;
      return targetHours && subjects.map((s) => targetHours[s.id]);
    };
    let previous = start;
    for (const { from, reason } of segmentWeeks(
      phase,
      start,
      end,
      allocationAt,
    )) {
      if (
        daysBetween(previous, from) >= config.minimum &&
        daysBetween(from, end) + 1 >= config.minimum
      ) {
        cuts.set(from, reason);
        previous = from;
      }
    }
  }
  return [...cuts.keys()].sort().map((from, i) => ({
    from,
    name: "Phase " + (i + 1),
    reason: cuts.get(from),
    fixed: hard.includes(from),
  }));
}

// A template covers at most one occurrence of each weekday. Clip overnight
// windows at the civil boundary shared by adjacent phases.
function template(availability, from, days) {
  const first = mondayIndex(parseDate(from));
  const windows = studyWindows(availability.windows).flatMap((w) => {
    const offset = (w.day - first + 7) % 7;
    const end = Math.min(w.end, (days - offset) * 1440);
    return w.start < end ? [{ ...w, end, kind: "study" }] : [];
  });
  return { ...availability, windows };
}

// Count complete occurrences up to civil midnight, including overnight
// sessions only when their end lies inside the interval.
function scheduledThrough(phase, from, until, subjectId, calendar) {
  if ((calendar || phase.academicType === "lecture") && from <= until) {
    const schedule = createDatedSchedule(phase, calendar);
    const cutoff = parseDate(addDays(until, 1));
    return calendarDates(from, until).reduce((sum, date) => {
      const base = parseDate(date);
      return sum + schedule.slotsOn(base).filter(slot => (!slot.academic || slot.activity === "project") && !slot.calendarConflict &&
        slot.subjectId === subjectId && datedTime(base, slot.end) <= cutoff)
        .reduce((minutes, slot) => minutes + datedMinutes(base, slot), 0);
    }, 0);
  }
  const { slots } = phase;
  const days = daysBetween(from, until) + 1;
  const first = mondayIndex(parseDate(from));
  let minutes = 0;
  for (const slot of slots) {
    if (slot.subjectId !== subjectId) continue;
    const offset = (slot.day - first + 7) % 7;
    const last = days - Math.ceil(slot.end / 1440);
    if (last >= offset)
      minutes += (1 + Math.floor((last - offset) / 7)) * (slot.end - slot.start);
  }
  return minutes;
}

// Read-only projection. Use the selected phase's current deadline definitions
// and replace its saved template with the draft when reviewing edits.
export function collectionCoverage(phase, phases, calendar) {
  const earlier = phases.filter(p => p.collection?.id === phase.collection.id &&
    p.id !== phase.id && p.period.until < phase.period.from);
  const templates = [...earlier, phase];
  const rows = [];
  for (const subject of phase.subjects) {
    const demand = s => JSON.stringify(open(s).filter(d => d.requiredHours)
      .map(d => [d.id, d.date, d.requiredHours]));
    const current = demand(subject);
    const changed = earlier.some(p => {
      const prior = p.subjects.find(s => s.id === subject.id);
      return prior && demand(prior) !== current;
    });
    let credited = 0;
    for (const d of open(subject).sort((a, b) => a.date.localeCompare(b.date))) {
      if (!d.requiredHours || d.date > phase.period.until) continue;
      const available = templates.reduce((sum, p) => sum + scheduledThrough(
        p, p.period.from, p.period.until < d.date ? p.period.until : d.date, subject.id, calendar,
      ), 0);
      const required = d.requiredHours * 60;
      const onTime = Math.min(required, available - credited);
      credited += onTime;
      rows.push({ subjectId: subject.id, name: subject.name, deadline: d.name,
        date: d.date, changed, onTime, missing: required - onTime });
    }
  }
  return rows;
}

export function generate(config, rows = propose(config), cache = new Map()) {
  const mandatory = boundaries(config);
  if (rows.length > limit)
    throw Error(
      "At most 64 phases. Shorten the horizon or increase the minimum.",
    );
  if ([...mandatory.keys()].some((date) => !rows.some((r) => r.from === date)))
    throw Error("Keep exam, deadline and availability boundaries.");
  if (
    rows[0]?.from !== config.start ||
    rows.some(
      (r, i) =>
        !r.name.trim() ||
        !Number.isFinite(daysBetween(config.start, r.from)) ||
        r.from > config.end ||
        (i && r.from <= rows[i - 1].from),
    )
  )
    throw Error("Name every phase and keep start dates in increasing order.");
  const remaining = new Map();
  return rows.map(({ from, name, reason, academicType = config.academicType || "independent" }, index) => {
    const until = rows[index + 1]
      ? addDays(rows[index + 1].from, -1)
      : config.end;
    const days = daysBetween(from, until) + 1;
    const availability = template(availabilityAt(config, from), from, days);
    const warnings = [];
    const subjects = forecastPhase(
      { subjects: config.subjects },
      config.start,
      from,
    ).subjects.map((s) => {
      const active = priorityOf(s, from).eligible;
      if (!active && open(s).length)
        warnings.push(
          s.name + ": inactive with open deadlines. Check continued study.",
        );
      const scale = Math.min(days / 7, 1);
      // Every in-range deadline falls on the last day of this phase.
      // Reserve a share even if it is beyond the allocator's current week.
      const deadlines = open(s)
        .filter((d) => d.date >= from)
        .map((d) => ({
          ...d,
          requiredHours:
            active && d.date <= until
              ? (remaining.get(JSON.stringify([s.id, d.id])) ??
                d.requiredHours ??
                0)
              : 0,
        }));
      const required = deadlines.reduce((sum, d) => sum + d.requiredHours, 0);
      const weeklyNeed = Math.ceil((2 * required) / Math.max(1, days / 7)) / 2;
      const minHours = active
        ? Math.max(weeklyNeed, Math.floor((s.minHours || 0) * scale * 2) / 2)
        : 0;
      return {
        ...s,
        minHours,
        maxHours:
          active && s.maxHours != null
            ? Math.ceil(s.maxHours * scale * 2) / 2
            : active
              ? s.maxHours
              : 0,
        deadlines,
      };
    });
    const base = {
      ...config.preferences,
      academicType,
      ...(academicType === "lecture" && {
        lectures: structuredClone((config.lectures || []).filter(row => subjects.some(subject => subject.id === row.subjectId))),
        activityEffort: structuredClone(config.activityEffort || {}),
        learningPolicy: structuredClone(config.learningPolicy || {}),
      }),
      subjects,
      availability,
      smartPlanning: true,
      manualTargets: {},
      planningMode: "flexible",
      slots: [],
      targetHours: {},
    };
    const weights = Object.fromEntries(
      subjects.map((s) => [s.id, priorityOf(s, from).score]),
    );
    // Allocate at the real start, then lay out the eligible weekdays on a
    // Monday-based grid, even for a Friday–Tuesday phase.
    let { allocation } = recommendStudyPlan(base, { asOf: from });
    warnings.push(...allocation.errors);
    if (allocation.errors.length) {
      // Preserve the warning and try a best-effort fill without hard minima.
      const relaxed = subjects.map((s) => ({
        ...s,
        minHours: 0,
        deadlines: s.deadlines.map((d) => ({ ...d, requiredHours: 0 })),
      }));
      allocation = recommendStudyPlan(
        { ...base, subjects: relaxed },
        { asOf: from },
      ).allocation;
    }
    const phase = {
      ...base,
      targetHours: allocation.targetHours || {},
      totalTarget: allocation.totalTarget || 0,
    };
    const asOf = dateKey(mondayFor(parseDate(from)));
    const key = JSON.stringify([phase, asOf, weights]);
    let result = cache.get(key);
    if (!result && !allocation.errors.length && phase.totalTarget) {
      result = optimiseTimetable(phase, { asOf, weights, recurring: true, maxEvaluations: 48 });
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, result);
    }
    if (result) {
      const e = result.evaluation;
      if (e.valid) phase.slots = result.slots;
      else warnings.push("Invalid timetable");
      if (e.mandatoryViolationMinutes || e.unallocatedMinutes)
        warnings.push(
          "Unmet requirements: " +
            e.mandatoryViolationMinutes +
            " min · Unallocated: " +
            e.unallocatedMinutes +
            " min",
        );
    }
    if (!phase.slots.length) warnings.push("No sessions scheduled");
    // Credit each projected hour once, earliest deadline first. Keep original
    // statuses and hours in saved data. No diary credit is created here.
    const totals = {};
    for (const s of config.subjects) {
      let hours = scheduledThrough({ ...phase, period: { from, until } }, from, until, s.id, config.academicCalendar) / 60;
      totals[s.id] = hours;
      for (const d of open(s).sort((a, b) => a.date.localeCompare(b.date))) {
        if (d.date < from) {
          if (index === 0) warnings.push(s.name + " · " + d.name + " overdue");
          continue;
        }
        const id = JSON.stringify([s.id, d.id]);
        const need = remaining.get(id) ?? d.requiredHours ?? 0;
        remaining.set(id, Math.max(0, need - hours));
        hours = Math.max(0, hours - need);
        if (d.date <= until && remaining.get(id))
          warnings.push(
            s.name +
              " · " +
              d.name +
              ": " +
              remaining.get(id) +
              "h short by " +
              d.date,
          );
      }
    }
    return {
      ...phase,
      name,
      subjects: structuredClone(config.subjects),
      period: {
        from,
        until,
        reason: mandatory.get(from) || reason,
        weights,
        totals,
        warnings,
        quality: result?.evaluation.quality,
      },
    };
  });
}
export function approveCollection(state, name, phases, id) {
  const additions = structuredClone(phases).map((p, i) => ({
    ...p,
    id: id + "-" + i,
    collection: { id, name },
  }));
  state.phases.push(...additions);
  state.phase ??= additions[0].id;
}
