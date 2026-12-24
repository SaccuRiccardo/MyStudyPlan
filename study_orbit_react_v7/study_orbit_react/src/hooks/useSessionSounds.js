import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  createSessionSoundTracker,
  getSessionAudioStatus,
  playSessionSound,
  subscribeSessionAudioStatus,
  unlockSessionAudio,
} from "../lib/sessionSounds.js";

/** Keep alerts active across workspace pages, with no stale sounds on first load. */
export function useSessionSounds({ phase, now, settings = {}, suppressed = false, datedSchedule }) {
  const tracker = useRef(null);
  const playback = useRef(null);
  if (!tracker.current) tracker.current = createSessionSoundTracker();
  const enabled = !!(settings.sessionStartSound || settings.sessionEndSound);
  const audio = useSyncExternalStore(subscribeSessionAudioStatus, getSessionAudioStatus);

  useEffect(() => {
    if (!enabled) return;
    const unlock = () => { unlockSessionAudio().catch(() => {}); };
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [enabled]);

  useEffect(() => {
    if (suppressed) playback.current?.abort();
    return () => playback.current?.abort();
  }, [suppressed]);

  useEffect(() => {
    // A timer can stop between dashboard clock ticks. Consume up to the actual
    // transition time so its last calendar boundary cannot arrive afterward.
    const events = tracker.current.tick(phase, Date.now(), settings, suppressed, datedSchedule);
    for (const event of events) {
      playback.current?.abort();
      const controller = new AbortController();
      playback.current = controller;
      playSessionSound(event.kind, settings, { signal: controller.signal }).catch(() => {});
    }
  }, [phase, now, settings, suppressed, datedSchedule]);

  return { soundError: enabled && audio.state === "blocked" ? audio.message : "" };
}
