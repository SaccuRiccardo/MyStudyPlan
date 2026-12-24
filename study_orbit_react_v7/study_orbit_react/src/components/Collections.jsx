import { PHASE_TYPES } from "../lib/lectures.js";
import { Preferences, TemplateDetails } from "./PlanningDetails.jsx";
import { memo, useState, useRef, useEffect } from "react";
import { addDays, generate, propose } from "../lib/collections.js";
import { dateKey, mondayFor, parseDate, DAYS, formatSlotTime } from "../lib/time.js";
import { starterWindows } from "../lib/availability.js";
import PriorityEditor from "./PriorityEditor.jsx";
import AvailabilityEditor from "./AvailabilityEditor.jsx";
import "./collections.css";

function Capacity({ value, presets, set }) {
  return (
    <details>
      <summary>Weekly availability · {value.name}</summary>
      <select
        aria-label="Copy availability"
        value=""
        onChange={(e) => set(presets[e.target.value])}
      >
        <option disabled value="">
          Copy a preset…
        </option>
        {presets.map((p, i) => (
          <option key={i} value={i}>
            {p.name}
          </option>
        ))}
      </select>
      <AvailabilityEditor
        windows={value.windows}
        onChange={(windows) => set({ ...value, windows })}
      />
    </details>
  );
}

