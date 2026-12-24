import { daysBetween, priorityOf } from "./priorityEngine.js";

// A common reference week makes the threshold comparable across presets.
// These are segmentation settings, independent of actual allocatable hours.
const REFERENCE_HOURS = 40;
const PHASE_PENALTY = 4; // squared hours per segment

function forecastDeadlines(subjects, start, asOf) {
  for (const subject of subjects) {
    for (const item of subject.deadlines ?? []) {
      if (item.status === "open" && start <= item.date && item.date < asOf)
        item.status = "completed";
    }
  }
}

/** Scoring projection only. Never persist assumed completions in a plan or diary. */
export function forecastPhase(phase, start, asOf) {
  if (!Number.isFinite(daysBetween(start, asOf)))
    throw new RangeError("Choose valid forecast dates.");
  const copy = structuredClone(phase);
  forecastDeadlines(copy.subjects, start, asOf);
  return copy;
}

// A week needing its own placement constraints cannot share a recurring template.
function weekEvents(subjects, from, until) {
  const events = [];
  for (const subject of subjects) {
    if ((subject.studyStatus ?? "active") !== "active") continue;
    const label = subject.name || subject.id;
    if (!subject.continueAfterExam && from <= subject.examDate && subject.examDate <= until)
      events.push(`${label} exam`);
    for (const item of subject.deadlines ?? []) {
      if (item.status === "open" && item.requiredHours > 0 &&
          from <= item.date && item.date <= until)
        events.push(`${label} · ${item.name}`);
    }
  }
  return events.join(", ");
}

function weeklySnapshots(phase, start, end, allocationAt) {
  const count = daysBetween(start, end) + 1;
  if (!Number.isInteger(count) || count < 1 || count > 366)
    throw new RangeError("Choose a date range of 1 to 366 days.");

  // Civil day ordinals avoid DST changes, including in the partial first week.
  const day0 = daysBetween("1970-01-01", start);
  const dateAt = (offset) => new Date((day0 + offset) * 86400000).toISOString().slice(0, 10);
  const projected = structuredClone(phase.subjects);
  const weeks = [];
  let previousEvents = "";
  for (let offset = 0; offset < count;) {
    const from = dateAt(offset);
    const weekday = ((day0 + offset + 3) % 7 + 7) % 7; // epoch was Thursday
    const days = Math.min(7 - weekday, count - offset);
    const until = dateAt(offset + days - 1);
    forecastDeadlines(projected, start, from);
    const scores = projected.map((subject) => priorityOf(subject, from).score);
    const total = scores.reduce((sum, score) => sum + score, 0);
    // Collections already isolate exact event dates and can supply real weekly goals.
    const hours = allocationAt?.(projected, from) ?? scores.map((score) => total ? REFERENCE_HOURS * score / total : 0);
    const events = allocationAt ? "" : weekEvents(projected, from, until);
    const reason = events ? `This week · ${events}`
      : previousEvents ? `After ${previousEvents}`
      : offset === 0 ? "Start of the planning period" : "";
    weeks.push({ from, until, days, scores, hours, reason });
    previousEvents = events;
    offset += days;
  }
  return weeks;
}

/**
 * Find the minimum-cost partition into Monday-aligned groups of weeks.
 * Cost = sum of (days covered / 7) * squared distance to group mean hours
 * plus PHASE_PENALTY per group. Boundaries with an event reason are mandatory.
 * O(weeks² * subjects) time after snapshots, O(weeks * subjects) space.
 */
export function segmentWeeks(phase, start, end, allocationAt) {
  const weeks = weeklySnapshots(phase, start, end, allocationAt);
  const costs = [0];
  const starts = [];
  for (let stop = 1; stop <= weeks.length; stop++) {
    const mean = new Float64Array(phase.subjects.length);
    let mass = 0;
    let loss = 0;
    costs[stop] = Infinity;
    for (let i = stop - 1; i >= 0; i--) {
      // Weighted Welford recurrence maintains SSE as we prepend each week.
      const weight = weeks[i].days / 7;
      const ratio = weight / (mass + weight);
      for (let j = 0; j < mean.length; j++) {
        const delta = weeks[i].hours[j] - mean[j];
        loss += mass * ratio * delta * delta;
        mean[j] += ratio * delta;
      }
      mass += weight;
      const candidate = costs[i] + loss + PHASE_PENALTY;
      if (candidate <= costs[stop]) { // prefer the longest final segment on ties
        costs[stop] = candidate;
        starts[stop] = i;
      }
      if (weeks[i].reason) break;
    }
  }

  const result = [];
  for (let stop = weeks.length; stop > 0; stop = starts[stop]) {
    const group = weeks.slice(starts[stop], stop);
    const days = group.reduce((sum, week) => sum + week.days, 0);
    // Keep absolute scores for the allocator. Only the cut criterion uses shares.
    const weights = Object.fromEntries(phase.subjects.map((subject, j) => [
      subject.id,
      group.reduce((sum, week) => sum + week.days * week.scores[j], 0) / days,
    ]));
    result.push({
      from: group[0].from,
      until: group.at(-1).until,
      weights,
      reason: group[0].reason || "Suggested weekly shares have shifted",
    });
  }
  return result.reverse();
}
