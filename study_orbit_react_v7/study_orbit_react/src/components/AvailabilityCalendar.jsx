import { useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { studyWindows, validWindow } from "../lib/availability.js";
import { DAYS, formatSlotTime } from "../lib/time.js";
import { calendarSegments, visibleRange } from "../lib/weekCalendar.js";

const STEP = 30;
const MAX_WINDOW = 720;
const clock = (minute) => minute === 1440 ? "24:00" : formatSlotTime(minute);
const timeLabel = ({ start, end }) => clock(start) + "–" + clock(end);

export default function AvailabilityCalendar({ windows, onAdd, onEdit, onAddDay }) {
  const titleId = useId();
  const [kind, setKind] = useState("study");
  const [allHours, setAllHours] = useState(false);
  const [selection, setSelection] = useState(null);
  const gesture = useRef(null);
  const segments = calendarSegments(windows.filter(validWindow));
  const usable = calendarSegments(studyWindows(windows));
  const { start, end } = allHours ? { start: 0, end: 1440 } : visibleRange(segments);
  const hourCount = (end - start) / 60;
  const percent = (minutes) => minutes * 100 / (end - start) + "%";
  const position = (row) => ({ top: percent(row.start - start), height: percent(row.end - row.start) });

  function cellAt(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = (event.clientY - rect.top) / rect.height;
    return start + Math.max(0, Math.min(end - start - STEP, Math.floor(relative * (end - start) / STEP) * STEP));
  }

  function rangeAt(event) {
    const { anchor, day } = gesture.current;
    const cell = cellAt(event);
    return {
      day, kind,
      start: Math.max(anchor + STEP - MAX_WINDOW, Math.min(anchor, cell)),
      end: Math.min(anchor + MAX_WINDOW, Math.max(anchor, cell) + STEP),
    };
  }

  function begin(event, day) {
    if (event.target.closest("button") || event.button !== 0 || !event.isPrimary) return;
    gesture.current = { pointer: event.pointerId, day, anchor: cellAt(event) };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelection(rangeAt(event));
  }

  function cancel() {
    gesture.current = null;
    setSelection(null);
  }

  return <section className="availability-calendar" aria-labelledby={titleId}>
    <h4 id={titleId}>Weekly availability calendar</h4>
    <p className="card-desc">Drag down a day to add a range, or tap to add 30 minutes. Use a day’s + button to enter exact times. Select a window of the active type to edit it below.</p>
    <div className="availability-calendar-actions">
      <div role="group" aria-label="Window type">
        <button type="button" className="secondary-button" aria-pressed={kind === "study"}
          onClick={() => setKind("study")}>Study time</button>
        <button type="button" className="secondary-button" aria-pressed={kind === "unavailable"}
          onClick={() => setKind("unavailable")}>Unavailable time</button>
      </div>
      <button type="button" className="subtle-button" onClick={() => setAllHours(!allHours)}>
        {allHours ? "Show planned hours" : "Show all 24 hours"}
      </button>
    </div>
    <div className="availability-calendar-scroll" tabIndex={0} role="region" aria-label="Recurring availability grid">
      <div className="availability-calendar-grid" style={{ "--availability-height": hourCount * 32 + "px" }}>
        <div className="calendar-corner">Time</div>
        {DAYS.map((day, index) => <button key={day} type="button" className="calendar-day-heading"
          aria-label={`Add ${day} ${kind === "study" ? "study" : "unavailable"} window`}
          onClick={() => onAddDay(index, kind)}>{day.slice(0, 3)} <Plus size={12} aria-hidden="true" /></button>)}
        <div className="calendar-time-axis" aria-hidden="true" style={{ "--calendar-height": "var(--availability-height)" }}>
          {Array.from({ length: hourCount }, (_, i) => start + i * 60).map(time =>
            <span key={time} style={{ top: percent(time - start) }}>{clock(time)}</span>)}
        </div>
        {DAYS.map((day, index) => <div key={day} className="availability-lane" aria-label={day} role="group"
          data-day={index} data-kind={kind} onPointerDown={(event) => begin(event, index)}
          onPointerMove={(event) => {
            if (gesture.current?.pointer === event.pointerId) setSelection(rangeAt(event));
          }}
          onPointerUp={(event) => {
            if (gesture.current?.pointer !== event.pointerId) return;
            onAdd(rangeAt(event));
            cancel();
          }}
          onLostPointerCapture={cancel} onPointerCancel={cancel}>
          {usable.filter(row => row.day === index).map(row =>
            <span key={row.slot.id + "-" + row.start} className="availability-usable" style={position(row)} aria-hidden="true" />)}
          {segments.filter(row => row.day === index).map(row => {
            const type = row.slot.kind === "study" ? "Study" : "Unavailable";
            const label = `Edit ${type.toLowerCase()} window, ${day} ${timeLabel(row)}`;
            return <button key={row.slot.id} type="button" className={`availability-window ${row.slot.kind}`}
              aria-label={label} title={label} style={position(row)}
              onClick={() => onEdit(row.slot.id)}>{timeLabel(row)}</button>;
          })}
          {selection?.day === index && <span className="availability-selection" style={position(selection)}
            aria-hidden="true">{timeLabel(selection)}</span>}
        </div>)}
      </div>
    </div>
    <div className="calendar-legend">
      <span><i className="availability-key-study" /> Available for study</span>
      <span><i className="availability-key-blocked" /> Unavailable</span>
    </div>
  </section>;
}
