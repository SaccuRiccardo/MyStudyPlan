import { BookOpen, Presentation } from "lucide-react";
import { blockKey, dateKey, formatCount, formatClock, HANDOFF_MINUTES } from "../lib/time.js";
import { subjectName, subjectOf } from "../lib/planner.js";

const interval = event => {
  const day = event.actualStart.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${day} · ${formatClock(event.actualStart).slice(0, 5)}–${formatClock(event.end).slice(0, 5)}`;
};

export default function DashboardWidget({ phase, position, now, blocks, handoffs, onEdit, onOpenSlides, onOpenSession }) {
  const { mode, event, next } = position;
  const current = mode === "free" ? next : event;
  if (!current) return <h2 className="free-day">No upcoming sessions</h2>;

  const { slot, base } = current;
  const subject = subjectOf(phase, slot.subjectId);
  const title = item => item.slot.title || subjectName(phase, item.slot.subjectId);
  const goal = blocks[blockKey(phase.id, base, slot.id)]?.goal;
  const note = handoffs[slot.subjectId]?.text?.trim();
  const handoff = mode === "handoff";
  const remaining = mode === "free" ? next.actualStart - now :
    event.end - now + (handoff ? HANDOFF_MINUTES * 60000 : 0);
  const elapsed = mode === "study" ? (now - event.actualStart) / (event.end - event.actualStart)
    : 1 - remaining / (HANDOFF_MINUTES * 60000);

  const elapsedPercent = Math.min(100, Math.max(0, elapsed * 100));

  return (
    <section className="hero panel" aria-label="Study session">
      <div className="session-overview">
        <div>
          <div className="session-context">
            <i style={{ background: subject?.color }} />
            {handoff ? "Wrap up" : mode === "free" ? "Up next" : "In progress"}
            {slot.title && slot.title !== subject?.name && " · " + subject?.name}
          </div>
          <h2 className="hero-title">{title(current)}</h2>
          <p className="hero-subtitle">{interval(current)}{slot.fixed && " · Locked"}</p>
        </div>
        <div className="session-clock">
          <span>{mode === "free" ? "Starts in" : handoff ? "Planning time left" : "Time left"}</span>
          <div className="countdown" role="timer">{formatCount(remaining)}</div>
          {mode !== "free" && (
            <div className="progress-track" role="progressbar" aria-label="Time elapsed"
              aria-valuenow={Math.round(elapsedPercent)} title={`${Math.round(elapsedPercent)}% elapsed`}>
              <div style={{ width: elapsedPercent + "%" }} />
            </div>
          )}
        </div>
      </div>
      {goal && <p className="focus-goal">{goal}</p>}
      {note && note !== goal && <p className="focus-goal">Next step · {note}</p>}
      <div className="utility-row">
        <button className="primary-button" onClick={() => onOpenSession(slot.subjectId, {
          phaseId: phase.id, date: dateKey(base), slotId: slot.id, start: slot.start, end: slot.end,
        })}><BookOpen size={16} /> Study log</button>
        <button className="secondary-button" onClick={() => onOpenSlides(slot.subjectId)}>
          <Presentation size={16} /> Slides
        </button>
        <button className="text-button" onClick={() => onEdit(slot.subjectId)}>
          {note ? "Edit next step" : "Add next step"}
        </button>
      </div>
      {mode !== "free" && next && <div className="upcoming-line">
        <span>Next · <strong>{title(next)}</strong> · {interval(next)}</span>
        <button className="text-button" onClick={() => onEdit(next.slot.subjectId)}>
          {handoffs[next.slot.subjectId]?.text || "Plan next session"}
        </button>
      </div>}
    </section>
  );
}
