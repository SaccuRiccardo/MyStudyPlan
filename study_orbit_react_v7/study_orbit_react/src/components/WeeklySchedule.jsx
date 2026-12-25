import { practicePrompt } from "../lib/learningPolicy.js";
import { isGeneratedSession } from "../lib/studyBlocks.js";
import { ActivityLabel } from "./LectureOverview.jsx";
import { isClass } from "../lib/lectures.js";
import { datedCalendarSegments, groupStudySegments } from "../lib/weekCalendar.js";
import { datedMinutes } from "../lib/datedSchedule.js";
import { EFFECTS } from "../lib/academicCalendar.js";
import { memo, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CalendarCheck2,
  Check,
  PencilLine,
  Pin,
} from "lucide-react";
import {
  DAYS,
  blockKey,
  formatSlotTime,
  mondayFor,
  mondayIndex,
  shiftDate,
  dateKey,
  parseDate,
  formatHours,
} from "../lib/time.js";
import { subjectOf, subjectName } from "../lib/planner.js";

/** @brief Edit goals and completion for one dated occurrence of a study block. */
function Session({ compact, phase, date, slot, segment, status, progress, onProgress, onEdit, onOpenSession }) {
  const subject = subjectOf(phase, slot.subjectId);
  const key = blockKey(phase.id, date, slot.id);
  const info = progress[key] || {};
  const goalAtFocus = useRef(info.goal || "");
  const active =
    status.mode === "study" &&
    status.event?.slot.id === slot.id &&
    dateKey(status.event.base) === dateKey(date);
  return (
    <div
      className={`session ${isClass(slot.activity) ? "class-session" : ""} ${active ? "active" : ""} ${info.done ? "completed" : ""}`}
    >
      <div className="session-time">
        <strong>{formatSlotTime(segment.start)}</strong>
        <small>{segment.end === 1440 ? "24:00" : formatSlotTime(segment.end)}</small>
      </div>
      <div
        className="subject-color"
        style={{ background: subject?.color || "#718096" }}
      />
      <div className="session-body">
        <div className="session-top">
          <button className="session-subject" onClick={() => onOpenSession(slot.subjectId, {
            phaseId: phase.id, date: dateKey(date), slotId: slot.id, start: slot.start, end: slot.end,
          })} aria-label={`${slot.title || subjectName(phase, slot.subjectId)} · Open study log`}>
            {slot.title || subjectName(phase, slot.subjectId)}
          </button>
          {(slot.fixed || slot.protected) && (
            <span className="fixed-label">
              <Pin size={10} /> LOCKED
            </span>
          )}
        </div>
        <ActivityLabel slot={slot} />
        {phase.academicType === "lecture" && (slot.academic || isGeneratedSession(slot)) &&
          <details className="session-reason"><summary>{slot.taskId || !slot.academic ? "Why this block?" : "During class"}</summary>
            {slot.reason || (slot.academic ? practicePrompt(slot.activity) :
              "Weekly Fill · " + subject.name + " · " + formatHours(phase.targetHours[subject.id] || 0) +
              "h weekly goal · " + (slot.end - slot.start) + " min in this window. " + practicePrompt(slot.activity || "study"))}
          </details>}
        {slot.calendarConflict && <strong className="academic-warning">Locked session conflicts with calendar availability</strong>}
        {compact ? (info.goal && <span className="compact-goal">{info.goal}</span>) : <>
        <input
          className="session-goal"
          placeholder="Goal for this study block..."
          aria-label={`Goal for ${subject?.name || "subject"}`}
          value={info.goal || ""}
          maxLength={180}
          onFocus={() => { goalAtFocus.current = info.goal || ""; }}
          onChange={(e) => onProgress(key, { goal: e.target.value }, false)}
          onBlur={(e) => { if (e.target.value !== goalAtFocus.current) onProgress(key, { goal: e.target.value }); }}
        />
        <button className="session-next" onClick={() => onOpenSession(slot.subjectId, {
          phaseId: phase.id, date: dateKey(date), slotId: slot.id, start: slot.start, end: slot.end,
        })}>
          <PencilLine size={12} /> Study log & next steps
        </button>
        {info.work && <p className="session-work-preview">{info.work}</p>}
        </>}
      </div>
      <button
        className={`check-button ${info.done ? "is-done" : ""}`}
        title={info.done ? "Mark incomplete" : "Mark completed"}
        aria-label={`Mark ${subject?.name || "block"} ${info.done ? "incomplete" : "complete"}`}
        aria-pressed={!!info.done}
        onClick={() => onProgress(key, { done: !info.done })}
      >
        <Check size={18} />
      </button>
    </div>
  );
}

