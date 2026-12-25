import { useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { studyWindows, validWindow } from "../lib/availability.js";
import { DAYS, formatSlotTime, dateKey, parseDate, shiftDate } from "../lib/time.js";
import { calendarSegments, visibleRange } from "../lib/weekCalendar.js";

const STEP = 30;
const MAX_WINDOW = 720;
const clock = (minute) => minute === 1440 ? "24:00" : formatSlotTime(minute);
const timeLabel = ({ start, end }) => clock(start) + "–" + clock(end);

export default function AvailabilityCalendar({ windows = [], onAdd, onEdit, onAddDay, week, classes = false }) {
  const titleId = useId();
  const [kind, setKind] = useState(classes ? "class" : "study");
  const [allHours, setAllHours] = useState(false);
  const [selection, setSelection] = useState(null);
  const gesture = useRef(null);
  const segments = calendarSegments(windows.filter(validWindow)).filter(row => !week?.outside[row.day]);
  const meetings = classes ? week.meetings : week?.busy || [];
  const usable = calendarSegments(classes ? [] : week?.usable ?? studyWindows(windows));
  const { start, end } = allHours ? { start: 0, end: 1440 } : visibleRange([...segments, ...usable, ...meetings, ...(week?.busy || [])]);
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
    if (week?.outside[day]) return;
    if (event.target.closest("button, .class-window") || event.button !== 0 || !event.isPrimary) return;
    gesture.current = { pointer: event.pointerId, day, anchor: cellAt(event) };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelection(rangeAt(event));
  }

  function cancel() {
    gesture.current = null;
    setSelection(null);
  }

  return <section className="availability-calendar" aria-labelledby={titleId}>
    <h4 id={titleId}>{classes ? "Class calendar" : "Weekly availability calendar"}</h4>
    {!classes && <p className="card-desc">Drag to add time, tap for 30 min or use + for exact times. Select a range to edit.</p>}
    {week && <div className="class-week-controls">
      <button type="button" className="secondary-button" aria-label="Previous week"
        onClick={() => week.setWeekDate(dateKey(shiftDate(parseDate(week.dates[0]), -7)))}>‹</button>
      <label>Week of <input type="date" value={week.selectedDate}
        onChange={event => { if (event.target.value) week.setWeekDate(event.target.value); }} /></label>
      <button type="button" className="secondary-button" aria-label="Next week"
        onClick={() => week.setWeekDate(dateKey(shiftDate(parseDate(week.dates[0]), 7)))}>›</button>
    </div>}
    {week?.outside.some(Boolean) && <p className="card-desc">Shaded dates fall outside this phase.</p>}
    {week?.holidays.map(({ day, date, title, effect }, index) =>
      <p className="card-desc" key={date + index}>{DAYS[day]} · {title} · No classes · {effect}</p>)}
    <div className="availability-calendar-actions">
      {!classes && <div role="group" aria-label="Window type">
        <button type="button" className="secondary-button" aria-pressed={kind === "study"}
          onClick={() => setKind("study")}>Study time</button>
        <button type="button" className="secondary-button" aria-pressed={kind === "unavailable"}
          onClick={() => setKind("unavailable")}>Unavailable time</button>
      </div>}
      <button type="button" className="subtle-button" onClick={() => setAllHours(!allHours)}>
        {allHours ? "Show planned hours" : "Show all 24 hours"}
      </button>
    </div>
    <div className="availability-calendar-scroll" tabIndex={0} role="region" aria-label={classes ? "Class grid" : "Recurring availability grid"}>
      <div className="availability-calendar-grid" style={{ "--availability-height": hourCount * 32 + "px" }}>
        <div className="calendar-corner">Time</div>
        {DAYS.map((day, index) => {
          const label = day.slice(0, 3) + (week ? " " + week.dates[index].slice(-2) : "");
          return <button key={day} type="button" className="calendar-day-heading" disabled={week?.outside[index]}
            aria-label={`${label} · Add ${day} ${classes ? "class" : kind + " window"}`}
            onClick={() => onAddDay(index, kind)}>{label} <Plus size={12} aria-hidden="true" /></button>;
        })}
        <div className="calendar-time-axis" aria-hidden="true" style={{ "--calendar-height": "var(--availability-height)" }}>
          {Array.from({ length: hourCount }, (_, i) => start + i * 60).map(time =>
            <span key={time} style={{ top: percent(time - start) }}>{clock(time)}</span>)}
        </div>
        {DAYS.map((day, index) => <div key={day} className="availability-lane" aria-label={day} role="group"
          aria-disabled={week?.outside[index]} data-day={index} data-kind={kind} onPointerDown={(event) => begin(event, index)}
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
          {meetings.filter(row => row.day === index).map(row => {
            const label = `${row.title} · ${timeLabel(row)}${row.mode === "live" ? "" : " · " + row.mode}`;
            const Element = classes ? "button" : "span";
            return <Element key={row.occurrenceId} className={`availability-window class-window ${row.mode}`}
              title={label} style={position(row)}
              {...(classes ? { type: "button", "aria-label": "Edit " + label, onClick: () => onEdit(row.id) } : {})}>
              <strong>{row.title}</strong> {timeLabel(row)} {row.mode !== "live" && row.mode}
            </Element>;
          })}
          {selection?.day === index && <span className="availability-selection" style={position(selection)}
            aria-hidden="true">{timeLabel(selection)}</span>}
        </div>)}
      </div>
    </div>
    <div className="calendar-legend">
      {week && <span><i className="class-key" /> {classes ? "Class" : "Live class & travel"}</span>}
      {!classes && <><span><i className="availability-key-study" /> Available for study</span>
      <span><i className="availability-key-blocked" /> Unavailable</span></>}
    </div>
  </section>;
}
