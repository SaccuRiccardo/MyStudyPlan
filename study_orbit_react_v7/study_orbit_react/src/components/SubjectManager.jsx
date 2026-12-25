import { memo, useRef, useState } from "react";
import { SUBJECT_COLORS, TIERS, priorityLabel, uid } from "../lib/planner.js";

/** @brief Edit the shared library even when no phase exists yet. */
function SubjectManager({ subjects, onSave, onDelete, onOpenDiary, onOpenSlides }) {
  const nameInput = useRef(null);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [tier, setTier] = useState("A");
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState("");
  /** @brief Validate a library entry before updating its shared identity. */
  function submit(event) {
    event.preventDefault();
    if (!name.trim()) return setError("Enter a subject name.");
    if (
      subjects.some(
        (subject) =>
          subject.id !== editing &&
          subject.name.toLowerCase() === name.trim().toLowerCase(),
      )
    )
      return setError("That subject already exists.");
    if (onSave({
      ...subjects.find((subject) => subject.id === editing),
      id: editing || uid(),
      name: name.trim(),
      tier,
      color:
        subjects.find((subject) => subject.id === editing)?.color ||
        SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length],
    }) === false) return;
    setEditing(null);
    setName("");
    setTier("A");
    setError("");
  }
  return (
    <section className="panel section-panel subject-library">
      <p className="card-desc">Names are shared. Priorities and hours can vary by phase.</p>
      <form className="add-subject" onSubmit={submit}>
        <label>
          Subject name
          <input
            ref={nameInput}
            value={name}
            maxLength={75}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Default priority
          <select
            value={tier}
            onChange={(event) => setTier(event.target.value)}
          >
            {TIERS.map((value) => (
              <option key={value} value={value}>
                {priorityLabel(value)}
              </option>
            ))}
          </select>
        </label>
        <button className="primary-button" type="submit">
          {editing ? "Save subject" : "Add subject"}
        </button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setName("");
            }}
          >
            Cancel
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      {subjects.map((subject) => (
        <div className="subject-editor" key={subject.id}>
          <strong><i style={{ background: subject.color }} />{subject.name}</strong>
          <small>Priority {priorityLabel(subject.tier)}</small>
          <button className="secondary-button" onClick={() => onOpenDiary(subject.id)}>Diary</button>
          <button className="secondary-button" onClick={() => onOpenSlides(subject.id)}>Slides</button>
          <details className="subject-actions">
            <summary aria-label={`Manage ${subject.name}`}>Manage</summary>
            <button
              className="secondary-button"
              aria-label={`Edit subject ${subject.name}`}
              onClick={() => {
                setEditing(subject.id);
                setError("");
                nameInput.current.focus();
                setName(subject.name);
                setTier(subject.tier);
              }}
            >
              Edit
            </button>
            <button
              className="secondary-button danger-button"
              aria-label={`Delete subject ${subject.name}`}
              onClick={() => setDeleting(subject.id)}
            >
              Delete
            </button>
            {deleting === subject.id && (
              <div className="inline-confirm" role="alert">
                <span>
                  Remove this course from all phases, including fixed sessions and
                  its next-step note? Saved study diary entries will remain in the diary.
                </span>
                <button
                  className="secondary-button danger-button"
                  onClick={() => {
                    onDelete(subject.id);
                    setDeleting(null);
                    if (editing === subject.id) {
                      setEditing(null);
                      setName("");
                    }
                  }}
                >
                  Delete everywhere
                </button>
                <button
                  className="secondary-button"
                  onClick={() => setDeleting(null)}
                >
                  Cancel deletion
                </button>
              </div>
            )}
          </details>
        </div>
      ))}
    </section>
  );
}

export default memo(SubjectManager);
