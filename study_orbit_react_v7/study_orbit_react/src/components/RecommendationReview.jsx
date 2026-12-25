import { WorkloadSummary, RequirementList } from "./AcademicCalendar.jsx";
import { previewCalendarWeek } from "../lib/calendarReview.js";
import { recommendStudyPlan } from "../lib/recommendationEngine.js";
import { StudyTime } from "./PlanningDetails.jsx";
import { useMemo, useState, useEffect, useRef } from "react";
import { assessReview, hoursDraft, previewReview } from "../lib/recommendationReview.js";
import { DAYS, dateKey, formatSlotTime } from "../lib/time.js";

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

export default function RecommendationReview({ brief, onReview, phases, phase, day, blocks, journal, onDraft, academicCalendar, onCalendar }) {
  const key = "study-orbit:recommendation:v1:" + phase.id;
  const [revision, refresh] = useState(0);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const planningCalendar = phase.academicType === "lecture" ? academicCalendar : undefined;
  const review = useMemo(() => assessReview(phase, day, read(key), planningCalendar),
    [phase, day, key, revision, planningCalendar]);
  const { report, record } = review;
  const dated = useMemo(() => {
    if (!academicCalendar) return null;
    const workload = previewCalendarWeek(phase, academicCalendar, day, blocks, journal);
    return workload.affected ? { workload, report: recommendStudyPlan(phase, { asOf: day, academicCalendar }) } : null;
  }, [phase, academicCalendar, day, blocks, journal]);
  const [decision, setDecision] = useState(null);
  const [requested, setRequested] = useState(null);
  const status = decision?.review === review ? decision.status :
    requested === report.id && (report.meaningful || report.allocation.errors.length) ? "pending" : record.status;
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify({ ...record, status })); setStorageError(false); }
    catch { setStorageError(true); }
  }, [key, record, status]);
  const decide = status => { setRequested(null); setDecision({ review, status }); };
  const name = id => phase.subjects.find(s => s.id === id)?.name || id;
  const describe = s => DAYS[s.day] + " " + formatSlotTime(s.start) + "–" + formatSlotTime(s.end) + " · " + name(s.subjectId);
  async function buildPreview() {
    setPreviewing(true);
    setPreviewError("");
    setPreview(null);
    try {
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const result = previewReview(phase, review, day, blocks, journal, planningCalendar);
      if (!result) throw new Error("The plan changed. Recalculate recommendations.");
      setPreview({ review, blocks, journal, result });
    } catch (error) {
      setPreviewError(error.message);
    } finally {
      setPreviewing(false);
    }
  }
  const candidate = preview?.review === review && preview.blocks === blocks && preview.journal === journal && preview.result;
  const previewTitle = useRef(null);
  useEffect(() => {
    if (candidate) previewTitle.current?.focus();
  }, [candidate]);
  const mainReason = report.reasons.find(reason => reason.code === "deadline-shortfall")
    || report.reasons.find(reason => reason.subjectId)
    || report.reasons.find(reason => reason.code !== "date")
    || report.reasons[0];
  if (brief) return <>
    {storageError && <p role="alert">This browser could not save your review decision.</p>}
    {status === "pending" && <button className="review-link" onClick={onReview}>
      {mainReason?.message || "Review your weekly goals"} <strong>Review plan →</strong>
    </button>}
  </>;
  return <section className={`panel recommendation-review ${status === "pending" ? "pending" : "resolved"}`} aria-label="Study plan recommendations">
    <h2 id="recommendations" tabIndex={-1}>Recommendations</h2>
    {dated && <details className="planning-details">
      <summary>Calendar-adjusted workload for this week</summary>
      <WorkloadSummary workload={dated.workload} />
      <RequirementList shortfalls={dated.workload.shortfalls} />
      {dated.report.allocation.errors.map(message => <p key={message} className="academic-warning">{message}</p>)}
      <button className="secondary-button" onClick={onCalendar}>Review calendar options</button>
    </details>}
    {storageError && <p role="alert">This browser could not save your review decision.</p>}
    {status !== "pending" ? <>
      <p role="status">{({ dismissed: "Recommendation dismissed.", rejected: "Recommendation rejected.", accepted: "Suggested hours accepted into a draft.", unchanged: "No meaningful allocation change." })[status]}</p>
      <button className="secondary-button" onClick={() => { setRequested(report.id); refresh(n => n + 1); setDecision(null); }}>Recalculate recommendations</button>
    </> : <>
      {phase.collection && <p>Weekly suggestions use this phase alone and today’s date. For deadline coverage across phases, see Weekly time and workload.</p>}
      {mainReason && <p>{mainReason.message}</p>}
      <table className="comparison">
      <caption>Weekly hours</caption>
      <thead><tr><th>Subject</th><th>Current</th><th>Proposed</th></tr></thead>
      <tbody>{report.comparisons.map(r => <tr key={r.subjectId}><th>{r.name}</th>
      <td>{r.previousMinutes / 60}h</td>
      <td><strong>{r.suggestedMinutes == null ? "—" : r.suggestedMinutes / 60 + "h"}</strong>
        {!!r.differenceMinutes && <small> ({r.differenceMinutes > 0 ? "+" : ""}{r.differenceMinutes / 60}h)</small>}</td></tr>)}</tbody></table>
      <details>
        <summary>Reasons and priority changes</summary>
        {report.reasons.filter(reason => reason !== mainReason).map((reason, i) => <p key={i}>{reason.message}</p>)}
        {report.comparisons.map(row => <p key={row.subjectId}>{row.name} · {row.previousPriority?.score.toFixed(2) ?? "—"} → {row.currentPriority?.score.toFixed(2) ?? "—"}</p>)}
      </details>
      {phase.subjects.some(s => s.examDate || s.deadlines?.length) && <details>
      <summary>Exams and deadlines</summary>
      {phase.subjects.map(s => <div key={s.id}>{s.examDate && <p>{s.name} examination · {s.examDate}</p>}
      {s.deadlines?.map(d => <p key={d.id}>{s.name} · {d.name} · {d.date} · {d.status}</p>)}</div>)}
      </details>}
      {report.deadlineShortfalls.map(d => <p key={d.subjectId+d.date}>{name(d.subjectId)} needs {d.missingMinutes} more minutes by {d.date}.
        {candidate && <strong> Preview shortfall: {candidate.evaluation.subjects
          .find(s => s.subjectId === d.subjectId)?.deadlines.find(item => item.date === d.date)?.missingMinutes ?? "unknown"} min.</strong>}</p>)}
      {report.allocation.errors.map(e => <p key={e} role="alert">{e}</p>)}
      {candidate && <div><h3 tabIndex={-1} ref={previewTitle}>Timetable preview</h3>
      <p>{candidate.reason || ({
        complete: "All goals and requirements covered.",
        invalid: "Check locked sessions and availability before filling.",
        "budget-exhausted": "Search limit reached. A better arrangement may be possible.",
      })[candidate.status] || "Some requirements could not be covered."}</p>
      <StudyTime phases={phases} phase={{ ...phase, slots: candidate.slots }} result={candidate.evaluation} from={day} />
      {candidate.evaluation.violations.map((v,i) => <p key={i}>{v.code}</p>)}
      {["Remove","Add"].map((label,i) => { const [from,to] = i ? [candidate.slots,phase.slots] : [phase.slots,candidate.slots];
        const diff = from.filter(s => !to.some(t => t.id === s.id));
        return diff.length ? <details key={label}>
          <summary>{label} · {diff.length} sessions</summary>
          <ul>{diff.map(slot => <li key={slot.id}>{describe(slot)}</li>)}</ul>
        </details> : <p key={label}>{label} · None</p>; })}</div>}
      <p>Accepting opens a draft with existing sessions. Use Fill timetable to reschedule. Only Save phase applies changes.</p>
      {previewing && <p role="status">Preparing timetable preview…</p>}
      {previewError && <p role="alert">{previewError}</p>}
      <div className="review-actions" inert={previewing}>
      <button className="secondary-button" disabled={!report.allocation.targetHours} onClick={buildPreview}>Preview timetable</button>
      <button className="primary-button" disabled={!report.allocation.targetHours} onClick={() => {
        const draft = hoursDraft(phase, review, dateKey(new Date()));
        if (draft) { decide("accepted"); onDraft(draft); }
      }}>Accept hours into draft</button>
      <button className="secondary-button" onClick={() => decide("rejected")}>Reject</button>
      <button className="secondary-button" onClick={() => decide("dismissed")}>Dismiss</button></div>
    </>}
  </section>;
}
