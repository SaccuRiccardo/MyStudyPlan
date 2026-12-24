import { useMemo, useState } from "react";
import {
  calendarDates, calendarError, EFFECTS, EVENT_TYPES, eventsOn, HOLIDAY_SOURCES,
  ITALIAN_HOLIDAYS, POLICIES, validDateKey,
} from "../lib/academicCalendar.js";
import { createDatedSchedule } from "../lib/datedSchedule.js";
import { calendarConflicts, previewCalendarWeek } from "../lib/calendarReview.js";
import { uid } from "../lib/planner.js";
import { dateKey, formatHours, formatSlotTime, mondayFor, parseDate, shiftDate } from "../lib/time.js";

const hours = (value) => `${formatHours(value)}h`;
const toClock = (minutes) =>
  [Math.floor(minutes % 1440 / 60), minutes % 60].map((number) => String(number).padStart(2, "0")).join(":");
const toMinutes = (time) => time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null;
const makeRest = (date) => ({ id: uid(), title: "Rest day", type: "rest", start: date, end: date, effect: "rest", annual: false });
const holidayValue = (draft, id) => draft.holidays[id] || { enabled: true, effect: "note" };

function Options({ values }) {
  return Object.entries(values).map(([id, label]) => <option key={id} value={id}>{label}</option>);
}

function ImpactFields({ item, onChange }) {
  const windows = item.windows || [{ start: 540, end: 720 }];
  const changeWindow = (index, update) =>
    onChange({ windows: windows.map((window, i) => i === index ? update(window) : window) });
  return <>
    <label>Availability
      <select aria-label="Availability" value={item.effect} onChange={(e) => onChange({
        effect: e.target.value, minutes: item.minutes ?? 120, windows,
      })}><Options values={EFFECTS} /></select>
    </label>
    {item.effect === "reduced" && <label>Maximum study hours per date
      <input type="number" min="0.5" max="24" step="0.5" value={item.minutes / 60}
        onChange={(e) => onChange({ minutes: Number(e.target.value) * 60 })} />
    </label>}
    {item.effect === "custom" && <fieldset className="academic-windows">
      <legend>Study windows</legend>
      {windows.map((window, index) => <div key={index} className="academic-fields">
        <label>Start time
          <input type="time" value={window.start == null ? "" : toClock(window.start)}
            onChange={(e) => changeWindow(index, (row) => ({ ...row, start: toMinutes(e.target.value) }))} />
        </label>
        <label>End time
          <input type="time" value={window.end == null ? "" : toClock(window.end)}
            onChange={(e) => {
              const end = toMinutes(e.target.value);
              changeWindow(index, (row) => ({ ...row, end: end == null ? null : end + (row.end >= 1440 ? 1440 : 0) }));
            }} />
        </label>
        <label className="academic-check">
          <input type="checkbox" checked={window.end >= 1440}
            onChange={(e) => changeWindow(index, (row) => ({ ...row, end: row.end % 1440 + (e.target.checked ? 1440 : 0) }))} />
          Ends next day
        </label>
        <button type="button" className="subtle-button" onClick={() => onChange({ windows: windows.filter((_, i) => i !== index) })}>Remove window</button>
      </div>)}
      <button type="button" className="secondary-button" onClick={() => onChange({ windows: [...windows, { start: 840, end: 960 }] })}>Add window</button>
    </fieldset>}
  </>;
}

export function WorkloadSummary({ workload }) {
  return <dl className="academic-metrics">
    {[
      ["Normal goal", workload.normalGoal], ["Available capacity", workload.available],
      ["Adjusted goal", workload.adjustedGoal], ["Scheduled", workload.plannedHours],
      ["Locked commitments scheduled", workload.mandatory], ["Optional capacity", workload.optional],
      ...(workload.lectureHours || workload.markedTasks || workload.independentHours !== workload.plannedHours
        ? [["Lectures and recordings", workload.lectureHours], ["Total academic time", workload.totalHours],
          ["Academic time marked complete", workload.academicCompleted]]
        : [["Marked complete", workload.completedHours]]),
    ].map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{hours(amount)}</dd></div>)}
  </dl>;
}

