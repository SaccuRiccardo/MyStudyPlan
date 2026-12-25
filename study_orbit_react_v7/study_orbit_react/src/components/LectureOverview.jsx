import { TodayLearning } from "./LearningReview.jsx";
import { useMemo } from "react";
import { ACTIVITIES, isClass, lectureOccurrences, learningTasks } from "../lib/lectures.js";
import { taskStatus } from "../lib/learningPlan.js";
import { blockKey, formatHours, formatSlotTime, parseDate } from "../lib/time.js";
import { subjectName } from "../lib/planner.js";

export function AcademicTotals({ workload }) {
  return <dl className="academic-metrics">
    {[
      ["Lectures and recordings", workload.lectureHours],
      ["Independent study including tasks", workload.independentHours],
      ["Total academic time", workload.totalHours],
      ["Of which mandatory", workload.mandatoryHours],
      ["Marked complete", workload.academicCompleted],
    ].map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{formatHours(amount)}h</dd></div>)}
  </dl>;
}

export default function LectureOverview({ phase, today, schedule, blocks, workload, onSelectDate, onEdit, calendar, journal, now, onReview }) {
  const meetings = useMemo(() => lectureOccurrences(phase, calendar), [phase, calendar]);
  const tasks = useMemo(() => learningTasks(phase, meetings), [phase, meetings]);
  const next = meetings.filter(row => row.mode === "live" && row.date >= today);
  return <section className="panel section-panel lecture-overview">
    <div className="section-top">
      <h2>Lecture Period</h2>
      <button className="secondary-button" onClick={onEdit}>Manage classes and tasks</button>
    </div>
    <TodayLearning schedule={schedule} phase={phase} calendar={calendar} journal={journal} blocks={blocks} now={now} onReview={onReview} />
    <details>
      <summary>Week of {workload.academicDays[0].date} · Workload</summary>
      <AcademicTotals workload={workload} />
    </details>
    <details>
      <summary>Daily effort and protected time</summary>
      <p>Minutes of academic activity multiplied by each activity’s effort rating. Travel is excluded.</p>
      {workload.academicDays.map(({ date, effortMinutes }) => {
        const day = schedule.day(parseDate(date));
        return <p key={date}>{date} · {effortMinutes} effort-minutes
          {day.closed ? " · Protected time" : day.optional ? " · Optional study" : ""}
          {day.events.map(event => " · " + event.title)}</p>;
      })}
    </details>
    <details>
      <summary>Upcoming classes ({next.length})</summary>
      {next.slice(0, 8).map(unit => {
        const slot = schedule.slotsOn(parseDate(unit.date)).find(item => item.occurrenceId === unit.occurrenceId && !item.taskId);
        return <p key={unit.occurrenceId}>
          <button className="subtle-button" onClick={() => onSelectDate(unit.date)}>{unit.date} · {formatSlotTime(unit.start)}</button>
          {" "}{unit.title} · {subjectName(phase, unit.subjectId)} · {unit.mandatory ? "Mandatory" : "Optional"}
          {slot?.calendarConflict && <strong className="academic-warning">Calendar conflict</strong>}
          {slot && blocks[blockKey(phase.id, parseDate(unit.date), slot.id)]?.done && " · Attended"}
        </p>;
      })}
    </details>
    {tasks.some(task => task.mandatory && ["Conflict", "Unscheduled"].includes(taskStatus(phase, task, blocks, schedule))) &&
      <p className="academic-warning">Mandatory activities need a time or conflict resolution. Review classes and tasks in the phase planner.</p>}
    <details>
      <summary>Learning tasks and recordings ({tasks.length})</summary>
      {tasks.map(task => {
        const placement = phase.placements?.find(item => item.id === task.id);
        const status = taskStatus(phase, task, blocks, schedule);
        return <article className="lecture-row" key={task.id}>
          <strong>{task.title} · {subjectName(phase, task.subjectId)}</strong>
          <p>{ACTIVITIES[task.activity]} · {task.minutes} min · {task.mandatory ? "Mandatory" : "Optional"}
            {task.unit && " · " + task.unit.title + " on " + task.unit.date}
            {task.due && " · Due " + task.due}</p>
          <p>{placement?.reason || task.reason}</p>
          {placement ? <button className="subtle-button" onClick={() => onSelectDate(placement.date)}>
            {status} · {placement.date} · {formatSlotTime(placement.start)}
          </button> : <strong className={task.mandatory ? "academic-warning" : ""}>{status}</strong>}
        </article>;
      })}
    </details>
  </section>;
}

export function ActivityLabel({ slot }) {
  if (!slot.activity) return null;
  return <small className={isClass(slot.activity) ? "lecture-label" : "study-label"}>
    {ACTIVITIES[slot.activity]}{slot.academic && (slot.mandatory ? " · Mandatory" : " · Optional")}
    {slot.occupiedStart < slot.start && " · Travel from " + formatSlotTime(slot.occupiedStart)}
    {slot.occupiedEnd > slot.end && " · Transition until " + formatSlotTime(slot.occupiedEnd)}
  </small>;
}