/** @brief Show chronological blocks and date-specific completion for a selected study day. */
function WeeklySchedule({
  phase,
  compact,
  selectedDate,
  onSelectDate,
  now,
  status,
  schedule,
  progress,
  onProgress,
  onEdit,
  onOpenSession,
  optionalNote,
  onOptionalNote,
}) {
  const selected = parseDate(selectedDate);
  const monday = mondayFor(selected);
  const days = Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
  const day = schedule.day(selected);
  const slots = datedCalendarSegments(schedule, selected)
    .filter((segment) => segment.day === mondayIndex(selected))
    .sort((a, b) => a.start - b.start);
  const planned = slots.filter(({ slot }) => !slot.calendarConflict);
  const completed = slots.filter(({ date, slot }) =>
    progress[blockKey(phase.id, parseDate(date), slot.id)]?.done);
  function renderSession(segment) {
    return <Session compact={compact} key={segment.date + "-" + segment.slot.id}
      phase={phase} slot={segment.slot} segment={segment} date={parseDate(segment.date)}
      status={status} progress={progress} onProgress={onProgress} onEdit={onEdit} onOpenSession={onOpenSession} />;
  }
  return (
    <section className={`weekly-schedule ${compact ? "today-schedule" : "panel section-panel"}`} aria-label={compact ? "Today’s sessions" : "Selected day"}>
      {!compact && <>
      <div className="section-top">
        <div>
          <h2>Day details</h2>
        </div>
        <div className="date-controls">
          <button
            title="Previous week"
            onClick={() => onSelectDate(dateKey(shiftDate(selected, -7)))}
          >
            <ChevronLeft size={17} />
          </button>
          <button onClick={() => onSelectDate(dateKey(now))}>Today</button>
          <button
            title="Next week"
            onClick={() => onSelectDate(dateKey(shiftDate(selected, 7)))}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="day-tabs">
        {days.map((d) => (
          <button
            key={dateKey(d)}
            className={`${dateKey(selected) === dateKey(d) ? "selected" : ""} ${dateKey(now) === dateKey(d) ? "today" : ""}`}
            onClick={() => onSelectDate(dateKey(d))}
          >
            <span>{DAYS[mondayIndex(d)].slice(0, 3)}</span>
            <strong>{d.getDate()}</strong>
          </button>
        ))}
      </div>
      <div className="sessions-head">
        <span>
          {DAYS[mondayIndex(selected)]} ·{" "}
          {formatHours(planned.reduce((sum, segment) => sum + datedMinutes(selected, segment) / 60, 0))}h planned
        </span>
        <span>
          {completed.length}/{slots.length} blocks ·{" "}
          {formatHours(
            completed.reduce((sum, segment) => sum + datedMinutes(selected, segment) / 60, 0),
          )}
          h marked complete
        </span>
      </div>
      </>}
      {day.events.length > 0 && <ul className="academic-day-events">{day.events.map((event) =>
        <li key={event.id}>{event.title} · {EFFECTS[event.effect]}</li>)}</ul>}
      <div className="session-stack">
        {slots.length ? (
          groupStudySegments(slots).map(group => {
            if (group.members.length === 1) return renderSession(group.members[0]);
            const subject = subjectOf(phase, group.slot.subjectId);
            const done = group.members.filter(member => completed.includes(member)).length;
            const active = group.members.some(({ slot, date }) => status.mode === "study" &&
              status.event?.slot.id === slot.id && dateKey(status.event.base) === date);
            return <details key={group.date + "-" + group.slot.id} className="session-group" open={active || undefined}
              style={{ "--subject-color": subject?.color || "#718096" }}>
              <summary><strong>{subjectName(phase, group.slot.subjectId)}</strong>
                <span>{formatSlotTime(group.start)}–{group.end === 1440 ? "24:00" : formatSlotTime(group.end)}</span>
                <span>{done}/{group.members.length} complete</span>
              </summary>
              <div>{group.members.map(renderSession)}</div>
            </details>;
          })
        ) : (
          <div className="empty-state">
            <CalendarCheck2 size={25} />
            <strong>No sessions planned</strong>
            <p>{day.closed ? "This time is reserved on your calendar." : day.optional ? "Study is optional today." : "This date has no scheduled study."}</p>
          </div>
        )}
      </div>
      <details className="day-note" key={selectedDate} open={!!optionalNote}>
        <summary>Evening note</summary>
        <textarea aria-label="Evening note"
          value={optionalNote || ""}
          placeholder="An optional evening idea or reminder…"
          onChange={(e) => onOptionalNote(e.target.value)}
          rows={2}
        />
      </details>
    </section>
  );
}

export default memo(WeeklySchedule);
