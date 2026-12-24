import { memo } from "react";
import { blockKey, dateKey, formatHours, mondayIndex, occursInPhase, phaseForWeek } from "../lib/time.js";
import { scheduledHours } from "../lib/planner.js";
import { milestones } from "../lib/weekCalendar.js";

function DaySummary({ phase, today, blocks, hoursDone }) {
  const slots = phase.slots.filter(slot =>
    slot.day === mondayIndex(today) && occursInPhase(phase, today, slot));
  const done = slots.filter(slot => blocks[blockKey(phase.id, today, slot.id)]?.done);
  const next = milestones(phase).find(item => item.date >= dateKey(today) || !item.exam);
  return (
    <section className="day-summary" aria-label="Marked progress and next deadline">
      <span>Today <strong>{done.length}/{slots.length} sessions</strong></span>
      <span>This week <strong>{formatHours(hoursDone)}/{formatHours(scheduledHours(phaseForWeek(phase, today)))}h marked</strong></span>
      {next && <span className={next.date <= dateKey(today) ? "urgent" : ""}>
        {next.date < dateKey(today) ? "Overdue" : next.date === dateKey(today) ? "Due today" : next.date}
        <strong>{next.label}</strong>
      </span>}
      <a href="#timetable">Weekly timetable ↓</a>
    </section>
  );
}
export default memo(DaySummary);
