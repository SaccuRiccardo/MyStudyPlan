import { isClass, learningTasks, lectureOccurrences } from "./lectures.js";
import { daysBetween } from "./priorityEngine.js";
import { blockKey, dateKey, parseDate, shiftDate } from "./time.js";
import { FEEDBACK, practicePrompt } from "./learningPolicy.js";

export const plusDays = (date, days) => dateKey(shiftDate(parseDate(date), days));
const latest = (...dates) => dates.filter(Boolean).sort().at(-1);
const earlier = (...dates) => dates.filter(Boolean).sort()[0];
const reviews = new Set(["retrieval", "consolidation", "problems", "cumulative", "exam"]);
const keyFor = (...parts) => "learn@" + JSON.stringify(parts);

// A blank observation carries no information. Feedback is a report, never a
// probability of mastery. A class-specific observation takes precedence over
// general course feedback. Phase IDs disambiguate duplicated meetings.
export function learningHistory(journal, asOf, phaseId) {
  const subjects = new Map(), units = new Map();
  function observe(map, id, entry) {
    const data = map.get(id) || {};
    if (entry.done) {
      data.lastStudy = entry.date;
      if (reviews.has(entry.activity)) data.lastPractice = entry.date;
      if (isClass(entry.activity)) data.attended = entry.date;
    }
    for (const [field, value] of Object.entries(entry.feedback || {})) {
      if (!Object.hasOwn(FEEDBACK, field)) continue;
      data[field] = value;
      data[field + "Date"] = entry.date;
      if (field === "recall") data.lastPractice = entry.date;
    }
    map.set(id, data);
  }
  for (const entry of Object.values(journal).filter(row => row.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? -1) - (b.start ?? -1) ||
      (a.updatedAt || "").localeCompare(b.updatedAt || "") || a.id.localeCompare(b.id))) {
    observe(subjects, entry.subjectId, entry);
    if (entry.phaseId === phaseId && entry.occurrenceId) observe(units, entry.occurrenceId, entry);
  }
  return { subjects, units };
}

function signals(data) {
  const weak = data.gap === "open" || data.understanding === "unclear" ||
    data.recall === "missed" || data.recall === "partial";
  const mixed = !weak && data.practice === "mixed" && data.recall === "recalled";
  const facts = [];
  if (data.gap === "open") facts.push("unresolved concepts reported on " + data.gapDate);
  if (data.understanding) facts.push("understanding rated " + data.understanding + " on " + data.understandingDate);
  if (data.recall) facts.push("retrieval on " + data.recallDate + " · " + FEEDBACK.recall[1][data.recall]);
  if (data.lastPractice) facts.push("last practice or attempt " + data.lastPractice);
  else if (data.lastStudy) facts.push("last completed activity " + data.lastStudy);
  return { weak, mixed, facts };
}

function dueInfo(subject, from, policy) {
  const deadlines = (subject.deadlines || []).filter(d => d.status === "open").sort((a, b) => a.date.localeCompare(b.date));
  const next = earlier(subject.examDate >= from && subject.examDate, deadlines.find(d => d.date >= from)?.date);
  return { deadlines, next, soon: next && daysBetween(from, next) <= policy.lookahead };
}

// Generate finite pieces of work. Only accepted ideas become learningTasks.
// Labels express a lexicographic decision, not a weighted score.
export const PRIORITIES = [
  "Required work", "Time-sensitive task or assessment with a gap",
  "Due practice or reported gap", "Class preparation or first recall",
  "Other practice", "Recent successful recall",
];

