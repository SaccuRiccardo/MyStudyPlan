import { datedPlanningInput } from "../lib/datedSchedule.js";
import { collectionCoverage } from "../lib/collections.js";
import { useState } from "react";
import { createScheduleEvaluator, defaultWeights } from "../lib/scheduleEvaluator.js";
import { DAYS, HANDOFF_MINUTES, formatHours, phaseForWeek, parseDate } from "../lib/time.js";
import "./planningDetails.css";

const labels = {
  frequency: "Spread study across days",
  spacing: "Space repeat sessions evenly",
  urgency: "Schedule urgent work earlier",
  preference: "Favour preferred days",
  stability: "Keep existing sessions",
  duration: "Avoid long, demanding blocks",
  consecutive: "Separate demanding sessions",
  imbalance: "Balance cognitive workload",
  switching: "Reduce subject switches",
  overhead: "Limit planning and break time",
  short: "Avoid blocks under 90 minutes",
  diversity: "Limit extra subjects per day",
};

const defaults = {
  preferredDailySubjects: 2,
  planningMinutes: HANDOFF_MINUTES,
  breakMinutes: 0,
};

function Preference({ label, value, set, min = 0, step = "any" }) {
  const [editing, edit] = useState(null);
  const [invalid, setInvalid] = useState(false);
  return <label>{label}
    <input type="number" min={min} step={step} value={editing ?? value}
      onChange={({target}) => {
        edit(target.value);
        const valid = target.validity.valid && Number.isFinite(target.valueAsNumber) &&
          (step === "any" || Number.isSafeInteger(target.valueAsNumber));
        setInvalid(!valid);
        if (valid) set(target.valueAsNumber);
      }}
      aria-invalid={invalid}
      onBlur={() => { edit(null); setInvalid(false); }} />
    {invalid && <small role="alert">Use {step === "any" ? "a number" : "a whole number"} of at least {min}. Keeping {value}.</small>}
  </label>;
}

export function Preferences({ value, update, children }) {
  return <details className="planning-details">
    <summary>Advanced optimisation settings</summary>
    {children}
    <p>Planning and breaks use time inside each block. The daily subject count is a preference.</p>
    <div className="preference-grid">
      {Object.entries(defaults).map(([key, fallback], i) =>
        <Preference key={key} label={["Preferred subjects per day", "Planning minutes per block", "Break minutes per block"][i]}
          min={i ? 0 : 1} step={1} value={value[key] ?? fallback}
          set={n => update(p => { p[key] = n; })} />)}
    </div>
    <h4>Optimisation weights</h4>
    <p>Higher weights give a preference more influence when coverage is equal. Zero turns it off. Fill again to apply changes.</p>
    <div className="preference-grid">
      {Object.entries(defaultWeights(value)).map(([key, fallback]) =>
        <Preference key={key} label={labels[key]} value={value.preferenceWeights?.[key] ?? fallback}
          set={n => update(p => { p.preferenceWeights = { ...p.preferenceWeights, [key]: n }; })} />)}
    </div>
    <button className="secondary-button" onClick={() => update(p => {
      Object.assign(p, defaults);
      delete p.preferenceWeights;
    })}>Reset optimisation defaults</button>
  </details>;
}

export function TemplateDetails({ phase, from, phases, weekOnly, academicCalendar }) {
  if (!from) return null;
  try {
    const template = weekOnly
      ? datedPlanningInput(phase, academicCalendar, from)
      : phase;
    const input = weekOnly && !template.datedWorkload ? phaseForWeek(phase, parseDate(from)) : template;
    const result = createScheduleEvaluator(input, from, { recurring: !input.datedWorkload })(input.slots);
    return <StudyTime phase={phase} result={result} from={from} phases={phases} academicCalendar={academicCalendar} partial={!input.datedWorkload && input.slots.length !== phase.slots.length} />;
  } catch (error) {
    return <p role="alert">Cannot calculate weekly estimates. {error.message}</p>;
  }
}

export function StudyTime({ phase, result, from, phases, partial, academicCalendar }) {
  const deadlines = result.subjects.flatMap(s => s.deadlines.map(d => ({
    ...d, id: s.subjectId, name: phase.subjects.find(x => x.id === s.subjectId)?.name,
  })));
  // A collection may credit earlier phases toward the same deadline.
  // Its generator tracks those credits separately from weekly evaluation.
  const collection = phase.collection && phase.period;
  const coverage = phase.collection && phases && collectionCoverage(phase, phases, academicCalendar);
  return <section className="planning-details">
    <strong>{result.scheduledMinutes} min scheduled (nominal) · {result.productiveMinutes} min estimated productive study</strong>
    {partial && <p>This week includes only part of the phase. The comparison below uses the full template goals.</p>}
    {!!result.unallocatedMinutes && <p className="priority-warning">{result.unallocatedMinutes} min of goals unallocated</p>}
    <details>
      <summary>Daily workload and deadlines · {collection ? collection.from + " – " + collection.until : from}</summary>
      <p>{formatHours(result.targetMinutes / 60)}h requested · {formatHours(result.scheduledMinutes / 60)}h scheduled · {result.overheadMinutes} min planning and breaks</p>
      <details>
        <summary>How estimates work</summary>
        <p>Goals and deadlines count scheduled minutes. Estimated focus excludes breaks and planning.
          Workload multiplies estimated focus minutes by effort. Scheduling alone never marks work complete.</p>
      </details>
      <div className="daily-scroll" tabIndex={0} role="region" aria-label="Daily workload table">
        <table><thead><tr>{["Day", "Nominal", "Productive", "Workload", "Subjects", "Switches"].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{result.days.map(d => <tr key={d.day}><th>{DAYS[d.day]}</th>
            <td>{d.scheduledMinutes}</td><td>{d.productiveMinutes}</td><td>{d.workload}</td>
            <td>{d.distinctSubjects}</td><td>{d.transitions}</td></tr>)}</tbody>
        </table>
      </div>
      {collection ? <>
        {coverage && <>
          <p>Recalculated through {collection.until} using this phase’s open deadlines, its full timetable and earlier saved phases. Changes to deadline definitions are local to each phase.</p>
          {coverage.some(d => d.changed) && <p className="priority-warning">Earlier phases have different deadline requirements. Check whether their scheduled hours still apply before relying on these estimates.</p>}
          {coverage.length === 0 && <p>No open work due through this phase.</p>}
          {coverage.map((d, i) => <p key={i} className={d.missing ? "priority-warning" : undefined}>
            {d.name} · {d.deadline} · {d.date} · {d.onTime} min on time · {d.missing ? d.missing + " min short" : "Covered"}
          </p>)}
        </>}
        <p>{coverage ? "Original preview only · warnings may be stale after edits." : "Collection estimates include earlier phases."}</p>
        {collection.warnings?.length
          ? collection.warnings.map((warning, index) => <p key={index}>{warning}</p>)
          : !coverage && <p>No shortfalls reported at generation.</p>}
      </> : <>
      <p>Deadline coverage counts scheduled time from {from} through each due date in this week, including cumulative requirements.</p>
      {!deadlines.length && <p>No open deadlines with required hours due by week’s end.</p>}
      {deadlines.map(d => <p key={d.id + d.date}>{d.name} · {d.date} · {formatHours(d.requiredMinutes / 60)}h required · {d.satisfied ? "Covered" : d.missingMinutes + " min short"}</p>)}
      </>}
    </details>
  </section>;
}
