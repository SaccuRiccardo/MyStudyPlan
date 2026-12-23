import { HALF_HOUR_MINUTES, halfHourUnits } from "./halfHours.js";

export const MAX_STUDY_BLOCK_MINUTES = 180;
export const PREFERRED_STUDY_BLOCK_MINUTES = 120;
export const SHORT_STUDY_BLOCK_MINUTES = 90;

/**
 * Return ranked duration partitions in descending block order. The top few
 * partitions for each subtotal and maximum block size are sufficient because
 * every additional block contributes independently to the ranking.
 *
 * Effort sensitivity (0–1) softens the preference for long blocks as the
 * subject's effort rises. This is a planning preference. Break and planning
 * minutes are optional, separate from the study total, and count against
 * maxBlockMinutes when a window limit is supplied.
 */
export function composeStudyBlocks(studyMinutes, {
  effort = 5,
  effortSensitivity = 1,
  maxBlockMinutes = Infinity,
  breakMinutes = 0,
  planningMinutes = 0,
  alternatives = 3,
} = {}) {
  const total = studyMinutes / HALF_HOUR_MINUTES;
  if (!Number.isSafeInteger(total) || total < 0)
    throw new RangeError("Use nonnegative study minutes in half-hour increments.");
  if (![breakMinutes, planningMinutes].every((minutes) => Number.isSafeInteger(minutes) && minutes >= 0))
    throw new RangeError("Use nonnegative whole minutes for breaks and planning.");
  if (!Number.isSafeInteger(alternatives) || alternatives < 1)
    throw new RangeError("Request at least one candidate decomposition.");

  const maxUnits = halfHourUnits(Math.min(
    MAX_STUDY_BLOCK_MINUTES,
    maxBlockMinutes - breakMinutes - planningMinutes,
  ));
  const preferredCeiling = MAX_STUDY_BLOCK_MINUTES -
    60 * Math.min(1, Math.max(0, effortSensitivity)) * (Math.min(10, Math.max(1, effort)) - 1) / 9;
  const empty = { lengths: [], tiny: 0, short: 0, effortCost: 0 };
  const best = Array.from({ length: total + 1 }, () => []);
  best[0] = [empty];

  for (let units = 1; units <= Math.min(total, maxUnits); units++) {
    const length = units * HALF_HOUR_MINUTES;
    const tiny = Number(length < SHORT_STUDY_BLOCK_MINUTES);
    const short = Number(length < PREFERRED_STUDY_BLOCK_MINUTES);
    const effortCost = Math.max(0, length - preferredCeiling) ** 2;
    for (let sum = units; sum <= total; sum++) {
      const withBlock = best[sum - units].map((candidate) => ({
        lengths: [length, ...candidate.lengths],
        tiny: candidate.tiny + tiny,
        short: candidate.short + short,
        effortCost: candidate.effortCost + effortCost,
      }));
      best[sum] = [...best[sum], ...withBlock]
        .sort(compareCandidates)
        .slice(0, alternatives);
    }
  }

  return best[total].map(({ lengths }) => lengths.map((studyMinutes) => ({
    studyMinutes,
    breakMinutes,
    planningMinutes,
  })));
}

function compareCandidates(a, b) {
  const quality = a.tiny - b.tiny || a.short - b.short ||
    a.lengths.length - b.lengths.length || a.effortCost - b.effortCost;
  if (quality) return quality;
  for (let i = 0; i < a.lengths.length; i++) {
    if (a.lengths[i] !== b.lengths[i]) return b.lengths[i] - a.lengths[i];
  }
  return 0;
}

/** Recognise generated blocks from previous versions without migrating saved plans. */
export function isGeneratedSession(slot) {
  if (slot.generated !== undefined) return slot.generated === true;
  const originalId = `plan-${slot.day}-${slot.start}-${slot.end}-${slot.subjectId}`;
  return !!slot.autoFillRange || slot.id === originalId ||
    (typeof slot.id === "string" && slot.id.startsWith(originalId) && /^(?:-copy)+$/.test(slot.id.slice(originalId.length)));
}

export const preserveSession = (slot) =>
  !!(slot.fixed || slot.protected || (slot.subjectId && !isGeneratedSession(slot)));
