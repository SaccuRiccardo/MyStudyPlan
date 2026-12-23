# Plan a semester around your actual week

1. Choose **Create preset** under **Weekly presets**. Start with an empty week or
   use one of the editable starting points.
2. Name the week and add study windows on the days that suit you. Add separate
   windows to leave breaks. Use **+1 day** for sessions after midnight that belong
   to the previous study day.
3. Add **Unavailable / university** windows for lectures, labs, commuting or other
   commitments. Overlapping study windows count once; unavailable time is subtracted.
   No subjects are stored in this template. Notes describe your preferences;
   use the actual windows to enforce time constraints.
4. Save it, then choose **Build semester phase**. Select your courses and priorities.
5. **Suggest hours by priority** distributes available time using your chosen study effort, or
   enter each course's hours yourself. These hours are goals, not a required total.
6. Continue to build your own timetable using **Add time slot**, or explicitly choose
   **Fill timetable** for suggestions. Continue never generates or replaces sessions. If 55 hours are wanted
   but only 42 are available, Fill prioritises required work and shares the remaining
   time across goals, preserving the 55-hour request for comparison. It does not
   silently invent evening sessions or force you to reduce the numbers.
7. Edit sessions, then **Lock** any course/time allocation you want to keep. Review shows scheduled versus wanted
   hours per subject. Shortfalls are warnings: you may save a useful partial plan.
   Invalid times, overlapping sessions, or sessions conflicting with unavailable
   time remain errors.

## When university hours change

Edit the active phase, go to **Availability**, change the blocked periods, then use
**Fill timetable** in **Timetable**. You can also copy in an updated saved
preset. Locked sessions stay in place; conflicts with a new constraint must be
resolved explicitly. Fill can replace unlocked suggestions. Unlock a session before editing its course or times.
Unchanged sessions keep their IDs and completion; genuinely changed sessions get
new IDs so old completion is not transferred to unrelated work.

A phase keeps an independent copy of its week. Editing or deleting a saved preset
never silently changes an existing semester. Choose the updated preset explicitly
inside a phase to adopt it. The builder also offers **Save a copy as preset** so a
week designed during phase creation can be reused later.

Presets are included in autosave, portable JSON export/import and local snapshots.
Old state without presets loads with an empty preset library. Existing phase
schedules remain unchanged until edited; their flexible sessions seed availability
when opening the new builder.

## What the suggestions mean

The effort priorities (Intensive, High effort, Steady, Maintenance) only provide initial
needs. Manually requested hours take priority over those suggestions, including when sharing scarce time. Recommendations and generated sessions
use whole or half hours only (for example, 12 or 12.5 hours). A course can return after a gap on the same day. **Fill timetable**
keeps manual and locked sessions and fits new study into the remaining windows.
It prefers two- to three-hour blocks and uses shorter blocks when they help
cover the goal. A long stretch may contain multiple adjacent blocks. Spare
windows stay available for future fills, and partial timetables can be saved.

Open **Study needs → Fill preferences** to choose a start date for this draft.
The current Monday gives a full weekly template. Choose a later day for the
remainder of that week. Fill prefers two subjects a day by default and can
schedule more. Weekly targets, deadlines and progress use scheduled minutes.
The focus estimate deducts planning (default 10 minutes) and breaks (default
zero) inside each block. These estimates leave live timer settings unchanged.

## Responsiveness and buttons

Course deletion now uses an inline confirmation, updates the visible list
immediately, and saves in the background. The live clock no longer redraws the
subject library, presets or weekly calendar every second. Small changes copy only
the state sections they edit instead of cloning all saved completion history.
Subject deletion clears affected auto-fill groups in one pass.

Buttons have consistent styling, visible destructive actions, pressed feedback,
keyboard focus and reduced-motion support. The availability editor works at phone
widths and supports keyboard navigation within its dialog.

## Validation

The regression suite covers 49/42/55-hour availability, overlaps, unavailable time,
weekly wrap and overnight ownership, over/under/zero-hour goals, half-hour allocation,
fixed commitments, phase isolation, preserved needs, repeatable refits, old-state
compatibility, and malformed preset rejection.

