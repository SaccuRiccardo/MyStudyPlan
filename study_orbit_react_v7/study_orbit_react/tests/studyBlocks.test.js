import test from "node:test";
import assert from "node:assert/strict";
import { composeStudyBlocks } from "../src/lib/studyBlocks.js";

const durations = (candidate) => candidate.map((block) => block.studyMinutes);

test("weekly allocations produce deterministic exact half-hour partitions capped at 180 minutes", () => {
  for (const hours of [0.5, 1, 1.5, 2, 3, 3.5, 4, 5, 7, 10, 15, 20]) {
    const minutes = hours * 60;
    const candidates = composeStudyBlocks(minutes);
    assert.ok(candidates.length > 0);
    assert.deepEqual(candidates, composeStudyBlocks(minutes));
    assert.equal(new Set(candidates.map((candidate) => durations(candidate).join())).size, candidates.length);
    for (const candidate of candidates) {
      const blocks = durations(candidate);
      assert.equal(blocks.reduce((sum, length) => sum + length, 0), minutes);
      assert.ok(blocks.every((length) => length >= 30 && length <= 180 && length % 30 === 0));
    }
    if (hours >= 1.5) assert.ok(durations(candidates[0]).every((length) => length >= 90));
  }
  assert.deepEqual(composeStudyBlocks(0), [[]]);
  assert.throws(() => composeStudyBlocks(75), RangeError);
});

test("the first candidate avoids needless short blocks and retains useful alternatives", () => {
  assert.deepEqual(durations(composeStudyBlocks(210)[0]), [120, 90]);
  assert.deepEqual(durations(composeStudyBlocks(240)[0]), [120, 120]);
  const fiveHours = composeStudyBlocks(300, { effort: 10 }).map(durations);
  assert.deepEqual(fiveHours[0], [150, 150]);
  assert.ok(fiveHours.some((candidate) => candidate.join() === "180,120"));
  assert.deepEqual(durations(composeStudyBlocks(300, { effort: 1 })[0]), [180, 120]);
  assert.deepEqual(durations(composeStudyBlocks(300, { effort: 10, effortSensitivity: 0 })[0]), [180, 120]);
});

test("available time can force shorter blocks and overhead stays outside the study total", () => {
  const candidates = composeStudyBlocks(180, {
    maxBlockMinutes: 80, breakMinutes: 10, planningMinutes: 5,
  });
  assert.deepEqual(durations(candidates[0]), [60, 60, 60]);
  for (const candidate of candidates) {
    assert.equal(durations(candidate).reduce((sum, length) => sum + length, 0), 180);
    for (const { studyMinutes, breakMinutes, planningMinutes } of candidate) {
      assert.ok(studyMinutes + breakMinutes + planningMinutes <= 80);
      assert.equal(breakMinutes, 10);
      assert.equal(planningMinutes, 5);
    }
  }
  assert.deepEqual(composeStudyBlocks(30, { maxBlockMinutes: 25 }), []);
});
