import test from "node:test";
import assert from "node:assert/strict";
import { createSessionSoundTracker, sessionSoundEvents } from "../src/lib/sessionSounds.js";

const settings = { sessionStartSound: true, sessionEndSound: true };
const phase = { id: "semester", slots: [
  { id: "first", day: 0, start: 540, end: 600 },
  { id: "second", day: 0, start: 600, end: 660 },
] };
const monday = (hours, minutes = 0, seconds = 0) => new Date(2026, 10, 9, hours, minutes, seconds);

test("independent sound switches ring only on crossed boundaries", () => {
  assert.deepEqual(sessionSoundEvents(phase, monday(8, 59, 59), monday(9), settings).map((event) => event.kind), ["start"]);
  assert.deepEqual(sessionSoundEvents(phase, monday(9, 59, 59), monday(10), settings).map((event) => event.kind), ["end"]);
  assert.deepEqual(sessionSoundEvents(phase, monday(9, 59, 59), monday(10), { sessionStartSound: true }), []);
  assert.deepEqual(sessionSoundEvents(phase, monday(8, 59, 59), monday(9), { sessionEndSound: true }), []);
  assert.deepEqual(sessionSoundEvents(phase, monday(8, 59, 59), monday(9), {}), []);
});

test("start sound follows actual start after the previous ten-minute handoff", () => {
  assert.deepEqual(sessionSoundEvents(phase, monday(9, 59, 59), monday(10), { sessionStartSound: true }), []);
  const events = sessionSoundEvents(phase, monday(10, 9, 59), monday(10, 10), settings);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "start");
  assert.match(events[0].key, /second:start/);
});

test("overnight and Sunday continuation alerts use their originating study day", () => {
  const overnight = { id: "overnight", slots: [
    { id: "late", day: 6, start: 1380, end: 1500 },
    { id: "following", day: 6, start: 1500, end: 1560 },
  ] };
  const end = sessionSoundEvents(overnight, monday(0, 59, 59), monday(1), settings);
  assert.equal(end[0].kind, "end");
  assert.match(end[0].key, /2026-11-08:late:end/);
  const start = sessionSoundEvents(overnight, monday(1, 9, 59), monday(1, 10), settings);
  assert.equal(start[0].kind, "start");
  assert.match(start[0].key, /2026-11-08:following:start/);
});

test("a background minute can deliver a recent sound while a long sleep never replays stale alerts", () => {
  assert.equal(sessionSoundEvents(phase, monday(8, 59, 30), monday(9, 0, 30), settings).length, 1);
  assert.deepEqual(sessionSoundEvents(phase, monday(8, 58), monday(9, 2), settings), []);
  assert.deepEqual(sessionSoundEvents(phase, null, monday(9), settings), []);
  assert.deepEqual(sessionSoundEvents(phase, monday(9, 1), monday(9), settings), []);
});

test("tracker does not replay on initial load, settings changes, schedule edits, or backwards clocks", () => {
  const tracker = createSessionSoundTracker();
  assert.deepEqual(tracker.tick(phase, monday(8, 59, 59), settings), []);
  assert.equal(tracker.tick(phase, monday(9), settings).length, 1);
  assert.deepEqual(tracker.tick(phase, monday(9), settings), []);
  assert.deepEqual(tracker.tick(phase, monday(8, 59, 59), settings), []);
  assert.deepEqual(tracker.tick(phase, monday(9), settings), []);
  assert.deepEqual(tracker.tick(phase, monday(9, 59, 59), {}), []);
  assert.deepEqual(tracker.tick(phase, monday(10), settings), []);
  const edited = { ...phase, slots: [{ ...phase.slots[0], start: 601, end: 660 }] };
  assert.deepEqual(tracker.tick(edited, monday(10, 1), settings), []);
});

test("fully consumed short sessions do not produce phantom start or end sounds", () => {
  const short = { ...phase, slots: [...phase.slots, { id: "consumed", day: 0, start: 660, end: 665 }] };
  assert.deepEqual(sessionSoundEvents(short, monday(11, 4, 59), monday(11, 5), settings), []);
});

