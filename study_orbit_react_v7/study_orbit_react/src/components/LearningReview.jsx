import { useEffect, useMemo, useRef, useState } from "react";
import { ACTIVITIES } from "../lib/lectures.js";
import { LEARNING_LIMITS, learningSettings } from "../lib/learningPolicy.js";
import { planLearning } from "../lib/learningPlan.js";
import { plusDays } from "../lib/learningIdeas.js";
import { blockKey, dateKey, formatSlotTime, parseDate } from "../lib/time.js";

function Evidence() {
  return <details>
    <summary>Evidence, assumptions and decision order</summary>
    <p><strong>Direct evidence.</strong> Answer from memory, check and correct. Classroom quizzes and distributed practice
      have support across studies (<a target="_blank" rel="noreferrer" href="https://pubmed.ncbi.nlm.nih.gov/33683913/">Yang et al.</a>,{" "}
      <a target="_blank" rel="noreferrer" href="https://pubmed.ncbi.nlm.nih.gov/40564553/">classroom spacing review</a>).
      Spaced retrieval helps on average. No single pattern of increasing intervals wins consistently
      {" "}(<a target="_blank" rel="noreferrer" href="https://doi.org/10.1007/s10648-020-09572-8">Latimier et al.</a>).</p>
    <p><strong>Transfer to your classes.</strong> Orientation and initial recall near a class are practical choices.
      Studies of <a target="_blank" rel="noreferrer" href="https://pmc.ncbi.nlm.nih.gov/articles/PMC10326838/">flipped courses</a> combine several changes.
      <a target="_blank" rel="noreferrer" href="https://pubs.rsc.org/en/content/articlehtml/2017/rp/c7rp00140a"> Pre-lab guidance</a> draws on chemistry.
      Attendance is <a target="_blank" rel="noreferrer" href="https://doi.org/10.3102/0034654310362998">correlational</a>.
      Try explaining a step during class (<a target="_blank" rel="noreferrer" href="https://pmc.ncbi.nlm.nih.gov/articles/PMC3631699/">online lecture experiments</a>).
      <a target="_blank" rel="noreferrer" href="https://pubmed.ncbi.nlm.nih.gov/31556629/"> Mixing</a> depends on the material. Select mixed problems
      in the diary after checked recall. A reported gap keeps practice focused.</p>
    <p><strong>Model.</strong> Each block uses its minutes × effort rating. Diary estimates for completed work replace
      those values in the daily budget. The sum is a rough planning estimate. It cannot measure fatigue or predict grades.
      <a target="_blank" rel="noreferrer" href="https://pubmed.ncbi.nlm.nih.gov/36044424/"> Breaks</a> help perceived fatigue more consistently than performance.
      Protect <a target="_blank" rel="noreferrer" href="https://pubmed.ncbi.nlm.nih.gov/39427809/">sleep</a> in Availability.</p>
    <p><strong>Planning rules.</strong> Protect calendar limits, breaks and commitments first. Try required tasks and their prerequisites,
      then dated tasks or assessment gaps, due reviews and weak recall, class preparation and first recall, other practice,
      then recent successful recall. Deadlines, projects, exam lead time and this ordering are planning assumptions.
      Within the first two groups, nearer deadlines come first. Other ties use reported difficulty, older practice,
      upcoming dates, preferred dates and a stable task ID.
      Course coverage rotates subjects within lower-priority groups. Preparation looks back one day. Practice intervals use calendar days.
      Weekly Fill works in half-hour cells. With recovery enabled it separates cells and budgets them at the highest study effort
      in the phase, before it knows which subject will use them.</p>
    <p>Three bounded searches try this order, tighter deadlines and earlier times. Compare missed requirements by count then minutes,
      remaining priority groups, course coverage, days of practice, peak effort and distance to preferred dates.
      Your choices move coverage or timing earlier in that comparison. These are engineering rules.
      Suggestions describe timetable fit, never measured learning. A search can miss a feasible arrangement.</p>
  </details>;
}

function PolicyEditor({ phase, update }) {
  const settings = learningSettings(phase);
  function patch(key, value) {
    update(draft => { (draft.learningPolicy ??= {})[key] = value; });
  }
  return <details>
    <summary>Workload, practice and timing</summary>
    <p>Editable planning defaults for learning suggestions. Choose limits that leave energy for recovery.
      Lectures and recordings count toward the total. Existing commitments stay in place.</p>
    <div className="academic-fields">
      {Object.entries(LEARNING_LIMITS).map(([key, [label, min, max]]) =>
        <label key={key}>{label}<input type="number" min={min} max={max} value={settings[key]}
          onChange={e => patch(key, e.target.value === "" ? "" : Number(e.target.value))} /></label>)}
      <label>Subject priority<select value={settings.order} onChange={e => patch("order", e.target.value)}>
        <option value="needs">Reported needs first</option>
        <option value="coverage">Broader course coverage</option>
      </select></label>
      <label>Timing preference<select value={settings.timing} onChange={e => patch("timing", e.target.value)}>
        <option value="preferred">Closer to preferred dates</option>
        <option value="balanced">Spread practice and effort</option>
      </select></label>
    </div>
    <button className="subtle-button" onClick={() => update(draft => { draft.learningPolicy = {}; })}>Reset learning defaults</button>
    <Evidence />
  </details>;
}

