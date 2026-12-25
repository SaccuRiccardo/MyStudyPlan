import { useDialog } from "../hooks/useDialog.js";
import { X, Timer } from "lucide-react";
import { useEffect, useRef } from "react";
import { formatCount, HANDOFF_MINUTES } from "../lib/time.js";

/** @brief Autosave the subject handoff note while allowing the user to dismiss planning. */
export default function NextStepModal({
  editor,
  subjectName,
  text,
  onChange,
  onCommit,
  onDiary,
  onClose,
  now,
}) {
  const inputRef = useRef(null);
  useEffect(() => {
    if (editor) inputRef.current?.focus();
  }, [editor?.subjectId, editor?.token]);

  const dialogRef = useRef(null);
  useDialog(dialogRef, onClose);
  if (!editor) return null;
  const auto = editor.source === "auto";
  const end = editor.end ? new Date(editor.end) : null;
  const countdown =
    auto && end
      ? formatCount(end.getTime() + HANDOFF_MINUTES * 60000 - now)
      : null;
  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="dialog handoff-dialog"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="handoffTitle"
      >
        <div className="dialog-top">
          <h2 id="handoffTitle">{subjectName}</h2>
          <button className="close-button" aria-label="Close" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        <div className="handoff-heading">
          <label className="editor-label" htmlFor="nextStepContent">Next step</label>
          {auto && (
            <span className="handoff-countdown" role="timer" aria-label="Planning time left">
              <Timer size={15} />
              {countdown?.slice(3)}
            </span>
          )}
        </div>
        <textarea
          id="nextStepContent"
          ref={inputRef}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onCommit}
          placeholder="Finish exercise 4"
          rows={4}
        />
        <div className="dialog-bottom">
          <span>Autosaves locally.{auto && " Keep editing after the timer ends."}</span>
          <div className="header-actions">
            <button className="secondary-button" onClick={onDiary}>Open study log</button>
            <button className="primary-button" onClick={onClose}>Done</button>
          </div>
        </div>
      </section>
    </div>
  );
}
