import test from "node:test";
import assert from "node:assert/strict";

async function audioFixture(name, run) {
  const before = globalThis.window;
  const sources = [];
  let decode = async () => ({ duration: 3 });
  class AudioContext {
    state = "running"; currentTime = 0; destination = {};
    decodeAudioData(bytes) { return decode(bytes); }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    createOscillator() { return this.createBufferSource(); }
    createBufferSource() {
      const source = { frequency: {}, starts: 0, stops: [], disconnected: false,
        connect() {}, start() { this.starts++; }, stop(at) { this.stops.push(at); }, disconnect() { this.disconnected = true; } };
      sources.push(source); return source;
    }
  }
  globalThis.window = { AudioContext };
  try {
    const audio = await import(`../src/lib/sessionSounds.js?playback-test=${name}`);
    await audio.unlockSessionAudio();
    await run({ ...audio, sources, setDecode: value => { decode = value; } });
  } finally {
    if (before === undefined) delete globalThis.window; else globalThis.window = before;
  }
}

test("cancelling a chime stops every scheduled tone and frees its audio nodes", async () => {
  await audioFixture("tones", async ({ playSessionSound, sources }) => {
    const controller = new AbortController();
    await playSessionSound("end", {}, { signal: controller.signal });
    assert.equal(sources.length, 4);
    controller.abort();
    assert.ok(sources.every(source => source.disconnected && source.stops.at(-1) === undefined));
    const cancelled = new AbortController(); cancelled.abort();
    await playSessionSound("start", {}, { signal: cancelled.signal });
    assert.equal(sources.length, 4, "Cancelled alerts must never create new tones");
  });
});

test("a custom sound still decoding after reset/skip cannot ring in the new interval", async () => {
  await audioFixture("decode", async ({ playSessionSound, sources, setDecode, getSessionAudioStatus }) => {
    let finishDecode, started;
    const decoding = new Promise(resolve => { started = resolve; });
    setDecode(() => new Promise(resolve => { finishDecode = resolve; started(); }));
    const controller = new AbortController();
    const pending = playSessionSound("end", { customSound: { data: "data:audio/wav;base64,UklGRg==" } }, { signal: controller.signal });
    await decoding;
    controller.abort(); finishDecode({ duration: 3 }); await pending;
    assert.equal(sources.length, 0);
    assert.equal(getSessionAudioStatus().state, "ready", "Cancellation is not an audio error");
  });
});

test("a playing custom sound is stopped when its interval is left", async () => {
  await audioFixture("custom", async ({ playSessionSound, sources }) => {
    const controller = new AbortController();
    await playSessionSound("end", { customSound: { data: "data:audio/wav;base64,UklGRg==" } }, { signal: controller.signal });
    assert.equal(sources[0].starts, 1);
    controller.abort();
    assert.equal(sources[0].disconnected, true);
    assert.equal(sources[0].stops.at(-1), undefined);
  });
});

test("a custom alert delayed by background decoding is dropped instead of ringing late", async t => {
  let at = 1000;
  t.mock.method(Date, "now", () => at);
  await audioFixture("stale", async ({ playSessionSound, sources, setDecode, getSessionAudioStatus }) => {
    let finishDecode, started;
    const decoding = new Promise(resolve => { started = resolve; });
    setDecode(() => new Promise(resolve => { finishDecode = resolve; started(); }));
    const pending = playSessionSound("end", { customSound: { data: "data:audio/wav;base64,UklGRg==" } });
    await decoding;
    at += 3000; finishDecode({ duration: 3 }); await pending;
    assert.equal(sources.length, 0);
    assert.equal(getSessionAudioStatus().state, "ready");
  });
});