function getPlan(phase, calendar, options) {
  try {
    return planLearning(phase, calendar, options);
  } catch (error) {
    return { error: error.message };
  }
}

function timeRange(row) {
  return formatSlotTime(row.start) + "–" + formatSlotTime(row.end);
}

function daySummary(day, policy) {
  return Math.round(day.lecture) + " min of classes · " + Math.round(day.study) + "/" + day.studyLimit +
    " min of study · " + Math.round(day.effort) + "/" + policy.effortLimit + " effort-minutes";
}

export function TodayLearning({ phase, calendar, journal, blocks, now, onReview, schedule }) {
  const today = dateKey(now);
  const minute = Math.ceil((now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 60);
  const plan = useMemo(() => getPlan(phase, calendar, {
    from: today, until: plusDays(today, 6), minute, blocks, journal,
  }), [phase, calendar, today, minute, blocks, journal]);
  const first = plan.days?.[0];
  const base = parseDate(today);
  const approved = schedule.slotsOn(base).filter(slot => slot.taskId && slot.end > minute && !slot.calendarConflict &&
    !blocks[blockKey(phase.id, base, slot.id)]?.done);
  const next = plan.additions?.filter(row => row.date === today).sort((a, b) => a.start - b.start);
  return <div className="today-learning">
    <div className="section-top">
      <h3>What to study today</h3>
      <button className="secondary-button" onClick={onReview}>Review learning plan</button>
    </div>
    {approved.map(slot => <details key={slot.id}>
      <summary>Planned · {timeRange(slot)} · {phase.subjects.find(s => s.id === slot.subjectId)?.name}
        {" · "}{ACTIVITIES[slot.activity]}</summary>
      <p>{slot.title} · {slot.reason}</p>
    </details>)}
    {plan.error && <p role="alert">{plan.error}</p>}
    {first && <>
      <p>Preview with suggestions · {daySummary(first, plan.policy)}</p>
      {next.slice(0, 3).map(row => <div key={row.task.id}>
        <strong>{timeRange(row)} · {phase.subjects.find(s => s.id === row.task.subjectId)?.name}
          {" · "}{ACTIVITIES[row.task.activity]}</strong>
        <p>{row.why}</p>
      </div>)}
      {!!plan.metrics.requiredMinutes && <p className="academic-warning">{plan.metrics.requiredMinutes} required minutes
        still need a place in this search. Review dates or commitments.</p>}
      {!next.length && <p>No extra activities suggested today.</p>}
      <p>{first.stop} Pause if attention drifts or errors accumulate.</p>
    </>}
  </div>;
}

export default function LearningReview({ phase, calendar, blocks, journal, update, from, until, setFrom, setUntil,
  issue, startOpen }) {
  const heading = useRef(null);
  const [request, setRequest] = useState(startOpen ? { phase, from, until, includeIdeas: true } : null);
  const [useFill, setUseFill] = useState(false);
  const [lightMinutes, setLight] = useState("");
  const [declined, setDeclined] = useState([]);
  const [defer, setDefer] = useState(new Map());
  const [message, setMessage] = useState("");
  const current = request?.phase === phase && request.from === from && request.until === until;
  const now = new Date();
  const asOf = dateKey(now), minute = now.getHours() * 60 + now.getMinutes() + Number(now.getSeconds() > 0);
  const plan = useMemo(() => current && !issue && getPlan(phase, calendar, {
    from, until, asOf, minute, blocks, journal, useFill, declined, defer,
    lightMinutes: lightMinutes === "" ? undefined : Number(lightMinutes), includeIdeas: request.includeIdeas,
  }), [current, issue, phase, calendar, from, until, asOf, minute, blocks, journal, useFill, declined, defer, lightMinutes, request]);
  useEffect(() => {
    if (startOpen) heading.current?.scrollIntoView({ block: "start" });
  }, []);
  const name = task => phase.subjects.find(s => s.id === task.subjectId)?.name;
  function preview(includeIdeas) {
    setRequest({ phase, from, until, includeIdeas });
    setDeclined([]);
    setDefer(new Map());
    setMessage("");
  }
  return <section className="learning-review" ref={heading}>
    <h3>Learning plan</h3>
    <p>Keep your own tasks or include suggested practice. Review recommendations before adding any to your draft.</p>
    <PolicyEditor phase={phase} update={update} />
    <div className="academic-fields">
      <label>Search from<input type="date" min={asOf} value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>Search through<input type="date" min={from} value={until} onChange={e => setUntil(e.target.value)} /></label>
      <label>Lighter first day (study minutes)<input type="number" min="0" max="1440"
        placeholder="Use daily limit" value={lightMinutes} onChange={e => setLight(e.target.value)} /></label>
    </div>
    <label className="academic-check"><input type="checkbox" checked={useFill} onChange={e => setUseFill(e.target.checked)} />
      Replace untouched, unlocked Fill sessions on dates with new tasks. Review changes before saving.</label>
    <div className="academic-actions">
      <button disabled={!!issue} className="primary-button" onClick={() => preview(true)}>Suggest learning plan</button>
      <button disabled={!!issue} className="secondary-button" onClick={() => preview(false)}>Suggest task times</button>
    </div>
    {message && <p role="status">{message}</p>}
    {plan?.error && <p role="alert" className="academic-warning">{plan.error}</p>}
    {plan?.days && <>
      <h4>Proposed times</h4>
      <p>{plan.additions.length} activities · {plan.metrics.subjects} subjects · {plan.metrics.requiredMinutes} required minutes unplaced.
        Breaks of at least {plan.policy.recovery} min separate suggestions from other work.
        Rejecting recalculates this preview only.</p>
      {plan.comparison.length > 1 && <details>
        <summary>Compare subject priorities</summary>
        <p>First task considered for each subject, in search order. A later start can reflect availability or a prerequisite.</p>
        <ol>{plan.comparison.map((row, i) => <li key={i}>
          <strong>{row.subject}</strong> · {ACTIVITIES[row.activity]} · {row.title} · {row.priority}
          {row.parent && " · needed for " + row.parent}
          {row.last && " · previous practice or study " + row.last}
          {row.assessment && " · upcoming date " + row.assessment}
          {" · "}{row.reason}
        </li>)}</ol>
      </details>}
      {defer.size > 0 && <button className="subtle-button" onClick={() => setDefer(new Map())}>Undo delays ({defer.size})</button>}
      {declined.length > 0 && <button className="subtle-button" onClick={() => setDeclined([])}>Undo rejections ({declined.length})</button>}
      {plan.days.filter(day => day.added || !day.index).map(day => <article key={day.date} className="learning-day">
        <h4>{day.date}</h4>
        <p>{daySummary(day, plan.policy)}</p>
        {!!day.added && !!day.releases.length && <p className="academic-warning">Replaces {day.releases.length} Fill sessions on this date.</p>}
        {plan.additions.filter(row => row.date === day.date).sort((a, b) => a.start - b.start).map(row =>
          <div className="learning-suggestion" key={row.task.id}>
            <strong>{timeRange(row)} · {name(row.task)} · {ACTIVITIES[row.task.activity]}</strong>
            <p>{row.task.title} · {row.why}</p>
            {row.later ? <>
              <small>If you need recovery, try {row.later}. This recalculates the preview, including dependent tasks.</small>
              <button className="subtle-button" onClick={() => setDefer(new Map(defer).set(row.task.id, row.later))}>Try later</button>
            </> : <small>No later fit in this search when placed.</small>}
            <button className="subtle-button" onClick={() => setDeclined([...declined, row.task.id])}>Reject activity</button>
          </div>)}
        <p>{day.stop}</p>
      </article>)}
      {plan.issues.map((message, i) => <p className="academic-warning" key={i}>{message}</p>)}
      {!!plan.deferred.length && <details open={!!plan.metrics.requiredMinutes}>
        <summary>Unplaced activities ({plan.deferred.length})</summary>
        <p>Review dates, shorten a task or renegotiate a deadline. Rest stays protected.</p>
        {plan.deferred.map(({ task, problem }) => <p key={task.id}>
          {task.mandatory && <strong>Required · </strong>}{name(task)} · {task.title} · {ACTIVITIES[task.activity]} · {task.minutes} min
          {task.due && " due " + task.due} · {problem}</p>)}
      </details>}
      <div className="academic-actions">
        <button className="primary-button" disabled={!plan.additions.length} onClick={() => {
          update(draft => {
            draft.learningPolicy = plan.policy;
            draft.learningTasks = plan.draft.learningTasks;
            draft.placements = plan.draft.placements;
          });
          setMessage("Added to the draft. Edit tasks or scheduled times above. Save phase applies the changes.");
        }}>Accept times into draft</button>
        <button className="secondary-button" onClick={() => {
          setRequest(null);
          setMessage("Suggestions dismissed. Timetable and progress unchanged.");
        }}>Dismiss suggestions</button>
      </div>
    </>}
  </section>;
}
