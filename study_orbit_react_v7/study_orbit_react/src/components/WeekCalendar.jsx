import { ActivityLabel } from "./LectureOverview.jsx";
import { isClass } from "../lib/lectures.js";
import { useNarrow } from "../hooks/useNarrow.js";
import CalendarNow from "./CalendarNow.jsx";
import { memo, useState } from "react";
import { ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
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
  visibleRange, milestones,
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

/** Browse dated occurrences of the recurring plan and open each session's study diary. */
function WeekCalendar({ phase, today, progress, selectedDate, onSelectDate, onOpenSession, schedule, workload, onRest }) {
  const narrow = useNarrow();
  const [preference, setPreference] = useState({});
  const agenda = preference[narrow] ?? narrow;
  const selected = parseDate(selectedDate || dateKey(new Date()));
  const monday = mondayFor(selected);
  const days = Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
  const segments = datedCalendarSegments(schedule, selected);
  const unavailable = calendarSegments((phase.availability?.windows ?? [])
    .filter(window => window.kind === "unavailable"));
  const entries = [...segments, ...unavailable.map(segment => ({ ...segment, blocked: true }))]
    .sort((a, b) => a.start - b.start);
  const events = milestones(phase);
  const { start, end } = visibleRange([...segments, ...unavailable]);
  const percent = minutes => minutes * 100 / (end - start) + "%";
  const hours = Array.from({ length: (end - start) / 60 + 1 }, (_, i) => start + i * 60);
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
        Select a session to open its diary. Select a day to update the daily schedule below.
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
                    const done = progress[blockKey(phase.id, parseDate(date), slot.id)]?.done;
                    const locked = slot.fixed || slot.protected;
                    const name = slot.title || subjectName(phase, slot.subjectId);
                    const status = [done && "Completed", locked && "Locked", slot.calendarConflict && "Calendar conflict", segment.continued && "Continued"].filter(Boolean).join(" · ");
                    return (
                      <button type="button" key={`${date}-${slot.id}`}
                        className={`calendar-session ${isClass(slot.activity) ? "class-session" : ""} ${done ? "done" : ""} ${slot.calendarConflict ? "calendar-session-conflict" : ""} ${length < 65 ? "short" : ""}`}
                        title={`${time} ${name} ${status} · Open study diary`}
                        onClick={() => onOpenSession?.(slot.subjectId, { phaseId: phase.id, date, slotId: slot.id, start: slot.start, end: slot.end })}
                        style={{
                          ...bounds,
                          "--subject-color": subjectOf(phase, slot.subjectId)?.color || "#607486",
                        }}>
                        <strong>{done && "✓ "}{locked && <LockKeyhole size={12} aria-hidden="true" />}{name}</strong>
                        <span>{time}</span>
                        <ActivityLabel slot={slot} />
                        {status && <small>{status}</small>}
                        <span className="sr-only">Open study diary</span>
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
