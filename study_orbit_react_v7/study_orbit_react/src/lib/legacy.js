import { lectureError } from "./lectures.js";
import { calendarError } from "./academicCalendar.js";
import { toolsError } from "./tools.js";
import { priorityErrors } from "./priorityEngine.js";
import { soundSettingsError } from "./sessionSounds.js";
import { presetErrors } from "./availability.js";
import { journalValidationError } from "./studyJournal.js";

/** @brief Recognize supported exports before replacing the current workspace. */
export function migrateExport(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Backup must contain an object");
  const toolError = toolsError(raw.tools);
  if (toolError) throw new Error(toolError);
  if (Array.isArray(raw.phases)) {
    const calendarIssue = calendarError(raw.academicCalendar);
    if (calendarIssue) throw new Error(calendarIssue);
    if (raw.version != null && ![6, 7].includes(raw.version))
      throw new Error("Unsupported Study Orbit version.");
    if (raw.subjects !== undefined && !Array.isArray(raw.subjects))
      throw new Error("Invalid subject library; the current state has not been replaced.");
    const importedSubjects = [
      ...(raw.subjects || []),
      ...raw.phases.flatMap((phase) => Array.isArray(phase?.subjects) ? phase.subjects : []),
    ];
    if (importedSubjects.some((subject) => subject && subject.slidesFolder !== undefined && typeof subject.slidesFolder !== "string"))
      throw new Error("Invalid slides folder path; the current state has not been replaced.");
    if (raw.journal !== undefined) {
      const error = journalValidationError(raw.journal);
      if (error) throw new Error(`${error} The current state has not been replaced.`);
    }
    if (raw.settings && typeof raw.settings === "object" && soundSettingsError(raw.settings)) throw new Error(soundSettingsError(raw.settings));
    if (raw.settings !== undefined &&
        (!raw.settings || typeof raw.settings !== "object" || Array.isArray(raw.settings) ||
          ["sessionStartSound", "sessionEndSound"].some((key) =>
            raw.settings[key] !== undefined && typeof raw.settings[key] !== "boolean")))
      throw new Error("Invalid session sound settings; the current state has not been replaced.");
    if (
      raw.phases.some(
        (p) =>
          !p ||
          typeof p.id !== "string" ||
          typeof p.name !== "string" ||
          !Array.isArray(p.subjects) ||
          !Array.isArray(p.slots) ||
          p.subjects.some(
            (s) => !s || typeof s.id !== "string" || typeof s.name !== "string",
          ) ||
          p.slots.some(
            (s) =>
              !s ||
              typeof s.id !== "string" ||
              typeof s.subjectId !== "string" ||
              !Number.isInteger(s.day) ||
              s.day < 0 ||
              s.day > 6 ||
              !Number.isFinite(s.start) ||
              !Number.isFinite(s.end) ||
              s.start < 0 ||
              s.end > 2880 ||
              s.end <= s.start,
          ),
      )
    )
      throw new Error(
        "Invalid phase data; the current state has not been replaced.",
      );
    if (new Set(raw.phases.map((p) => p.id)).size !== raw.phases.length)
      throw new Error("Duplicate phase IDs in import.");
    if (raw.subjects?.some((s) => !s || typeof s !== "object"))
      throw new Error("Invalid subject library entry.");
    for (const phase of [...raw.phases, { subjects: raw.subjects }]) {
      const error = priorityErrors(phase)[0];
      if (error) throw new Error(error);
    }
    if (
      raw.presets !== undefined &&
      (!Array.isArray(raw.presets) ||
        raw.presets.some(
          (preset) =>
            typeof preset?.id !== "string" || presetErrors(preset).length,
        ) ||
        new Set(raw.presets.map((preset) => preset.id)).size !==
          raw.presets.length)
    )
      throw new Error("Invalid preset library in import.");
    if (
      raw.phases.some(
        (phase) =>
          phase.availability && presetErrors(phase.availability).length,
      )
    )
      throw new Error("Invalid phase availability in import.");
    for (const phase of raw.phases) {
      const error = lectureError(phase);
      if (error) throw new Error(error);
    }
    return raw;
  }
  if (raw.blocks && raw.handoffs && raw.phase) {
    throw new Error(
      "This v5 export has no timetable. Export a complete v6/v7 backup from your old installation; no personal timetable is bundled with this app.",
    );
  }
  throw new Error("This file does not look like a Study Orbit v6/v7 export.");
}
