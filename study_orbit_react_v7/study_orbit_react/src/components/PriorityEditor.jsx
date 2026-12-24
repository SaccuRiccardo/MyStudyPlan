import { Plus, Trash2 } from "lucide-react";
import { uid } from "../lib/planner.js";
import { daysBetween, effortOf, priorityOf } from "../lib/priorityEngine.js";
import "../priorityEditor.css";

function DeadlineRow({ item, label, asOf, edit, remove }) {
  const overdue = item.status === "open" && daysBetween(asOf, item.date) < 0;
  return (
    <div className="priority-deadline" role="group" aria-label={label}>
      <label>
        Deadline
        <input
          aria-label={`Deadline name for ${label}`}
          placeholder="Project submission"
          value={item.name}
          onChange={(e) => edit({ name: e.target.value })}
          required
        />
      </label>
      <label>
        {overdue ? <strong className="priority-warning">Overdue</strong> : "Due date"}
        <input
          aria-label={`Due date for ${label}`}
          type="date"
          value={item.date}
          onChange={(e) => edit({ date: e.target.value })}
          required
        />
      </label>
      <label>
        Importance
        <select
          aria-label={`Importance for ${label}`}
          value={item.importance}
          onChange={(e) => edit({ importance: e.target.value })}
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
        </select>
      </label>
      <label>
        Hours still needed
        <input
          aria-label={`Hours still needed for ${label}`}
          type="number"
          min="0"
          step="0.5"
          placeholder="Optional"
          value={item.requiredHours ?? ""}
          disabled={item.status !== "open"}
          onChange={(e) => edit({
            requiredHours: e.target.value === "" ? undefined : Number(e.target.value),
          })}
        />
      </label>
      <label>
        Status
        <select
          aria-label={`Deadline status for ${label}`}
          value={item.status}
          onChange={(e) => edit({ status: e.target.value })}
        >
          <option value="open">Open</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
      <button
        type="button"
        className="icon-button"
        aria-label={`Remove deadline for ${label}`}
        onClick={remove}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function SubjectPriority({ subject, asOf, change }) {
  const { name, deadlines = [], studyStatus = "active" } = subject;
  const { base, urgency, boost, score, eligible, overdue } = priorityOf(subject, asOf);
  const patch = (fields) => change((current) => Object.assign(current, fields));
  const addDeadline = () => {
    const item = { id: uid(), name: "", date: "", importance: "normal", status: "open" };
    change((current) => {
      current.deadlines ??= [];
      current.deadlines.push(item);
    });
  };
  return (
    <section className="priority-subject" aria-label={`${name} planning priorities`}>
      <div className="priority-heading">
        <span className="subject-swatch" style={{ background: subject.color }} />
        <strong>{name}</strong>
        <output aria-label={`Priority for ${name}`}>
          {eligible ? `Priority ${score.toFixed(2)}` : "No new sessions"}
        </output>
      </div>
      <div className="priority-fields">
        <label>
          Effort · {effortOf(subject)} / 10
          <input
            type="range"
            aria-label={`Effort for ${name}`}
            min="1"
            max="10"
            value={effortOf(subject)}
            onChange={(e) => patch({ effort: Number(e.target.value) })}
          />
        </label>
        <label>
          Exam date (optional)
          <input
            type="date"
            aria-label={`Exam date for ${name}`}
            value={subject.examDate ?? ""}
            onChange={(e) => patch({ examDate: e.target.value })}
          />
        </label>
        <label>
          Study status
          <select
            aria-label={`Study status for ${name}`}
            value={studyStatus}
            onChange={(e) => patch({ studyStatus: e.target.value })}
          >
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="completed">Completed</option>
            <option value="excluded">Excluded</option>
          </select>
        </label>
        <button
          type="button"
          className="small-add"
          aria-label={`Add deadline for ${name}`}
          onClick={addDeadline}
        >
          <Plus size={15} aria-hidden="true" /> Add deadline
        </button>
      </div>
      <details open={!eligible}>
        <summary>Priority factors</summary>
        <p>Effort sets the base. The exam bonus doubles every 10 days as the exam approaches. Open deadlines add up to 2 points based on importance and proximity.</p>
        <p className="priority-breakdown">
          {eligible
            ? `Base ${base.toFixed(2)} + exam ${urgency.toFixed(2)} + deadlines ${boost.toFixed(2)}`
            : studyStatus === "active"
              ? "Exam date reached. Set a new date, allow continued study or mark the subject completed."
              : "Only active subjects receive suggested study time."}
        </p>
        <button type="button" className="secondary-button" onClick={() => change(current => {
          delete current.effort;
          for (const item of current.deadlines ?? []) item.importance = "normal";
        })}>Reset effort and deadline importance</button>
      </details>
      {subject.examDate && (
        <label className="priority-continue">
          <input
            type="checkbox"
            checked={subject.continueAfterExam === true}
            onChange={(e) => patch({ continueAfterExam: e.target.checked })}
          />
          Allow study on and after the exam date
        </label>
      )}
      {deadlines.map((item, index) => (
        <DeadlineRow
          key={item.id}
          item={item}
          label={`${name}, deadline ${index + 1}`}
          asOf={asOf}
          edit={(fields) => change((current) => {
            Object.assign(current.deadlines.find((d) => d.id === item.id), fields);
          })}
          remove={() => change((current) => {
            current.deadlines = current.deadlines.filter((d) => d.id !== item.id);
          })}
        />
      ))}
      {deadlines.length > 0 && (
        <p>Enter remaining nominal hours in half-hour steps. Coverage includes planning and breaks. Update remaining work yourself after studying.</p>
      )}
      {overdue && (
        <p className="priority-warning">
          Overdue deadlines keep their full boost until you change the date or status.
        </p>
      )}
    </section>
  );
}

export default function PriorityEditor({ draft, update, asOf }) {
  return (
    <div className="priority-editor">
      <p>
        Rate a typical session from 1 (light) to 10 (demanding).
        Priorities reflect upcoming exams and open deadlines as of {asOf}.
      </p>
      {draft.subjects.map((subject) => (
        <SubjectPriority
          key={subject.id}
          subject={subject}
          asOf={asOf}
          change={(edit) => update((phase) => {
            edit(phase.subjects.find((s) => s.id === subject.id));
          })}
        />
      ))}
    </div>
  );
}
