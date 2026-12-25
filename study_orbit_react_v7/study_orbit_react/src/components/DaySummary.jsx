import { memo } from "react";
import { blockKey, dateKey, formatHours, phaseForWeek } from "../lib/time.js";
import { scheduledHours } from "../lib/planner.js";
import { milestones } from "../lib/weekCalendar.js";

function DaySummary({ phase, today, blocks, hoursDone, schedule, workload }) {
  const slots = schedule.slotsOn(today).filter((slot) => !slot.calendarConflict);
  const done = slots.filter(slot => blocks[blockKey(phase.id, today, slot.id)]?.done);
  const expected = workload?.affected ? workload.expected : scheduledHours(phaseForWeek(phase, today));
  const percent = workload?.affected ? workload.percent : expected ? Math.min(100, hoursDone / expected * 100) : 0;
  const next = milestones(phase).find(item => item.date >= dateKey(today) || !item.exam);
  return (
    <section className="day-summary" aria-label="Marked progress and next deadline">
      <span>Today <strong>{done.length}/{slots.length} sessions</strong></span>
      <span>This week <strong>{formatHours(hoursDone)}/{formatHours(expected)}h · {Math.round(percent)}% marked</strong></span>
      {next && <span className={next.date <= dateKey(today) ? "urgent" : ""}>
        {next.date < dateKey(today) ? "Overdue" : next.date === dateKey(today) ? "Due today" : next.date}
        <strong>{next.label}</strong>
      </span>}
    </section>
  );
}
export default memo(DaySummary);
