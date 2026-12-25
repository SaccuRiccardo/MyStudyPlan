import { useEffect, useState } from "react";
import { ChevronRight, CirclePlus, Copy, Pencil, Trash2 } from "lucide-react";
import { dateKey, formatHours } from "../lib/time.js";
import { scheduledHours } from "../lib/planner.js";

export default function PhaseManager({ data, now, activePhase, onPhase, onCreate, onEdit, onDuplicate, onDelete }) {
  const [filter, setFilter] = useState("all");
  useEffect(() => setFilter("all"), [data.phase]);
  const collections = new Map(data.phases.filter(p => p.collection)
    .map(p => [p.collection.id, p.collection.name]));
  const today = dateKey(now);
  const current = p => p.period && p.period.from <= today && today <= p.period.until;
  const group = p => p.collection?.id ?? "standalone";
  const selected = collections.has(filter) || filter === "standalone" ? filter : "all";
  const visible = data.phases.filter(p => selected === "all" || group(p) === selected);
  return (
      <section className="sidebar-section phase-manager">
        <div className="section-top">
          <h2>Phases</h2>
          <button className="primary-button" onClick={onCreate}>
            <CirclePlus size={16} /> Create a phase
          </button>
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
              <Pencil size={14} /> Edit phase
            </button>
            <button title="Duplicate phase" onClick={onDuplicate}>
              <Copy size={14} /> Copy
            </button>
            <button title="Delete phase" onClick={onDelete}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </section>
  );
}
