import { useMemo, useState, useEffect } from "react";
import { assessReview, hoursDraft, previewReview } from "../lib/recommendationReview.js";
import { DAYS, dateKey, formatSlotTime } from "../lib/time.js";

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

export default function RecommendationReview({ phase, day, blocks, journal, onDraft }) {
  const key = "study-orbit:recommendation:v1:" + phase.id;
  const [revision, refresh] = useState(0);
  const [preview, setPreview] = useState(null);
  const [storageError, setStorageError] = useState(false);
  const review = useMemo(() => assessReview(phase, day, read(key)), [phase, day, key, revision]);
  const { report, record } = review;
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
  const candidate = preview?.review === review && preview.blocks === blocks && preview.journal === journal && preview.result;
  return <section className="panel recommendation-review" aria-label="Study plan recommendations">
    <h2>Study plan recommendations</h2>
    {storageError && <p role="alert">This browser could not save your review decision.</p>}
    {status !== "pending" ? <>
      <p>{({ dismissed: "Recommendation dismissed.", rejected: "Recommendation rejected.", accepted: "Suggested hours accepted into a draft.", unchanged: "No meaningful allocation change." })[status]}</p>
      <button className="secondary-button" onClick={() => { setRequested(report.id); refresh(n => n + 1); setDecision(null); }}>Recalculate recommendations</button>
    </> : <>
      <ul>{report.reasons.map((r,i) => <li key={i}>{r.message}</li>)}</ul>
      <table><thead><tr><th>Subject</th><th>Priority (previous → now)</th><th>Weekly hours (current → proposed)</th></tr></thead>
      <tbody>{report.comparisons.map(r => <tr key={r.subjectId}><th>{r.name}</th>
      <td>{r.previousPriority?.score.toFixed(2) ?? "—"} → {r.currentPriority?.score.toFixed(2) ?? "—"}</td>
      <td>{r.previousMinutes / 60} → {r.suggestedMinutes == null ? "—" : r.suggestedMinutes / 60}</td></tr>)}</tbody></table>
      {phase.subjects.map(s => <div key={s.id}>{s.examDate && <p>{s.name} examination · {s.examDate}</p>}
      {s.deadlines?.map(d => <p key={d.id}>{s.name} · {d.name} · {d.date} · {d.status}</p>)}</div>)}
      {report.deadlineShortfalls.map(d => <p key={d.subjectId+d.date}>{name(d.subjectId)} needs {d.missingMinutes} more minutes by {d.date}.</p>)}
      {report.allocation.errors.map(e => <p key={e} role="alert">{e}</p>)}
      {candidate && <div><h3>Timetable preview</h3><p>{candidate.status} · {candidate.evaluation.unallocatedMinutes} minutes unallocated. {candidate.reason}</p>
      {candidate.evaluation.violations.map((v,i) => <p key={i}>{v.code}</p>)}
      {["Remove","Add"].map((label,i) => { const [from,to] = i ? [candidate.slots,phase.slots] : [phase.slots,candidate.slots];
        const diff = from.filter(s => !to.some(t => t.id === s.id));
        return <p key={label}><strong>{label}</strong> · {diff.map(describe).join(", ") || "None"}</p>; })}</div>}
      <p>Accept the hours to review them in a draft. Save phase commits your changes.</p>
      <div className="review-actions"><button className="secondary-button" disabled={!report.allocation.targetHours} onClick={() => setPreview({review, blocks, journal, result:previewReview(phase, review, day, blocks, journal)})}>Preview timetable</button>
      <button className="primary-button" disabled={!report.allocation.targetHours} onClick={() => {
        const draft = hoursDraft(phase, review, dateKey(new Date()));
        if (draft) { decide("accepted"); onDraft(draft); }
      }}>Accept hours into draft</button>
      <button className="secondary-button" onClick={() => decide("rejected")}>Reject</button>
      <button className="secondary-button" onClick={() => decide("dismissed")}>Dismiss</button></div>
    </>}
  </section>;
}