function Collections({ data, active, dirty, onApprove, today }) {
  const byId = new Map(
    data.phases.flatMap((p) => p.subjects).map((s) => [s.id, s]),
  );
  for (const s of active?.subjects || []) byId.set(s.id, s);
  const library = data.subjects.map((s) => byId.get(s.id) || s);
  const [config, set] = useState(() => {
    const {
      preferredDailySubjects = 2,
      planningMinutes = 10,
      breakMinutes = 0,
      preferenceWeights,
    } = active || {};
    return {
      start: today,
      end: addDays(today, 27),
      name: "",
      minimum: 7,
      preferences: {
        preferredDailySubjects,
        planningMinutes,
        breakMinutes,
        preferenceWeights,
      },
      subjects: active?.subjects || library,
      changes: [],
      availability: active?.availability ||
        data.presets[0] || { name: "Daytime", windows: starterWindows("day") },
    };
  });
  const cache = useRef(new Map());
  const [draft, review] = useState(null);
  const calendarKey = JSON.stringify(data.academicCalendar);
  const [error, warn] = useState("");
  useEffect(() => () => { dirty.current = false; }, [dirty]);
  function update(edit) {
    dirty.current = true;
    const copy = structuredClone(config);
    edit(copy);
    set(copy);
    warn("");
  }
  const [busy, setBusy] = useState(false);
  async function preview(rows) {
    setBusy(true);
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    try {
      const inputs = { ...config, academicCalendar: data.academicCalendar,
        lectures: active?.lectures, learningPolicy: active?.learningPolicy, activityEffort: active?.activityEffort };
      const ranges = rows || propose(inputs);
      const phases = generate(inputs, ranges, cache.current);
      review({ rows: ranges, phases, calendarKey });
      warn("");
    } catch (e) {
      warn(e.message);
    } finally {
      setBusy(false);
    }
  }
  function changeDate(i, date) {
    const rows = structuredClone(draft.rows);
    rows[i] = { ...rows[i], from: date, reason: "Edited start" };
    preview(rows);
  }
  function remove(i) {
    const rows = draft.rows.filter((_, j) => i !== j);
    if (!i) rows[0] = { ...rows[0], from: config.start, fixed: true };
    preview(rows);
  }
  return (
    <details className="panel collections">
      <summary id="collection-builder">Plan a phase collection</summary>
      <p>
        Start from your subjects and weekly preferences. Existing sessions and locks stay in their original phase. Block any recurring commitments in availability before generating.
      </p>
      {busy && <p role="status">Building phase timetables…</p>}
      <div inert={busy}>
      {!draft ? (
        <>
          <div className="collection-fields">
            {["name", "start", "end", "minimum"].map((key, i) => (
              <label key={key}>
                {
                  ["Collection name", "Start date", "End date", "Minimum days"][
                    i
                  ]
                }
                <input
                  type={["text", "date", "date", "number"][i]}
                  min={i === 3 ? 1 : undefined}
                  value={config[key]}
                  onChange={(e) =>
                    update(
                      (c) =>
                        (c[key] = i === 3 ? +e.target.value : e.target.value),
                    )
                  }
                />
              </label>
            ))}
          </div>
          <p>
            Exam dates, deadlines and availability changes may create shorter
            phases.
          </p>
          <Capacity
            value={config.availability}
            presets={data.presets}
            set={(v) => update((c) => (c.availability = v))}
          />
          {config.changes.map((item, i) => (
            <div key={i}>
              <label>
                Change from{" "}
                <input
                  type="date"
                  value={item.date}
                  onChange={(e) =>
                    update((c) => (c.changes[i].date = e.target.value))
                  }
                />
              </label>
              <button onClick={() => update((c) => c.changes.splice(i, 1))}>
                Remove change
              </button>
              <Capacity
                value={item.availability}
                presets={data.presets}
                set={(v) => update((c) => (c.changes[i].availability = v))}
              />
            </div>
          ))}
          <button
            onClick={() =>
              update((c) =>
                c.changes.push({ date: "", availability: c.availability }),
              )
            }
          >
            Add availability change
          </button>
          <details>
            <summary>Fill preferences</summary>
            <div className="collection-fields">
              {[
                "preferredDailySubjects",
                "planningMinutes",
                "breakMinutes",
              ].map((k, i) => (
                <label key={k}>
                  {
                    [
                      "Preferred subjects per day",
                      "Planning minutes",
                      "Break minutes",
                    ][i]
                  }
                  <input
                    type="number"
                    min={i ? 0 : 1}
                    value={config.preferences[k]}
                    onChange={(e) =>
                      update(
                        (c) =>
                          (c.preferences[k] = Math.max(
                            i ? 0 : 1,
                            Math.floor(+e.target.value),
                          )),
                      )
                    }
                  />
                </label>
              ))}
            </div>
          </details>
          <h3>Participating subjects</h3>
          {!library.length && <p>Add a subject in Subjects first.</p>}
          <div className="collection-fields">
            {library.map((s) => (
              <label key={s.id}>
                <input
                  type="checkbox"
                  checked={config.subjects.some((x) => x.id === s.id)}
                  onChange={(e) =>
                    update((c) => {
                      c.subjects = e.target.checked
                        ? [...c.subjects, s]
                        : c.subjects.filter((x) => x.id !== s.id);
                    })
                  }
                />{" "}
                {s.name}
              </label>
            ))}
          </div>
          {config.start && /^\d{4}-/.test(config.start) && (
            <PriorityEditor
              draft={config}
              update={update}
              asOf={config.start}
            />
          )}
          <Preferences value={config.preferences} update={edit => update(c => edit(c.preferences))} />
          <button className="primary-button" onClick={() => preview()}>
            Generate preview
          </button>
        </>
      ) : (
        <>
          <h3>
            {config.name} · {draft.rows.length} proposed phases
          </h3>
          <p>
            Priorities compare the previous phase with this one. Approval saves the collection without switching your active phase.
            Lecture periods copy matching classes from the active phase. Add or edit classes and tasks in the phase planner after approval. Move a start date to resize adjacent phases. Removing a phase
            extends its neighbour. Exam, deadline and availability boundaries
            are fixed. Change these in the configuration.
          </p>
          <button
            onClick={() => {
              review(null);
              warn("");
            }}
          >
            Edit configuration
          </button>
          {draft.phases.map((p, i) => {
            const { from, until, reason, weights, totals, warnings } = p.period;
            return (
              <article key={from} className="phase-preview">
                <h3>Phase {i + 1} · {from} – {until}</h3>
                <strong>{until < today ? "Past dates" : from > today ? "Upcoming" : "Includes today"} · Preview only</strong>
                <div className="collection-fields">
                  <label>Academic period
                    <select aria-label={`Academic period for phase ${i + 1}`} value={p.academicType || "independent"}
                      onChange={event => {
                        const next = structuredClone(draft.rows);
                        next[i].academicType = event.target.value;
                        preview(next);
                      }}>
                      {Object.entries(PHASE_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                  </label>
                  <label>
                    Phase name
                    <input
                      value={p.name}
                      onChange={(e) => {
                        const next = structuredClone(draft);
                        next.rows[i].name = next.phases[i].name =
                          e.target.value;
                        review(next);
                      }}
                    />
                  </label>
                  <label>
                    Starts
                    <input
                      type="date"
                      disabled={draft.rows[i].fixed}
                      value={from}
                      onChange={(e) => changeDate(i, e.target.value)}
                    />
                  </label>
                  <strong>through {until}</strong>
                </div>
                <p>{reason}</p>
                {p.subjects.map((s) => (
                  <p key={s.id}>
                    <b>{s.name}</b> · Priority {draft.phases[i-1]?.period.weights[s.id] != null &&
                      `${draft.phases[i-1].period.weights[s.id].toFixed(2)} → `}{weights[s.id].toFixed(2)} ·{" "}
                    {p.targetHours[s.id] ?? 0}h goal{" "}
                    {addDays(from, 6) > until ? "for these days" : "per week"} ·{" "}
                    {totals[s.id]}h scheduled in phase
                    {s.examDate && " · Exam " + s.examDate}
                    {s.deadlines
                      ?.filter(
                        (d) =>
                          d.status === "open" &&
                          d.date >= from &&
                          d.date <= until,
                      )
                      .map((d) => (
                        <span key={d.id}>
                          {" "}
                          · {d.name} due {d.date} ({d.requiredHours ?? 0}h)
                        </span>
                      ))}
                  </p>
                ))}
                {warnings.map((w, j) => (
                  <p key={j} className="priority-warning">
                    {w}
                  </p>
                ))}
                <TemplateDetails phase={p} from={dateKey(mondayFor(parseDate(from)))} />
                <details>
                  <summary>
                    Timetable · {p.slots.length} recurring blocks
                  </summary>
                  {p.slots.map((s) => (
                    <p key={s.id}>
                      {DAYS[s.day]} · {formatSlotTime(s.start)}–
                      {formatSlotTime(s.end)} ·{" "}
                      {p.subjects.find((x) => x.id === s.subjectId).name}
                    </p>
                  ))}
                </details>
                <div className="collection-fields">
                  {until > from && (
                    <label>
                      Split on
                      <input
                        type="date"
                        min={addDays(from, 1)}
                        max={until}
                        value=""
                        onChange={(e) => {
                          const rows = [...draft.rows];
                          rows.splice(i + 1, 0, {
                            from: e.target.value,
                            name: p.name + " · part 2",
                            reason: "Manual split",
                          });
                          preview(rows);
                        }}
                      />
                    </label>
                  )}
                  {i + 1 < draft.rows.length && !draft.rows[i + 1].fixed && (
                    <button onClick={() => remove(i + 1)}>
                      Merge with next
                    </button>
                  )}
                  {draft.rows.length > 1 && !draft.rows[i || 1].fixed && (
                    <button onClick={() => remove(i)}>Remove phase</button>
                  )}
                </div>
              </article>
            );
          })}
          {draft.phases.some(p => !p.name.trim()) && <p role="alert">Name each phase before approval.</p>}
          {draft.calendarKey !== calendarKey && <p role="status">Calendar availability changed.{" "}
            <button type="button" className="secondary-button" onClick={() => preview(draft.rows)}>Refresh calendar coverage</button>
          </p>}
          <button
            className="primary-button"
            disabled={draft.calendarKey !== calendarKey || draft.phases.some((p) => !p.name.trim())}
            onClick={() => {
              dirty.current = false;
              onApprove(config.name, draft.phases);
              review(null);
              set({ ...config, name: "" });
            }}
          >
            Approve and save collection
          </button>
        </>
      )}
      </div>
      {error && (
        <p role="alert" className="priority-warning">
          {error}
        </p>
      )}
    </details>
  );
}

export default memo(Collections);
