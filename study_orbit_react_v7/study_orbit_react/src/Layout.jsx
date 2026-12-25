import { useLayoutEffect, useRef, useState } from "react";
import {
  Orbit, CalendarDays, Timer, Presentation, BookOpen, Library, SlidersHorizontal,
  Headphones, Settings, Wrench, Sun, Moon, Monitor, Ellipsis, CalendarCheck,
} from "lucide-react";
import { useNarrow } from "./hooks/useNarrow.js";
import { displayDate, formatClock } from "./lib/time.js";

const sections = [
  ["focus", "Today", CalendarCheck],
  ["calendar", "Calendar", CalendarDays],
  ["pomodoro", "Pomodoro", Timer],
  ["diary", "Study diary", BookOpen],
  ["slides", "Slides", Presentation],
  ["music", "Focus music", Headphones],
  ["subjects", "Subjects", Library],
  ["planning", "Planning", SlidersHorizontal],
  ["tools", "Tools Library", Wrench],
  ["settings", "Settings", Settings],
];
const titles = {
  ...Object.fromEntries(sections.map(([id, label]) => [id, label])),
  academic: "Academic Calendar", presets: "Weekly presets",
};

function Navigation({ view, onNavigate }) {
  const narrow = useNarrow();
  const [expanded, setExpanded] = useState(false);
  const more = useRef(null);
  const current = ["academic", "presets"].includes(view) ? "planning" : view;
  function link([id, label, Icon]) {
    return <button key={id} type="button" className={current === id ? "active" : ""}
      aria-current={current === id ? (id === view ? "page" : "location") : undefined}
      onClick={() => {
        if (onNavigate(id) !== false) {
          if (id === view && expanded) more.current?.focus();
          setExpanded(false);
        }
      }}>
      <Icon size={18} aria-hidden="true" />{narrow && id === "diary" ? "Diary" : label}
    </button>;
  }
  return <nav className="orbit-nav" aria-label="Workspace sections" onKeyDown={e => {
    if (e.key === "Escape" && expanded) {
      setExpanded(false);
      more.current?.focus();
    }
  }}>
    {sections.slice(0, 4).map(link)}
    {narrow && <button ref={more} type="button" aria-expanded={expanded} aria-controls="more-sections"
      onClick={() => setExpanded(!expanded)}><Ellipsis size={18} />More</button>}
    <div id="more-sections" hidden={narrow && !expanded}>{sections.slice(4).map(link)}</div>
  </nav>;
}

export default function Layout({ data, now, activePhase, view, onNavigate, onTheme, saving, children }) {
  const title = useRef(null);
  const previous = useRef(view);
  useLayoutEffect(() => {
    document.title = titles[view] + " · Study Orbit";
    if (previous.current !== view) {
      title.current.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      previous.current = view;
    }
  }, [view]);
  return (
    <div className="orbit-shell">
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      <aside className="orbit-rail">
        <div className="brand"><div className="brand-icon"><Orbit size={23} /></div>
          <div>Study <span>Orbit</span></div>
        </div>
        <Navigation view={view} onNavigate={onNavigate} />
      </aside>
      <main id="workspace" tabIndex={-1} className={`orbit-page view-${view}`}>
        <header className="orbit-heading">
          <div>
            <h1 tabIndex={-1} ref={title}>{titles[view]}</h1>
            {activePhase && <span className="phase-context" title="Active phase"><span className="sr-only">Active phase · </span>{activePhase.name}</span>}
          </div>
          <span role="status" className={`save-indicator ${saving === "error" ? "error" : ""}`}>
            {saving === "saving" ? "Saving…" : saving === "draft" ? "Unsaved study log"
              : saving === "calendar" ? "Unsaved calendar"
              : saving === "error" ? "Save failed" : "✓ Saved locally"}
          </span>
        </header>
        {view === "focus" && <p className="local-date">{displayDate(now)} · {formatClock(now).slice(0, 5)}</p>}
        {view === "settings" && <div className="utility-row">
          <button className="secondary-button" onClick={onTheme}>
            {data.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            {data.theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
          <button className="secondary-button" onClick={() => document.fullscreenElement
            ? document.exitFullscreen() : document.documentElement.requestFullscreen()}>
            <Monitor size={16} /> Toggle fullscreen
          </button>
        </div>}
        {children}
      </main>
    </div>
  );
}