export function RequirementList({ shortfalls }) {
  if (!shortfalls.length) return null;
  return <div className="academic-requirements">
    <h3>Mandatory deadline shortfalls</h3>
    <ul>{shortfalls.map((item) => <li key={item.key}>
      <strong>{item.name} · due {item.date}</strong> · {hours(item.minutes / 60)} short on the timetable
    </li>)}</ul>
    <p className="academic-warning">Review earlier study windows, revise the subject timetable, or update remaining work if a different deadline or scope is agreed.</p>
  </div>;
}

function SessionChanges({ phase, calendar, draft, monday }) {
  const before = createDatedSchedule(phase, calendar);
  const after = createDatedSchedule(phase, draft);
  const changes = calendarDates(monday, dateKey(shiftDate(parseDate(monday), 6))).flatMap((date) => {
    const base = parseDate(date);
    const next = new Map(after.slotsOn(base).map((slot) => [slot.id, slot]));
    return before.slotsOn(base).flatMap((slot) => {
      const proposed = next.get(slot.id);
      if (proposed && proposed.start === slot.start && proposed.end === slot.end &&
          proposed.calendarConflict === slot.calendarConflict) return [];
      const name = slot.title || phase.subjects.find(({ id }) => id === slot.subjectId)?.name || slot.subjectId;
      return [{ date, id: slot.id, name, original: slot, proposed }];
    }).concat(after.slotsOn(base)
      .filter((slot) => !before.slotsOn(base).some(({ id }) => id === slot.id))
      .map((slot) => ({ date, id: slot.id, name: slot.title || phase.subjects.find(({ id }) => id === slot.subjectId)?.name,
        proposed: slot })));
  });
  const describe = ({ start, end }) => `${formatSlotTime(start)}–${formatSlotTime(end)}`;
  return <details>
    <summary>Timetable changes this week ({changes.length})</summary>
    {changes.length ? <ul>{changes.map(({ date, id, name, original, proposed }) =>
      <li key={date + id}>{date} · {name} · {original ? describe(original) : "Previously free"} → {
        proposed?.calendarConflict ? "Locked calendar conflict" : proposed ? describe(proposed) : "Session excused"
      }</li>)}</ul> : <p>The sessions for this week stay in place.</p>}
  </details>;
}