export function learningCandidates(phase, context) {
  const { from, until, asOf, minute, blocks, journal, policy, includeIdeas, days, issues } = context;
  const history = learningHistory(journal, asOf, phase.id);
  const meetings = lectureOccurrences(phase, context.calendar);
  const tasks = learningTasks(phase, meetings);
  const existing = new Set([...(phase.learningTasks || []), ...tasks].map(t => t.id));
  const accepted = new Map((phase.placements || []).map(p => [p.id, p]));
  const subjects = new Map(phase.subjects.map(s => [s.id, s]));
  const queue = [];
  function add(task, idea = false, hint = "") {
    if (accepted.has(task.id) || task.earliest > until || (idea && existing.has(task.id))) return;
    if (idea) existing.add(task.id);
    const subject = subjects.get(task.subjectId);
    const course = history.subjects.get(subject.id) || {};
    const unit = history.units.get(task.occurrenceId);
    const data = unit ? { ...unit, practice: unit.practice || course.practice } : course;
    const { weak, mixed, facts } = signals(data);
    const { next, soon } = dueInfo(subject, from, policy);
    const due = task.due || (["preparation", "labPrep"].includes(task.activity) ? task.unit?.date : null);
    const old = data.lastPractice && daysBetween(data.lastPractice, from) >= policy.gap;
    const recent = data.recall === "recalled" && !weak && !old;
    const assessment = earlier(due, soon && next);
    const priority = task.mandatory ? 0
      : (!idea && due) || (weak && soon) ? 1
      : weak || (old && reviews.has(task.activity)) || (task.activity === "retrieval" && task.preferred <= from) ? 2
      : ["preparation", "labPrep", "consolidation", "recording"].includes(task.activity) ? 3
      : recent ? 5 : 4;
    if (soon) facts.push((next === subject.examDate ? "exam " : "deadline ") + next);
    if (due) facts.push("due by " + due);
    if (mixed && task.activity === "problems") facts.push("mixed practice selected after checked recall");
    const prompt = practicePrompt(task.activity, mixed);
    const reason = [idea ? hint : task.reason, ...facts, prompt].filter(Boolean).join(" · ");
    queue.push({ task, idea, reason, priority, assessment, weak, last: data.lastPractice || data.lastStudy,
      need: weak ? 0 : data.understanding === "developing" ? 1 : recent ? 3 : 2 });
  }
  for (const task of tasks) add(task);
  if (!includeIdeas) return queue;

  // Latimier et al. (2021), doi:10.1007/s10648-020-09572-8 supports
  // spacing retrieval, without a universal expanding schedule. gap is chosen
  // by the user and measured from actual or proposed encounters, not a curve.
  for (const unit of meetings) {
    if (unit.mode === "skip" || unit.date > plusDays(until, 1)) continue;
    const { occurrenceId, subjectId, date, title } = unit;
    const subject = subjects.get(subjectId);
    if (subject.kind === "flexible") continue;
    const linked = tasks.filter(task => task.occurrenceId === occurrenceId);
    const watch = linked.find(task => task.activity === "recording");
    const slot = watch ? accepted.get(watch.id) : { date, start: unit.start };
    const seen = history.units.get(occurrenceId);
    const attended = seen?.attended || (slot && slot.date <= asOf &&
      blocks[blockKey(phase.id, parseDate(slot.date), watch ? "task@" + watch.id : "class@" + occurrenceId)]?.done && slot.date);
    const passed = slot && (slot.date < asOf || (slot.date === asOf &&
      slot.start + (watch?.minutes ?? unit.end - unit.start) <= minute));
    if (passed && !attended && !seen?.lastPractice) continue;
    const base = { subjectId, occurrenceId, unit, mandatory: false, dependencies: [] };
    const intro = unit.activity === "lab" ? "labPrep" : "preparation";
    if (policy.preview && !watch && !attended && date >= from &&
        (date !== asOf || unit.start > minute) && !linked.some(t => ["preparation", "labPrep"].includes(t.activity))) {
      add({ ...base, activity: intro, title, id: keyFor(occurrenceId, "before"),
        earliest: plusDays(date, -1), preferred: date, due: date, minutes: policy.preview },
      true, "Before " + title + " on " + date);
    }
    if (date > until) continue;
    const encounter = attended || slot?.date || date;
    const basis = attended ? (watch ? "Viewing" : "Attendance") + " marked complete on " + attended
      : "After " + (watch ? "viewing" : "the scheduled class on " + date) + ", if completed";
    const initial = linked.find(t => t.activity === "consolidation");
    const userReviews = linked.filter(t => t.activity === "retrieval");
    const recorded = seen?.lastPractice;
    let previous = initial?.id || watch?.id;
    let anchor = latest(encounter, recorded, accepted.get(previous)?.date);
    if (policy.check && !initial && !recorded && !userReviews.length) {
      previous = keyFor(occurrenceId, "check");
      add({ ...base, activity: "consolidation", id: previous, title, earliest: encounter,
        preferred: encounter, minutes: policy.check, dependencies: watch ? [watch.id] : [] }, true, basis);
    }
    // A user-authored sequence controls this unit. Do not prescribe a second one.
    if (userReviews.some(t => !t.id.startsWith("learn@"))) continue;
    for (let i = 0; i < policy.repeats; i++) {
      const id = keyFor(occurrenceId, "review", i);
      const placed = accepted.get(id);
      if (placed) {
        previous = id;
        anchor = latest(anchor, placed.date);
        continue;
      }
      const preferred = plusDays(anchor, policy.gap);
      if (preferred > until) break;
      add({ ...base, activity: "retrieval", id, title, earliest: preferred, preferred,
        minutes: policy.practice, dependencies: previous ? [previous] : [], spacingDays: policy.gap },
      true, basis + " · spaced recall " + (i + 1) + " with your " + policy.gap + "-day gap");
      previous = id;
      anchor = preferred;
    }
  }

  for (const subject of phase.subjects) {
    const { id: subjectId, examDate, name } = subject;
    if (subject.kind === "flexible") continue;
    const data = history.subjects.get(subjectId) || {};
    const { deadlines } = dueInfo(subject, from, policy);
    const base = { subjectId, mandatory: false, dependencies: [], earliest: from, preferred: from, minutes: policy.practice };
    if (examDate > from && plusDays(examDate, -policy.lookahead) <= until) {
      const first = latest(from, plusDays(examDate, -policy.lookahead));
      add({ ...base, activity: "exam", title: name + " exam", earliest: first, preferred: first,
        id: keyFor(subjectId, "exam", examDate), due: plusDays(examDate, -1) }, true, "Exam on " + examDate);
    }
    // requiredHours is remaining work, entered by the user. Credit eligible
    // future subject sessions once, earliest deadline first. Never credit class time.
    let credited = 0;
    for (const item of deadlines) {
      if (item.date < from) {
        issues.push(name + " · " + item.name + " due " + item.date + " has passed. Review the open deadline.");
        continue;
      }
      if (plusDays(item.date, -policy.lookahead) > until) continue;
      // A released project task remains in the queue. Do not generate a
      // second copy of the same requirement. Failed placement remains visible.
      const pending = tasks.filter(t => t.subjectId === subjectId && t.activity === "project" && t.mandatory &&
        !accepted.has(t.id) && t.due && t.due <= item.date && t.due >= from && t.earliest <= until)
        .reduce((sum, t) => sum + t.minutes, 0);
      const available = days.filter(d => d.date <= item.date)
        .reduce((sum, d) => sum + (d.credit.get(subjectId) || 0), pending);
      const required = (item.requiredHours || 0) * 60;
      const used = Math.min(required, Math.max(0, available - credited));
      credited += used;
      let left = required ? required - used : policy.practice;
      let part = 0;
      const first = latest(from, plusDays(item.date, -policy.lookahead));
      const prefix = [subjectId, "project", item.id, item.date];
      // Bound work even on imported, implausibly large hour values.
      const maxParts = Math.min(512, Math.ceil(days.length * policy.studyMinutes / policy.practice) + 1);
      const limit = maxParts + existing.size;
      let generated = 0;
      while (left && part < limit && generated < maxParts) {
        const id = keyFor(...prefix, part++);
        if (existing.has(id)) {
          if (!required) break;
          continue;
        }
        const minutes = Math.min(left, policy.practice);
        add({ ...base, id, title: item.name, activity: "project", mandatory: required > 0,
          earliest: first, preferred: first, due: item.date, minutes }, true,
        item.name + " due " + item.date + (required ? " · " + required + " min required" : ""));
        left -= minutes;
        generated++;
      }
      if (left && required) {
        issues.push(name + " · " + left + " more project minutes need a longer planning range.");
        context.overflow += left;
      }
    }

    // One cross-topic or problem session per observed learning episode. No
    // invented knowledge state for an untouched subject without a goal.
    const last = data.lastPractice || data.lastStudy;
    if (!last && !data.gap && !data.understanding && !phase.targetHours?.[subjectId]) continue;
    const coversTopic = task => task.subjectId === subjectId && task.occurrenceId &&
      ["retrieval", "consolidation"].includes(task.activity);
    if (!data.practice && (queue.some(row => coversTopic(row.task)) ||
        tasks.some(task => coversTopic(task) && accepted.get(task.id)?.date >= from))) continue;
    const first = data.lastPractice ? latest(from, plusDays(data.lastPractice, policy.gap)) : from;
    if (first > until) continue;
    const problems = data.practice || meetings.some(m => m.subjectId === subjectId && m.activity === "exercise" && m.mode !== "skip");
    const activity = problems ? "problems" : "cumulative";
    add({ ...base, activity, earliest: first, preferred: first, title: name,
      id: keyFor(subjectId, activity, last || data.gapDate || data.understandingDate || "goal") }, true,
    last ? "Revisit earlier course material" : "Check the starting point for " + name);
  }
  return queue;
}
