import { useState } from "react";
import { uid } from "../lib/planner.js";
import { dateKey, formatSlotTime, parseDate, shiftDate } from "../lib/time.js";
import { ACTIVITIES, CLASS_TYPES, STUDY_TYPES, lectureDates, lectureError, lectureOccurrences, learningTasks } from "../lib/lectures.js";
import { proposeTasks, taskStatus } from "../lib/learningPlan.js";
import { createDatedSchedule } from "../lib/datedSchedule.js";

const timeLabel = slot => formatSlotTime(slot.start) + "–" + formatSlotTime(slot.end);
const attendance = { live: "Attend live", recording: "Watch recording", skip: "Skip optional meeting" };

function Choice({ label, value, options, change, disabled }) {
  return <label>{label}<select aria-label={label} disabled={disabled} value={value} onChange={event => change(event.target.value)}>
    {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}

function Field({ label, value, type = "text", change, ...props }) {
  return <label>{label}<input type={type} value={value ?? ""} {...props} onChange={event =>
    change(type === "number" && event.target.value ? Number(event.target.value) : event.target.value)} /></label>;
}

function Timing({ row, patch, prefix = "" }) {
  return <>
    <Field type="date" label={prefix + "Meeting date"} value={row.date} change={date => patch({ date })} />
    {["start", "end"].map(key => <Field key={key} type="time" label={prefix + (key === "start" ? "Starts" : "Ends")}
      value={Number.isInteger(row[key]) ? formatSlotTime(row[key]) : ""}
      change={time => patch({ [key]: time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null })} />)}
    <Choice label={prefix + "Attendance"} options={attendance} value={row.mode} change={mode => patch({ mode })} />
  </>;
}

function CommonFields({ item, subjects, patch, recorded }) {
  return <>
    <Field label="Title" value={item.title} change={title => patch({ title })} />
    <Choice label="Course" disabled={recorded} options={subjects} value={item.subjectId}
      change={subjectId => patch({ subjectId, occurrenceId: undefined })} />
    <label className="academic-check"><input type="checkbox" checked={item.mandatory}
      onChange={event => patch({ mandatory: event.target.checked })} />Mandatory</label>
  </>;
}

function MeetingEditor({ row, subjects, patch, remove, recorded }) {
  const dates = lectureDates(row);
  const changes = row.changes || [];
  const free = dates.find(date => !changes.some(change => change.original === date));
  return <details open className="lecture-row">
    <summary>{row.title} · {subjects[row.subjectId]} · {row.date} · {attendance[row.mode]}</summary>
    <div className="academic-fields">
      <CommonFields recorded={recorded} item={row} subjects={subjects} patch={patch} />
      <Choice label="Class type" options={CLASS_TYPES} value={row.activity} change={activity => patch({ activity })} />
      <Timing row={row} patch={patch} />
      <label className="academic-check"><input type="checkbox" checked={row.weekly}
        onChange={event => patch({ weekly: event.target.checked, until: row.until || row.date })} />Repeat weekly</label>
      {row.weekly && <Field type="date" label="Repeat through" min={row.date} value={row.until} change={until => patch({ until })} />}
      <Field label="Travel before (min)" type="number" min="0" value={row.before} change={before => patch({ before })} />
      <Field label="Transition after (min)" type="number" min="0" value={row.after} change={after => patch({ after })} />
      <Field label="Recording length (min)" placeholder="Use meeting length" type="number" min="1"
        value={row.recordingMinutes} change={minutes => patch({ recordingMinutes: minutes || undefined })} />
    </div>
    {changes.map((change, index) => {
      const revise = data => patch({ changes: changes.map((item, i) => index === i ? { ...item, ...data } : item) });
      return <fieldset className="academic-fields" key={index}>
        <legend>Meeting change</legend>
        <Choice label="Original meeting" value={change.original} options={Object.fromEntries(dates.map(date => [date, date]))}
          change={original => revise({ original, date: original })} />
        <label className="academic-check"><input type="checkbox" checked={change.cancelled}
          onChange={event => revise({ cancelled: event.target.checked })} />Cancelled</label>
        {!change.cancelled && <Timing row={change} patch={revise} prefix="Revised " />}
        <button className="subtle-button" onClick={() => patch({ changes: changes.filter(item => item !== change) })}>Undo change</button>
      </fieldset>;
    })}
    <div className="academic-actions">
      <button className="secondary-button" disabled={!free} onClick={() => patch({ changes: [...changes, {
        original: free, date: free, start: row.start, end: row.end, mode: row.mode, cancelled: false,
      }] })}>Change or cancel a meeting</button>
      <button className="subtle-button" onClick={remove}>Remove class</button>
    </div>
  </details>;
}

function TaskEditor({ task, phase, subjects, patch, remove, recorded }) {
  const meetings = lectureOccurrences(phase).filter(unit => unit.subjectId === task.subjectId);
  const choices = Object.fromEntries(meetings.map(unit =>
    [unit.occurrenceId, unit.title + " · " + unit.date + " · " + timeLabel(unit)]));
  if (task.occurrenceId && !choices[task.occurrenceId]) choices[task.occurrenceId] = "Meeting unavailable";
  return <details open className="lecture-row">
    <summary>{task.title} · {subjects[task.subjectId]} · {task.minutes} min</summary>
    <div className="academic-fields">
      <CommonFields recorded={recorded} item={task} subjects={subjects} patch={patch} />
      <Choice label="Learning activity" options={STUDY_TYPES} value={task.activity} change={activity => patch({ activity })} />
      <Choice label="Linked meeting" options={{ "": "Standalone learning unit", ...choices }}
        value={task.occurrenceId || ""} change={occurrenceId => patch({ occurrenceId })} />
      <Field label="Duration (min)" type="number" min="1" value={task.minutes} change={minutes => patch({ minutes })} />
      <Field label="Earliest date" type="date" value={task.earliest} change={earliest => patch({ earliest })} />
      <Field label="Preferred date" type="date" value={task.preferred} change={preferred => patch({ preferred })} />
      <Field label="Due date (optional)" type="date" value={task.due} change={due => patch({ due })} />
      <Field label="Priority explanation" value={task.reason} change={reason => patch({ reason })} />
    </div>
    {phase.learningTasks.length > 1 && <fieldset className="academic-fields">
      <legend>Prerequisites</legend>
      {phase.learningTasks.filter(item => item.id !== task.id).map(item =>
        <label className="academic-check" key={item.id}><input type="checkbox" checked={task.dependencies.includes(item.id)}
          onChange={event => patch({ dependencies: event.target.checked ? [...task.dependencies, item.id]
            : task.dependencies.filter(id => id !== item.id) })} />{item.title}</label>)}
    </fieldset>}
    <button className="subtle-button" onClick={remove}>Remove task</button>
  </details>;
}

export default function LecturePlanner({ phase, update, calendar, blocks, date }) {
  const [from, setFrom] = useState(phase.period?.from || date);
  const [until, setUntil] = useState(phase.period?.until || dateKey(shiftDate(parseDate(date), 27)));
  const [review, setReview] = useState(null);
  const subjects = Object.fromEntries(phase.subjects.map(item => [item.id, item.name]));
  const subjectId = phase.subjects[0]?.id;
  const issue = lectureError(phase);
  const logged = Object.keys(blocks).filter(key => key.startsWith(phase.id + ":"));
  const tasks = issue ? [] : learningTasks(phase);
  const schedule = !issue && createDatedSchedule(phase, calendar);
  const current = review?.phase === phase && review.from === from && review.until === until ? review : null;
  function edit(group, id, patch) {
    update(draft => {
      const item = draft[group].find(row => row.id === id);
      Object.assign(item, patch);
      if (group === "lectures" && ("weekly" in patch || "date" in patch || "until" in patch)) {
        const dates = new Set(lectureDates(item));
        draft.placements = (draft.placements || []).filter(row =>
          !row.id.startsWith("watch@" + id + "@") || dates.has(row.id.slice(-10)));
      }
    });
  }
  function remove(group, id) {
    update(draft => {
      draft[group] = draft[group].filter(item => item.id !== id);
      if (group === "learningTasks") {
        for (const task of draft.learningTasks) task.dependencies = task.dependencies.filter(dep => dep !== id);
      }
      draft.placements = (draft.placements || []).filter(item =>
        group === "lectures" ? !item.id.startsWith("watch@" + id + "@") : item.id !== id);
    });
  }
  return <section className="lecture-planner academic-section">
    <h3>Classes and learning tasks</h3>
    <p>Enter classes separately from study availability. Travel reserves time without adding academic hours. For a recording, choose Watch recording and review a viewing time below.</p>
    {(phase.lectures || []).map(row => <MeetingEditor key={row.id} row={row} subjects={subjects}
      recorded={logged.some(key => key.includes(":class@" + row.id + "@") || key.includes(":task@watch@" + row.id + "@"))}
      patch={patch => edit("lectures", row.id, patch)} remove={() => remove("lectures", row.id)} />)}
    <button disabled={!subjectId} className="secondary-button" onClick={() => {
      const id = uid();
      update(draft => { (draft.lectures ??= []).push({ id, subjectId, title: "Lecture", activity: "lecture",
        date: from, weekly: false, start: 540, end: 600, before: 0, after: 0, mandatory: true, mode: "live" }); });
    }}>Add class</button>
    {(phase.learningTasks || []).map(task => <TaskEditor key={task.id} task={task} subjects={subjects} phase={phase}
      recorded={logged.some(key => key.endsWith(":task@" + task.id))}
      patch={patch => edit("learningTasks", task.id, patch)} remove={() => remove("learningTasks", task.id)} />)}
    <button disabled={!subjectId} className="secondary-button" onClick={() => {
      const id = uid();
      update(draft => { (draft.learningTasks ??= []).push({ id, subjectId, title: "Learning unit", activity: "preparation",
        earliest: from, preferred: from, minutes: 30, dependencies: [], mandatory: false, reason: "Prepare for the linked class" }); });
    }}>Add learning task</button>
    <details className="lecture-row">
      <summary>Activity effort estimates</summary>
      <p>Leave a rating blank to use the subject’s effort. Estimates use the same 1–10 scale as subject priorities.</p>
      <div className="academic-fields">
        {Object.entries(ACTIVITIES).map(([key, name]) => <Field key={key} type="number" min="1" max="10"
          label={name} value={phase.activityEffort?.[key]} change={value => update(draft => {
            draft.activityEffort ??= {};
            if (value === "") delete draft.activityEffort[key];
            else draft.activityEffort[key] = value;
          })} />)}
      </div>
    </details>
    <p className="card-desc">Times, durations and the four-week search range are editable engineering defaults. Tasks follow prerequisites and due dates, then mandatory status. Ties in distance from the preferred date favour lighter days.</p>
    {issue && <p role="alert" className="academic-warning">{issue}</p>}
    {!!tasks.length && <>
      <h4>Recording and task schedule</h4>
      {tasks.map(task => {
        const placement = phase.placements?.find(item => item.id === task.id);
        const status = taskStatus(phase, task, blocks, schedule);
        const reviseTime = patch => update(draft => {
          Object.assign(draft.placements.find(row => row.id === task.id), patch);
        });
        return <div key={task.id} className="lecture-row">{task.title} · {ACTIVITIES[task.activity]} · {status}
          {placement && <> · {placement.date} {formatSlotTime(placement.start)}
            {status !== "Complete" && <div className="academic-fields">
              <Field type="date" label="Scheduled date" value={placement.date} change={date => {
                if (date) reviseTime({ date });
              }} />
              <Field type="time" label="Scheduled start" value={formatSlotTime(placement.start)} change={time => {
                if (time) reviseTime({ start: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) });
              }} />
              <button className="subtle-button" onClick={() => update(draft => {
                draft.placements = draft.placements.filter(item => item.id !== task.id);
              })}>Release time</button>
            </div>}</>}
        </div>;
      })}
      <div className="academic-fields">
        <Field type="date" label="Search from" value={from} change={setFrom} />
        <Field type="date" label="Search through" value={until} change={setUntil} />
        <button className="secondary-button" onClick={() => {
          try { setReview({ phase, from, until, ...proposeTasks(phase, calendar, from, until) }); }
          catch (error) { setReview({ phase, from, until, additions: [], issues: [error.message] }); }
        }}>Suggest task times</button>
      </div>
      {current && <div className="lecture-row">
        <h4>Proposed times</h4>
        {current.additions.map(({ task, date, start }) => <p key={task.id}>
          {task.title} · {date} · {timeLabel({ start, end: start + task.minutes })} · {task.reason}
        </p>)}
        {current.issues.map((message, index) => <p className="academic-warning" key={index}>{message}</p>)}
        {!current.additions.length && !current.issues.length && <p>All active tasks have times.</p>}
        {!!current.additions.length && <button className="primary-button" onClick={() => update(draft => {
          draft.placements = current.placements;
        })}>Accept times into draft</button>}
      </div>}
    </>}
  </section>;
}