test("Pomodoro suppression consumes calendar boundaries without replaying them when it stops", () => {
  const tracker = createSessionSoundTracker();
  tracker.tick(phase, monday(8, 59, 58), settings);
  assert.deepEqual(tracker.tick(phase, monday(8, 59, 59), settings, true), []);
  assert.deepEqual(tracker.tick(phase, monday(9), settings, true), []);
  assert.deepEqual(tracker.tick(phase, monday(9, 0, 1), settings), []);
  assert.deepEqual(tracker.tick(phase, monday(9, 0, 2), settings), []);
  // Calendar alerts resume normally for subsequent boundaries.
  tracker.tick(phase, monday(9, 59, 59), settings);
  assert.deepEqual(tracker.tick(phase, monday(10), settings).map(event => event.kind), ["end"]);
});

test("a calendar boundary in the final partial Pomodoro tick stays silent", () => {
  const tracker = createSessionSoundTracker();
  tracker.tick(phase, monday(8, 59, 58), settings, true);
  tracker.tick(phase, monday(8, 59, 59), settings, true);
  // The timer stops after 09:00 but before the next scheduled calendar check.
  assert.deepEqual(tracker.tick(phase, new Date(+monday(9) + 200), settings), []);
  assert.deepEqual(tracker.tick(phase, monday(9, 0, 1), settings), []);
  tracker.tick(phase, monday(8, 59, 59), settings);
  assert.deepEqual(tracker.tick(phase, monday(9), settings), [], "A backwards clock must not replay a suppressed alert");
});

test("audio unlock reports failures and test sounds use distinct rising/falling notes", async () => {
  const { unlockSessionAudio, playSessionSound, getSessionAudioStatus } = await import("../src/lib/sessionSounds.js");
  const previousWindow = globalThis.window;
  let allowed = false;
  const frequencies = [];
  globalThis.window = { AudioContext: class {
    get state() { return allowed ? "running" : "suspended"; }
    currentTime = 0;
    destination = {};
    async resume() { if (!allowed) throw new Error("Browser audio blocked"); }
    createOscillator() {
      return { frequency: { set value(value) { frequencies.push(value); } }, connect() {}, start() {}, stop() {}, disconnect() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
    }
  } };
  try {
    await assert.rejects(unlockSessionAudio(), /Browser audio blocked/);
    assert.equal(getSessionAudioStatus().state, "blocked");
    await assert.rejects(playSessionSound(), /Click Test sound/);
    allowed = true;
    await unlockSessionAudio();
    await playSessionSound("start");
    await playSessionSound("end");
    assert.deepEqual(frequencies, [659.25, 880, 659.25, 880, 880, 659.25, 880, 659.25]);
    assert.equal(getSessionAudioStatus().state, "ready");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});


test("custom audio and volume survive normalization and reject invalid uploads", async () => {
  const { soundSettingsError, readSoundFile } = await import("../src/lib/sessionSounds.js");
  const { normalizeState } = await import("../src/lib/planner.js");
  const { migrateExport } = await import("../src/lib/legacy.js");
  const customSound = { name: "My alert.wav", data: "data:audio/wav;base64,UklGRg==" };
  const state = normalizeState({ settings: { soundVolume: 0.65, customSound } });
  assert.deepEqual(normalizeState(migrateExport(JSON.parse(JSON.stringify(state)))).settings.customSound, customSound);
  assert.equal(state.settings.soundVolume, 0.65);
  assert.equal(soundSettingsError(state.settings), null);
  assert.ok(soundSettingsError({ soundVolume: 2 }));
  assert.ok(soundSettingsError({ customSound: { name: "bad", data: "https://example.com" } }));
  await assert.rejects(readSoundFile({ type: "text/plain", size: 100 }), /audio file/);
  await assert.rejects(readSoundFile({ type: "audio/wav", size: 2 * 1024 * 1024 }), /1 MB/);
});