A headless Chromium workflow additionally exercised subject-free creation, university
constraints, manual needs above capacity, back/forward retention, phase creation,
independent preset revision and duplicate-phase refitting, preset export/import,
deleting a course while the HTTP save was deliberately held back, reload
persistence, and the dashboard/editor at a 390px viewport. The deletion was visible
before its save completed; browser-driven clicks took about 150ms in this run.
These checks used isolated temporary data, not personal study files.

## Fill around your choices

In **Study needs**, set the wanted hours per course or choose **Suggest hours by
priority**, then choose **Fill timetable**. The button is also available above the
timetable, so you can adjust the suggestion as often as needed.

For example, if Mathematics must be Monday 09:00–12:00:

1. Edit a session to Mathematics, 09:00–12:00.
2. Choose **Lock**. Its course and times become read-only.
3. Choose **Fill timetable**. That session stays exactly as chosen while the search
   fills the remaining preset space. **Unlock** lets you edit it again.

Locks survive saving and reopening the app. Protected existing commitments remain
locked. Fill can extend a course before or after a lock or use a separate
period on the same day. It keeps manual choices even when they are unlocked.

Manual goals snap to the nearest half hour when leaving the input. Older goals
are rounded in the planner draft; the saved plan changes only when you save.
Existing unusual locked times are preserved exactly and identified as older
minute-level durations. Fill never creates new sessions of that kind. Exact old
non-half-hour totals display as H:MM rather than long fractional numbers.

Per-window labels/locations were removed from both preset and phase availability
editors. Older JSON files containing those fields remain compatible.

### How the search works

Fill reserves free half-hours for cumulative deadlines, weekly minimums and
goals, respecting each exam cutoff. It tries several orders and visit lengths.
The evaluator compares complete proposals, including the existing timetable.
Local moves exchange runs, move study into gaps and try alternative block
partitions. Only an improvement in the evaluator's priority order can replace
the best proposal. Unchanged sessions reuse their IDs.

The search tests at most 1,200 candidates, with smaller budgets for large
weeks. It reports remaining minutes and distinguishes a proven capacity or
limit conflict from a search limit or an unsuccessful search. It cannot
guarantee the best possible timetable. Review changes before **Save phase**.

Run `node scripts/benchmark-timetable.mjs` from the app directory for repeatable
fixtures and preference comparisons. Pass the app directory of a second
checkout as an argument to compare its Fill implementation with the same
evaluator. Runtime is the median of three fills per fixture.

## Reserve time without choosing a course

In **Subjects**, select **Flexible study time**. It adds **Flexible study** to the
phase, with its own priority and weekly-hour goal. Fill treats it like a study
activity and applies the same block preferences. Use those
sessions for whichever subject needs attention that day. Its hours and completion
stay separate from named courses; reserving or completing it does not claim that
you studied a particular course. Rename it if another label suits you better.

Subject selection now uses large cards with visible included states, check marks,
keyboard toggling and room for long course names. Effort choices explain both the
priority and intended workload. Existing plans keep their priorities without any
migration or change to their saved hours. Existing schedules change only when you
refill and save the phase.


## Manual planning and stable rows

Availability rows stay in their visible position while focus moves between the
row's type, start, end and day-offset controls. Once you leave a valid row, the
list sorts by start time. A newly added period begins at the last period's end,
including after midnight; the two-day limit does not wrap back onto existing time.

**Suggest hours by priority** and **Fill timetable** run only when clicked. Moving
through the phase builder, editing goals, or changing availability never triggers
a fill. Add your own sessions with **Add time slot**: defaults use the first free
study window on that day, continuing directly from a preceding session when space
allows. Change their subjects and times as needed. The preset remains an independent
availability copy. Fill keeps manual choices and locks.
Lock a generated suggestion to keep it during the next fill.


## Save the plan you actually entered

The manual timetable follows your availability by default and keeps existing
subject assignments while availability changes refresh the blank rows. Split a
row to allocate its time between subjects. If all initial periods are occupied,
Add time slot appends editable extra time; you choose its subject and times.

Goals never require an exact match. Review shows how many hours each subject is
above or below its goal and explicitly allows saving your timetable as entered.
Extra time outside initial study windows, repeated daily courses and minute-level
manual durations are advice rather than save barriers. Autofill retains its own
long-session rules. Conflicts with unavailable periods, overlapping assigned
sessions and invalid start/end values remain errors with specific corrections.
