import { ActivityLabel } from "./LectureOverview.jsx";
import { isClass } from "../lib/lectures.js";
import { useNarrow } from "../hooks/useNarrow.js";
import CalendarNow from "./CalendarNow.jsx";
import { memo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
import { useDialog } from "../hooks/useDialog.js";
import { useClock } from "../hooks/useClock.js";
import {
  DAYS, blockKey,
  dateKey,
  displayDate,
  formatHours,
  mondayFor,
  parseDate,
  shiftDate,
} from "../lib/time.js";
import { subjectOf, subjectName } from "../lib/planner.js";
import {
  calendarSegments, datedCalendarSegments,
  visibleRange, milestones, groupStudySegments,
} from "../lib/weekCalendar.js";

const clock = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Keep the clock overlay in the current week without refreshing the timetable each second. */
function CurrentWeekMarker({ weekStart, start, end }) {
  const now = useClock();
  return dateKey(mondayFor(now)) === weekStart
    ? <CalendarNow now={now} start={start} end={end} />
    : null;
}

function SessionPicker({ group, name, onClose, onOpen, isDone }) {
  const dialog = useRef(null);
  useDialog(dialog, onClose);
  return <div className="dialog-backdrop">
    <section ref={dialog} className="dialog calendar-session-picker" role="dialog" aria-modal="true"
      aria-label={name + " study sessions"} style={{ "--subject-color": group.color }}>
      <h3>{name} · {clock(group.start)}–{clock(group.end)}</h3>
      <p className="card-desc">Choose a session to open its study diary.</p>
      <div>
        {group.members.map(member => <button key={member.date + "-" + member.slot.id} type="button"
          className="secondary-button" onClick={() => { onClose(); onOpen(member); }}>
          {clock(member.start)}–{clock(member.end)}
          {member.slot.title && " · " + member.slot.title}
          {isDone(member) && " · Completed"}
          {(member.slot.fixed || member.slot.protected) && " · Locked"}
          <ActivityLabel slot={member.slot} />
        </button>)}
        <button type="button" className="subtle-button" onClick={onClose}>Close sessions</button>
      </div>
    </section>
  </div>;
}

/** Browse dated occurrences of the recurring plan and open each session's study diary. */
function WeekCalendar({ phase, today, progress, selectedDate, onSelectDate, onOpenSession, schedule, workload, onRest }) {
  const narrow = useNarrow();
  const [openedGroup, setOpenedGroup] = useState(null);
  const [preference, setPreference] = useState({});
  const agenda = preference[narrow] ?? narrow;
  const selected = parseDate(selectedDate || dateKey(new Date()));
  const monday = mondayFor(selected);
  const days = Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
  const segments = datedCalendarSegments(schedule, selected);
  const unavailable = calendarSegments((phase.availability?.windows ?? [])
    .filter(window => window.kind === "unavailable"));
  const entries = [...groupStudySegments(segments), ...unavailable.map(segment => ({ ...segment, blocked: true }))]
    .sort((a, b) => a.start - b.start);
  const events = milestones(phase);
  const { start, end } = visibleRange([...segments, ...unavailable]);
  const percent = minutes => minutes * 100 / (end - start) + "%";
  const hours = Array.from({ length: (end - start) / 60 + 1 }, (_, i) => start + i * 60);
  const isDone = ({ date, slot }) => Boolean(progress[blockKey(phase.id, parseDate(date), slot.id)]?.done);
  const openSession = ({ date, slot }) => onOpenSession?.(slot.subjectId, {
    phaseId: phase.id, date, slotId: slot.id, start: slot.start, end: slot.end,
  });
  const weekLabel = `${monday.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} – ${days[6].toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  return (
    <section
      id="timetable" tabIndex={-1} className="panel section-panel week-calendar"
      aria-labelledby="weekCalendarTitle"
    >
      <div className="section-top">
        <div>
          <span className="panel-overline">TIMETABLE</span>
          <h2 id="weekCalendarTitle">Your week at a glance</h2>
        </div>
        <span className="hours-bubble">
          {formatHours(workload.totalHours)}h
        </span>
      </div>
      <div className="calendar-week-controls">
        <p className="card-desc" aria-live="polite">{weekLabel}</p>
        <div className="date-controls">
          <button type="button" onClick={() => setPreference({ ...preference, [narrow]: !agenda })}>
            {agenda ? "Show grid" : "Show agenda"}
          </button>
          <button
            type="button"
            aria-label="Previous calendar week"
            onClick={() => onSelectDate?.(dateKey(shiftDate(selected, -7)))}
          >
            <ChevronLeft size={17} />
          </button>
          <button type="button" onClick={() => onSelectDate?.(dateKey(new Date()))}>
            Today
          </button>
          <button
            type="button"
            aria-label="Next calendar week"
            onClick={() => onSelectDate?.(dateKey(shiftDate(selected, 7)))}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <p className="card-desc">
        Select a block to open its diary or choose one of its sessions. Select a day to update the daily schedule below.
        {!agenda && " Use the agenda for full details of short sessions."}
      </p>
      <button className="secondary-button" onClick={() => onRest(dateKey(selected))}>Add rest day for {dateKey(selected)}</button>
      {!segments.length && <p className="empty-small">No study sessions on the calendar this week.</p>}
      <div className={agenda ? "week-agenda" : "week-calendar-scroll"}
        tabIndex={agenda ? undefined : 0} role="region" aria-label="Weekly timetable">
        <div className={agenda ? "agenda-days" : "week-calendar-grid"}
          style={{ "--calendar-height": `${(end - start) * 0.8}px` }}>
          {!agenda && <>
            <div className="calendar-corner" aria-hidden="true">Time</div>
            <div className="calendar-time-axis" aria-hidden="true" style={{ gridColumn: 1, gridRow: 2 }}>
              {hours.map(time => <span key={time} style={{ top: percent(time - start) }}>{clock(time)}</span>)}
            </div>
          </>}
          {days.map((day, index) => {
            const key = dateKey(day);
            const due = events.filter(event => event.date === key);
            const dayEntries = entries.filter(segment => segment.day === index);
            return (
              <div className="calendar-day" key={key}>
                <button type="button" className={`calendar-day-heading ${key === selectedDate ? "selected" : ""}`}
                  style={{ gridColumn: index + 2, gridRow: 1 }}
                  aria-current={key === today ? "date" : undefined}
                  aria-pressed={key === selectedDate} onClick={() => onSelectDate?.(key)}>
                  {key === today && "Today · "}{DAYS[index]}
                  <small>{day.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</small>
                  {schedule.day(day).events.map(event => <span className="calendar-due calendar-event-name" key={event.id} title={event.title}>{event.title}</span>)}
                  {due.map((event, i) => <span className="calendar-due" key={i}>Due · {event.label}</span>)}
                </button>
                <div className="calendar-day-column" role="group" aria-label={displayDate(day)}
                  style={{ gridColumn: index + 2, gridRow: 2 }}>
                  {dayEntries.map(segment => {
                    const { slot } = segment;
                    const time = clock(segment.start) + "–" + clock(segment.end);
                    const length = segment.end - segment.start;
                    const bounds = { top: percent(segment.start - start), height: percent(length) };
                    if (segment.blocked) return (
                      <span key={`blocked-${slot.id}`} className="calendar-blocked" style={bounds}>
                        Unavailable {time} {slot.label}
                      </span>
                    );
                    const date = segment.date;
                    const { members } = segment;
                    const grouped = members.length > 1;
                    const completedCount = members.filter(isDone).length;
                    const done = completedCount === members.length;
                    const locked = members.some(({ slot }) => slot.fixed || slot.protected);
                    const name = grouped ? subjectName(phase, slot.subjectId) : slot.title || subjectName(phase, slot.subjectId);
                    const color = subjectOf(phase, slot.subjectId)?.color || "#607486";
                    const status = [done && "Completed", !done && completedCount > 0 && `${completedCount}/${members.length} complete`,
                      locked && "Locked", slot.calendarConflict && "Calendar conflict", segment.continued && "Continued"].filter(Boolean).join(" · ");
                    return (
                      <button type="button" key={`${date}-${slot.id}`}
                        className={`calendar-session ${isClass(slot.activity) ? "class-session" : ""} ${done ? "done" : ""} ${slot.calendarConflict ? "calendar-session-conflict" : ""} ${length < 65 ? "short" : ""}`}
                        title={`${time} ${name} ${status}${grouped ? " · " + members.length + " sessions" : " · Open study diary"}`}
                        aria-haspopup={grouped ? "dialog" : undefined}
                        onClick={() => grouped ? setOpenedGroup({ ...segment, color, name }) : openSession(segment)}
                        style={{
                          ...bounds,
                          "--subject-color": color,
                        }}>
                        <strong>{done && "✓ "}{locked && <LockKeyhole size={12} aria-hidden="true" />}{name}</strong>
                        <span>{time}</span>
                        {grouped ? <small>{members.length} sessions</small> : <ActivityLabel slot={slot} />}
                        {status && <small>{status}</small>}
                        <span className="sr-only">{grouped ? "Choose session" : "Open study diary"}</span>
                      </button>
                    );
                  })}
                  {!dayEntries.some(entry => !entry.blocked) && <span className="calendar-free">No sessions</span>}
                </div>
              </div>
            );
          })}
          {!agenda && <CurrentWeekMarker weekStart={dateKey(monday)} start={start} end={end} />}
        </div>
      </div>
      {openedGroup && <SessionPicker group={openedGroup} name={openedGroup.name} isDone={isDone}
        onOpen={openSession} onClose={() => setOpenedGroup(null)} />}
      <div className="calendar-legend">
        {phase.subjects.filter((subject) => segments.some(({ slot }) => slot.subjectId === subject.id)).map((subject) => (
          <span key={subject.id}>
            <i style={{ background: subject.color }} />{subject.name}
          </span>
        ))}
      </div>
    </section>
  );
}
export default memo(WeekCalendar);
