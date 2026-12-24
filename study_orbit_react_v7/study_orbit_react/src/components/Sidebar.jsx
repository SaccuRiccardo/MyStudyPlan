import { useEffect, useState } from "react";
import {
  ChevronRight,
  CirclePlus,
  Copy,
  Pencil,
  Trash2,
  Orbit,
  Sun,
  Moon,
  Monitor,
  Settings,
  CalendarDays,
  Library,
} from "lucide-react";
import { dateKey, phaseForWeek, formatClock, displayDate, formatHours } from "../lib/time.js";
import { scheduledHours } from "../lib/planner.js";

/** @brief Navigate phases and display local time and marked weekly progress. */
export default function Sidebar({
  data,
  now,
  activePhase,
  hoursDone,
  workload,
  view,
  onNavigate,
  onPhase,
  onCreate,
  onEdit,
  onDuplicate,
  onDelete,
  onTheme,

}) {
  const [filter, setFilter] = useState("all");
  useEffect(() => setFilter("all"), [data.phase]);
  const collections = new Map(data.phases.filter(p => p.collection)
    .map(p => [p.collection.id, p.collection.name]));
  const today = dateKey(now);
  const current = p => p.period && p.period.from <= today && today <= p.period.until;
  const group = p => p.collection?.id ?? "standalone";
  const selected = collections.has(filter) || filter === "standalone" ? filter : "all";
  const visible = data.phases.filter(p => selected === "all" || group(p) === selected);
  const normalTotal = activePhase ? scheduledHours(phaseForWeek(activePhase, now)) : 0;
  const total = workload?.affected ? workload.expected : normalTotal;
  const pct = workload?.affected ? workload.percent : total ? Math.min(100, (hoursDone / total) * 100) : 0;
  return (
    <aside id="manage" tabIndex={-1} className="sidebar" aria-label="Phases and settings">
      <a href="#workspace" className="mobile-menu">Back to workspace</a>
      <div className="brand">
        <div className="brand-icon">
          <Orbit size={23} />
        </div>
        <div>
          Study <span>Orbit</span>

        </div>
      </div>
      <div className="side-divider" />
      <div>
        <p className="eyebrow">LOCAL TIME</p>
        <div className="side-clock">{formatClock(now).slice(0, 5)}</div>
        <div className="side-date">{displayDate(now)}</div>
      </div>
      <div className="sidebar-section">
        <div className="sidebar-title">
          <span>YOUR PHASES</span>
        </div>
        {collections.size > 0 && <>
          <select className="phase-filter" aria-label="Filter phases" value={selected}
            onChange={event => setFilter(event.target.value)}>
            <option value="all">All phases</option>
            <option value="standalone">Standalone phases</option>
            {[...collections].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          {visible.filter(current).map(p =>
            <button key={p.id} className="secondary-button" disabled={p.id === data.phase}
              onClick={() => onPhase(p.id)}>
              {p.id === data.phase ? "Active today" : "Select today’s phase"} · {p.collection?.name} · {p.name}
            </button>)}
          {!visible.length && <small>No standalone phases yet.</small>}
          {collections.has(selected) && !visible.some(current) && <small>No phase covers today.</small>}
        </>}
        {activePhase && !visible.includes(activePhase) && (
          <small>Active: {activePhase.name} · outside this filter</small>
        )}
        <div className="phase-list">
          {visible.map((p) => (
            <button
              key={p.id}
              className={`phase-choice ${data.phase === p.id ? "selected" : ""}`}
              aria-pressed={data.phase === p.id}
              onClick={() => onPhase(p.id)}
            >
              <span className="phase-mark" />
              <span className="phase-copy">
                {p.period && <>
                  {p.collection && <small className="collection-name">{p.collection.name}</small>}
                  <small>{current(p) && "Today · "}{p.period.from} – {p.period.until}</small>
                </>}
                <strong>{p.name}</strong>
                <small>
                  {p.academicType === "lecture" ? "Lecture Period" : formatHours(scheduledHours(p)) + "h / week"} · {p.subjects.length}{" "}
                  subjects
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
        {activePhase && (
          <div className="phase-actions">
            <button title="Edit phase" onClick={onEdit}>
              <Pencil size={14} /> Edit
            </button>
            <button title="Duplicate phase" onClick={onDuplicate}>
              <Copy size={14} /> Copy
            </button>
            <button title="Delete phase" onClick={onDelete}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
        <button className="subtle-button full" onClick={onCreate}>
          <CirclePlus size={15} /> Create a phase
        </button>
        {view === "focus" && <a className="collection-link" href="#collection-builder">Phase collections</a>}
      </div>
      <nav className="sidebar-nav" aria-label="Planning and settings">
        {[
          ["tools", "Tools Library", Library],
          ["presets", "Weekly presets", CalendarDays],
          ["settings", "Settings", Settings],
        ].map(([id, label, Icon]) => (
          <button key={id} type="button" className={view === id ? "active" : ""}
            aria-current={view === id ? "page" : undefined} onClick={() => onNavigate(id)}>
            <Icon size={17} aria-hidden="true" /> {label}
          </button>
        ))}
      </nav>
      <div className="sidebar-spacer" />
      <div className="progress-box">
        <p className="eyebrow">THIS WEEK</p>
        <div className="progress-large">
          {formatHours(hoursDone)} <span>/ {formatHours(total)}h</span>
        </div>
        <div className="progress-track">
          <div style={{ width: `${pct}%` }} />
        </div>
        <p>{Math.round(pct)}% of {activePhase?.academicType === "lecture" ? "academic time" : workload?.affected ? "adjusted goal" : "planned hours"} marked complete</p>
      </div>
      <div className="sidebar-bottom">
        <button
          className="icon-button"
          title="Switch theme"
          aria-label="Toggle light / dark theme"
          onClick={onTheme}
        >
          {data.theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button
          className="icon-button"
          title="Fullscreen"
          aria-label="Toggle fullscreen"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : document.documentElement.requestFullscreen()
          }
        >
          <Monitor size={18} />
        </button>
      </div>
      <p className="local-only">
        Your data lives in <code>Current_State/</code> on this computer.
      </p>
    </aside>
  );
}
