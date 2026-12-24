import { dateKey, parseDate, shiftDate } from "./time.js";

export const EVENT_TYPES = {
  national: "National public holiday",
  regional: "Regional or local public holiday",
  university: "University holiday",
  personal: "Personal holiday",
  family: "Family commitment",
  travel: "Travel",
  rest: "Planned rest",
  reduced: "Reduced availability",
  interruption: "Unexpected interruption",
};

export const EFFECTS = {
  note: "Calendar only",
  rest: "Full rest",
  unavailable: "Unavailable",
  reduced: "Limit available hours",
  custom: "Custom study windows",
  optional: "Optional study only",
};

export const POLICIES = {
  proportional: "Reduce in proportion to capacity",
  capped: "Keep the normal goal up to available capacity",
};

export const HOLIDAY_SOURCES = [
  ["Italian government holiday calendar", "https://presidenza.governo.it/ufficio_cerimoniale/cerimoniale/giornate.html"],
  ["Law establishing the 4 October holiday from 2026", "https://www.gazzettaufficiale.it/eli/id/2025/10/10/25G00153/sg"],
];

export const ITALIAN_HOLIDAYS = [
  ["new-year", "New Year’s Day", "01-01"],
  ["epiphany", "Epiphany", "01-06"],
  ["easter-monday", "Easter Monday"],
  ["liberation", "Liberation Day", "04-25"],
  ["labour", "Labour Day", "05-01"],
  ["republic", "Republic Day", "06-02"],
  ["assumption", "Assumption (Ferragosto)", "08-15"],
  ["st-francis", "Saint Francis of Assisi", "10-04", 2026],
  ["all-saints", "All Saints’ Day", "11-01"],
  ["immaculate", "Immaculate Conception", "12-08"],
  ["christmas", "Christmas Day", "12-25"],
  ["st-stephen", "Saint Stephen’s Day", "12-26"],
];

export const validDateKey = (key) =>
  typeof key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKey(parseDate(key)) === key;

export const emptyCalendar = () => ({
  events: [], italianEnabled: false, holidays: {}, policy: "proportional",
});

const record = (value) => value && typeof value === "object" && !Array.isArray(value);
const named = (value) => typeof value === "string" && value.trim().length > 0;
const inOptions = (options, key) => typeof key === "string" && Object.hasOwn(options, key);
const validRange = (start, end) => validDateKey(start) && validDateKey(end) && start <= end;
const daysBetween = (start, end) =>
  (Date.parse(end) - Date.parse(start)) / 86400000;
const distinctIds = (rows) => new Set(rows.map(({ id }) => id)).size === rows.length;

function validEffect(entry) {
  if (!inOptions(EFFECTS, entry.effect)) return false;
  if (entry.effect === "reduced")
    return Number.isInteger(entry.minutes) && entry.minutes > 0 && entry.minutes <= 1440;
  if (entry.effect === "custom")
    return Array.isArray(entry.windows) && entry.windows.length > 0 &&
      entry.windows.every((window) => record(window) &&
        Number.isInteger(window.start) && Number.isInteger(window.end) &&
        window.start >= 0 && window.start < 1440 &&
        window.end > window.start && window.end - window.start <= 1440);
  return true;
}

export function calendarError(calendar) {
  if (calendar === undefined) return null;
  if (!record(calendar) || typeof calendar.italianEnabled !== "boolean" ||
      !inOptions(POLICIES, calendar.policy) || !record(calendar.holidays) ||
      !Array.isArray(calendar.events))
    return "Invalid academic calendar settings.";
  if (calendar.events.some((event) => !record(event) || !named(event.id) ||
      !named(event.title) || !inOptions(EVENT_TYPES, event.type) ||
      !validRange(event.start, event.end) || typeof event.annual !== "boolean" ||
      (event.annual && daysBetween(event.start, event.end) >= 366) ||
      !validEffect(event)) || !distinctIds(calendar.events))
    return "Check the name, dates and availability for each event. Annual events must span at most 366 days.";
  if (Object.entries(calendar.holidays).some(([id, entry]) =>
    !ITALIAN_HOLIDAYS.some(([holidayId]) => id === holidayId) || !record(entry) ||
    typeof entry.enabled !== "boolean" || !validEffect(entry) ||
    (entry.title !== undefined && !named(entry.title))))
    return "Invalid Italian holiday settings.";
  return null;
}

// Gregorian computus. The holiday is the civil day after Easter Sunday.
function easterMonday(year) {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const correction = (19 * golden + century - Math.floor(century / 4) -
    Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3) + 15) % 30;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor((year % 100) / 4) -
    correction - (year % 4) + 7) % 7;
  const index = correction + weekday -
    7 * Math.floor((golden + 11 * correction + 22 * weekday) / 451) + 114;
  return dateKey(new Date(year, Math.floor(index / 31) - 1, index % 31 + 2));
}

export function calendarDates(start, end) {
  const dates = [];
  for (let day = start; validDateKey(day) && day <= end; day = dateKey(shiftDate(parseDate(day), 1))) dates.push(day);
  return dates;
}

function occursOn(event, date) {
  if (!event.annual) return date >= event.start && date <= event.end;
  const year = Number(date.slice(0, 4));
  const span = Number(event.end.slice(0, 4)) - Number(event.start.slice(0, 4));
  return [year, year - 1].some((startYear) => {
    const start = `${startYear}${event.start.slice(4)}`;
    const end = `${startYear + span}${event.end.slice(4)}`;
    return startYear >= Number(event.start.slice(0, 4)) &&
      validRange(start, end) && date >= start && date <= end;
  });
}

export function eventsOn(calendar, date) {
  if (!calendar) return [];
  const events = calendar.events.filter((event) => occursOn(event, date));
  if (!calendar.italianEnabled) return events;
  const year = Number(date.slice(0, 4));
  for (const [id, title, fixed, since = 0] of ITALIAN_HOLIDAYS) {
    const preference = calendar.holidays[id];
    if (preference?.enabled === false || year < since) continue;
    if (date === (fixed ? `${year}-${fixed}` : easterMonday(year)))
      events.push({ id: `italy-${id}`, title, type: "national", effect: "note", ...preference });
  }
  return events;
}

// A holiday cancels classes. Its availability effect separately controls study.
export const isHoliday = event => ["national", "regional", "university", "personal"].includes(event.type);
