import { useState, useSyncExternalStore } from "react";
import { BellRing, Volume2 } from "lucide-react";
import FilePicker from "./FilePicker.jsx";
import {
  getSessionAudioStatus,
  playSessionSound,
  subscribeSessionAudioStatus,
  unlockSessionAudio,
  readSoundFile,
} from "../lib/sessionSounds.js";

/** Persist independent session alerts and let the user unlock/test browser audio. */
export default function Settings({ settings, onChange }) {
  const audio = useSyncExternalStore(subscribeSessionAudioStatus, getSessionAudioStatus);
  const [testing, setTesting] = useState("");
  const [feedback, setFeedback] = useState("");

  const toggle = (field, checked) => {
    onChange({ ...settings, [field]: checked });
    setFeedback("");
    if (checked) unlockSessionAudio().catch(() => {});
  };
  const test = async (kind) => {
    setTesting(kind);
    setFeedback("");
    try {
      await unlockSessionAudio();
      await playSessionSound(kind, settings);
      setFeedback(`${kind === "start" ? "Start" : "End"} sound played. Check your device volume if you could not hear it.`);
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setTesting("");
    }
  };
  return (
    <section className="panel section-panel settings-panel" aria-labelledby="settingsTitle">
      <div className="section-top">
        <div>
          <h2 id="settingsTitle"><BellRing size={19} /> Session sounds</h2>
        </div>
      </div>
      <p className="card-desc">Calendar alerts pause while Pomodoro runs.</p>
      <div className="sound-settings">
        <label className="sound-setting">
          <input type="checkbox" checked={!!settings.sessionStartSound}
            onChange={(event) => toggle("sessionStartSound", event.target.checked)} />
          <span>Session start</span>
        </label>
        <label className="sound-setting">
          <input type="checkbox" checked={!!settings.sessionEndSound}
            onChange={(event) => toggle("sessionEndSound", event.target.checked)} />
          <span>Session end</span>
        </label>
      </div>
      <div className="sound-settings">
        <label className="sound-setting"><span><strong>Alert volume: {Math.round((settings.soundVolume ?? 0.8) * 100)}%</strong>
          <input aria-label="Alert volume" type="range" min="0" max="1" step="0.05" value={settings.soundVolume ?? 0.8} onChange={(e) => onChange({ ...settings, soundVolume: Number(e.target.value) })} />
        </span></label>
      </div>
      <details className="custom-sound">
        <summary>Custom alert{settings.customSound && " · " + settings.customSound.name}</summary>
        <div className="sound-setting"><div className="sound-upload-copy"><small>Plays up to 15 seconds for both alerts. Stored locally and included in backups.</small>
          <FilePicker label={testing === "upload" ? "Reading sound…" : "Choose audio file"} fileName={settings.customSound?.name} hint="MP3, WAV or OGG · up to 1 MB" accept="audio/*" disabled={!!testing} onChange={async (e) => {
            const file = e.target.files?.[0]; e.target.value = "";
            if (!file) return;
            setTesting("upload");
            try { const customSound = await readSoundFile(file); onChange({ ...settings, customSound }); setFeedback("Sound saved. Use a test button to preview it."); }
            catch (error) { setFeedback(error.message || "This audio format could not be decoded."); }
            finally { setTesting(""); }
          }} />
        </div></div>
        {settings.customSound && <div><button className="secondary-button" onClick={() => onChange({ ...settings, customSound: null })}>Use default alert</button></div>}
      </details>
      <div className="button-row settings-tests">
        <button className="secondary-button" disabled={!!testing} onClick={() => test("start")}>
          <Volume2 size={16} /> {testing === "start" ? "Playing…" : "Test start sound"}
        </button>
        <button className="secondary-button" disabled={!!testing} onClick={() => test("end")}>
          <Volume2 size={16} /> {testing === "end" ? "Playing…" : "Test end sound"}
        </button>
      </div>
      <p className="sound-status" role="status">{feedback || audio.message}</p>
      <p className="card-desc">Keep Study Orbit open, unmuted and awake. If your browser blocks alerts, test a sound.</p>
    </section>
  );
}
