import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Save, ArchiveRestore } from "lucide-react";
import Sidebar from "./components/Sidebar.jsx";

const views = {
  focus: "Focus", pomodoro: "Pomodoro", subjects: "Subjects", slides: "Slides",
  diary: "Study diary", settings: "Settings", presets: "Weekly presets", tools: "Tools Library",
};
const mobile = window.matchMedia("(max-width: 850px)");
function subscribe(callback) {
  mobile.addEventListener("change", callback);
  return () => mobile.removeEventListener("change", callback);
}

/** @brief Provide the persistent application shell and save-status feedback. */
export default function Layout({
  data,
  now,
  activePhase,
  hoursDone,
  view,
  onNavigate,
  onPhase,
  onCreate,
  onEdit,
  onDuplicate,
  onDelete,
  onTheme,
  onBackups,
  onSaveState,
  saving,
  children,
}) {
  const narrow = useSyncExternalStore(subscribe, () => mobile.matches);
  const title = useRef(null);
  const previous = useRef(view);
  useLayoutEffect(() => {
    document.title = views[view] + " · Study Orbit";
    if (previous.current !== view) {
      title.current.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      previous.current = view;
    }
  }, [view]);
  const sidebar = (
    <Sidebar
      data={data}
      now={now}
      activePhase={activePhase}
      hoursDone={hoursDone}
      view={view}
      onNavigate={onNavigate}
      onPhase={onPhase}
      onCreate={onCreate}
      onEdit={onEdit}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      onTheme={onTheme}
    />
  );
  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      {!narrow && sidebar}
      <main id="workspace" tabIndex={-1} className="main-area">
        <header className="main-header">
          <div>
            <span className="phase-context">{activePhase ? `Active phase · ${activePhase.name}` : "Study Orbit"}</span>
            <h1 tabIndex={-1} ref={title}>{views[view]}</h1>
          </div>
          {narrow && <a className="mobile-menu" href="#manage">Phases &amp; settings</a>}
          <div className="header-actions">
            <span role="status"
              className={`save-indicator ${saving === "error" ? "error" : ""}`}
            >
              {saving === "saving"
                ? "● Saving…"
                : saving === "draft"
                  ? "● Study log has unsaved changes"
                : saving === "error"
                  ? "● Save failed"
                  : "✓ Saved locally"}
            </span>
            <button className="secondary-button" onClick={onBackups}>
              <ArchiveRestore size={16} /> Backups
            </button>
            <button className="primary-button" onClick={onSaveState}>
              <Save size={16} /> Save State
            </button>
          </div>
        </header>
        {children}
      </main>
      {narrow && sidebar}
    </div>
  );
}