export default function AcademicCalendar({ calendar, phases, activeId, selectedDate, restDate, blocks, journal, onApply, onEditPhase }) {
  const [draft, setDraft] = useState(() => restDate
    ? { ...calendar, events: [...calendar.events, makeRest(restDate)] } : calendar);
  const [review, setReview] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [previewDate, setPreviewDate] = useState(restDate || selectedDate);
  const [phaseId, setPhaseId] = useState(activeId);
  const [activeEvent, setActiveEvent] = useState(restDate ? draft.events.at(-1).id : null);
  const [activeHoliday, setActiveHoliday] = useState(null);
  const phase = phases.find((item) => item.id === phaseId);
  const error = calendarError(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(calendar);
  const monday = dateKey(mondayFor(parseDate(previewDate)));
  const upcoming = useMemo(() => {
    const today = new Date();
    return calendarDates(dateKey(today), dateKey(shiftDate(today, 366)))
      .flatMap((date) => eventsOn(calendar, date).map((event) => ({ date, event }))).slice(0, 12);
  }, [calendar]);
  const current = useMemo(() => phase && previewCalendarWeek(phase, calendar, monday, blocks, journal),
    [phase, calendar, monday, blocks, journal]);
  const proposed = useMemo(() => phase && !error && previewCalendarWeek(phase, draft, monday, blocks, journal),
    [phase, error, draft, monday, blocks, journal]);
  const conflicts = useMemo(() => review && !error ? calendarConflicts(phases, draft, calendar, monday) : [],
    [review, error, monday, calendar, draft, phases]);
  const updateEvent = (id, patch) =>
    setDraft({ ...draft, events: draft.events.map((event) => event.id === id ? { ...event, ...patch } : event) });
  const updateHoliday = (id, patch) =>
    setDraft({ ...draft, holidays: { ...draft.holidays, [id]: { ...holidayValue(draft, id), ...patch } } });
  return <section className="panel section-panel academic-calendar">
    <h2>Academic Calendar</h2>
    <div className="academic-section">
      <h3>Upcoming events</h3>
      {upcoming.length ? <ul className="academic-upcoming">{upcoming.map(({ date, event }) =>
        <li key={`${date}-${event.id}`}><button className="subtle-button" onClick={() => setPreviewDate(date)}>
          <time dateTime={date}>{date}</time> · {event.title} · {EFFECTS[event.effect]}
        </button></li>)}</ul> : <p>No events in the next year.</p>}
    </div>
    {!review && <>
      <div className="academic-section">
        <div className="section-top">
          <h3>Calendar exceptions</h3>
          <button className="secondary-button" onClick={() => {
            const event = makeRest(previewDate);
            setDraft({ ...draft, events: [...draft.events, event] });
            setActiveEvent(event.id);
          }}>Add event</button>
        </div>
        {draft.events.map((item) => <details key={item.id} open={activeEvent === item.id}
          onToggle={(e) => { const open = e.currentTarget.open;
            setActiveEvent((current) => open ? item.id : current === item.id ? null : current); }}>
          <summary>{item.title || "New event"} · {item.start}{item.end !== item.start ? ` – ${item.end}` : ""} · {EFFECTS[item.effect]}</summary>
          <div className="academic-fields">
            <label>Event name<input value={item.title} onChange={(e) => updateEvent(item.id, { title: e.target.value })} /></label>
            <label>Event type<select value={item.type} onChange={(e) => updateEvent(item.id, { type: e.target.value })}><Options values={EVENT_TYPES} /></select></label>
            <label>Start date<input type="date" value={item.start} onChange={(e) => {
              const start = e.target.value;
              updateEvent(item.id, { start, end: item.end === item.start || item.end < start ? start : item.end });
              if (validDateKey(start)) setPreviewDate(start);
            }} /></label>
            <label>End date<input type="date" min={item.start} value={item.end} onChange={(e) => updateEvent(item.id, { end: e.target.value })} /></label>
            <label className="academic-check"><input type="checkbox" checked={item.annual}
              onChange={(e) => updateEvent(item.id, { annual: e.target.checked })} />Repeat annually</label>
            <ImpactFields item={item} onChange={(patch) => updateEvent(item.id, patch)} />
          </div>
          <button className="subtle-button" onClick={() => setDraft({ ...draft, events: draft.events.filter((event) => event.id !== item.id) })}>Remove event</button>
        </details>)}
        <p className="card-desc">Rest and unavailability take precedence. Overlapping custom windows intersect, and the lowest capacity limit applies. A custom window can move a displaced same-day session within that date.</p>
      </div>
      <div className="academic-section">
        <h3>Italian public holidays</h3>
        <p className="card-desc">National, regional, university and personal holidays automatically skip classes and travel for those dates. Calendar only keeps normal study hours. Full rest clears study time too.</p>
        <label className="academic-check"><input type="checkbox" checked={draft.italianEnabled}
          onChange={(e) => setDraft({ ...draft, italianEnabled: e.target.checked })} />Show Italian national holidays</label>
        {draft.italianEnabled && ITALIAN_HOLIDAYS.map(([id, title]) => {
          const item = holidayValue(draft, id);
          return <details key={id} open={activeHoliday === id}
            onToggle={(e) => { const open = e.currentTarget.open;
              setActiveHoliday((current) => open ? id : current === id ? null : current); }}>
            <summary>{item.title || title} · {item.enabled ? EFFECTS[item.effect] : "Hidden"}</summary>
            <div className="academic-fields">
              <label className="academic-check"><input type="checkbox" checked={item.enabled}
                onChange={(e) => updateHoliday(id, { enabled: e.target.checked })} />Show this holiday</label>
              <label>Holiday display name<input value={item.title ?? title}
                onChange={(e) => updateHoliday(id, { title: e.target.value || undefined })} /></label>
              <ImpactFields item={item} onChange={(patch) => updateHoliday(id, patch)} />
            </div>
          </details>;
        })}
        <p className="card-desc">Holidays start as calendar entries. Add regional and local observances as events.</p>
        <ul>{HOLIDAY_SOURCES.map(([label, href]) => <li key={href}><a href={href} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
      </div>
      <div className="academic-section">
        <h3>Workload rules</h3>
        <label>Weekly adjustment policy<select value={draft.policy} onChange={(e) => setDraft({ ...draft, policy: e.target.value })}>
          <Options values={POLICIES} />
        </select></label>
        <p className="card-desc">The proportional policy multiplies the normal goal by the share of recurring capacity still available. Both policies cap adjusted goals at available capacity and keep other dates’ sessions in place.</p>
      </div>
    </>}
    <div className="academic-section" aria-label="Weekly workload preview">
      <h3>{review ? "Review calendar changes" : "Weekly workload preview"}</h3>
      <div className="academic-fields">
        <label>Preview date<input type="date" value={previewDate} onChange={(e) => {
          if (validDateKey(e.target.value)) setPreviewDate(e.target.value);
        }} /></label>
        {phases.length > 0 && <label>Phase<select value={phaseId || ""} onChange={(e) => setPhaseId(e.target.value)}>
          <Options values={Object.fromEntries(phases.map(({ id, name }) => [id, name]))} />
        </select></label>}
      </div>
      {phase && <div className="academic-compare">
        <div><h4>Current week of {monday}</h4>
          <WorkloadSummary workload={current} />
        </div>
        {changed && <div><h4>Proposed week of {monday}</h4>
          {!error && <WorkloadSummary workload={proposed} />}
        </div>}
      </div>}
      {review && proposed && <SessionChanges phase={phase} calendar={calendar} draft={draft} monday={monday} />}
      {proposed && <RequirementList shortfalls={proposed.shortfalls} />}
      {!review && phase && !changed && <button className="subtle-button" onClick={() => onEditPhase(phase)}>Edit phase timetable</button>}
      {error && <p role="alert" className="academic-warning">{error}</p>}
      {review && <div>
        <h4>Changes to apply</h4>
        <ul>
          {draft.events.filter((event) => JSON.stringify(event) !== JSON.stringify(calendar.events.find(({ id }) => id === event.id)))
            .map((event) => <li key={event.id}>{event.title} · {event.start} to {event.end} · {EFFECTS[event.effect]}{event.annual && " · Every year"}</li>)}
          {calendar.events.filter((event) => !draft.events.some(({ id }) => id === event.id))
            .map((event) => <li key={event.id}>Remove {event.title} · {event.start}</li>)}
          {draft.italianEnabled !== calendar.italianEnabled && <li>{draft.italianEnabled ? "Show" : "Hide"} Italian national holidays</li>}
          {ITALIAN_HOLIDAYS.filter(([id]) => JSON.stringify(holidayValue(draft, id)) !== JSON.stringify(holidayValue(calendar, id)))
            .map(([id, title]) => {
              const item = holidayValue(draft, id);
              return <li key={id}>{title} · {item.title || title} · {item.enabled ? EFFECTS[item.effect] : "Hidden"}</li>;
            })}
          {draft.policy !== calendar.policy && <li>Weekly policy · {POLICIES[draft.policy]}</li>}
        </ul>
      </div>}
      {review && conflicts.length > 0 && <div className="academic-warning" role="status">
        <strong>{conflicts.length} locked commitment conflicts in the reviewed dates</strong>
        <ul>{conflicts.slice(0, 12).map(({ day, phase: item, slot }) =>
          <li key={`${day}-${item.id}-${slot.id}`}>{day} · {item.name} · {slot.title || item.subjects.find(({ id }) => id === slot.subjectId)?.name}</li>)}</ul>
        <p>Return to editing to change the exceptions, or keep these locked sessions flagged for resolution in the timetable.</p>
        <label className="academic-check"><input type="checkbox" checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)} />Keep locked commitments and show conflicts</label>
      </div>}
      <div className="academic-actions">
        {changed && !review && <button className="primary-button" disabled={Boolean(error)} onClick={() => { setReview(true); setAcknowledged(false); }}>Review changes</button>}
        {review && <>
          <button className="secondary-button" onClick={() => setReview(false)}>Back to editing</button>
          <button className="primary-button" disabled={Boolean(error) || (conflicts.length > 0 && !acknowledged)}
            onClick={() => { onApply(draft); setReview(false); }}>Apply calendar changes</button>
        </>}
        {changed && <button className="subtle-button" onClick={() => { setDraft(calendar); setReview(false); }}>Discard draft</button>}
      </div>
    </div>
  </section>;
}
