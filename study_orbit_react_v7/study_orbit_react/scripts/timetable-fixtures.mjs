const asOf = "2026-03-23";
const due = (date, requiredHours) => ({ status: "open", date, requiredHours, importance: "high" });
function week(name, hours, periods, slots = []) {
  const subjects = hours.map((_, i) => ({
    id: String(i), effort: [10, 4, 8, 2, 6, 9, 3, 5][i],
  }));
  const windows = periods.flatMap((lengths, day) => {
    let cursor = 420;
    return lengths.map((hours, i) => {
      const start = cursor, end = start + hours * 60;
      cursor = end + 45;
      return { id: day + "-" + i, kind: "study", day, start, end };
    });
  });
  return { name, subjects, targetHours: { ...hours }, availability: { windows }, slots };
}

const gaps = week("20h gaps", [12, 5, 3], [[2, 1, 2], [], [2, 2], [1, 2, 1], [], [2, 2], [1, 2]]);
const exams = week("35h exams", [10, 8, 7, 6, 4], [[4, 3], [6], [3, 4], [], [7], [5], [3]]);
exams.subjects[0].examDate = "2026-03-26";
exams.subjects[1].examDate = "2026-03-28";
exams.subjects[2].deadlines = [due(asOf, 2), due("2026-03-25", 3)];
exams.subjects[4].deadlines = [due("2026-03-24", 2)];
const tight = week("46h tight", [11, 9, 8, 5, 4, 4, 3, 2],
  [[3, 2, 2], [4, 4], [2, 3, 2], [4, 3], [3, 2, 4], [3, 5]], [
    { id: "lock", day: 0, start: 450, end: 540, subjectId: "2", fixed: true },
    { id: "manual", day: 2, start: 420, end: 510, subjectId: "0" },
  ]);
tight.subjects[6].deadlines = [due(asOf, 2)];
const heavy = week("60h full", [13, 11, 10, 8, 6, 5, 4, 3], Array(6).fill([3, 4, 3]));
const saved = week("20h saved", [8, 7, 5], Array(5).fill([3, 3]),
  [0, 1, 2, 0, 1, 2, 0, 1].map((subject, i) => ({
    id: "accepted-" + i, generated: true, day: Math.floor(i / 2),
    start: i % 2 ? 645 : 420, end: (i % 2 ? 645 : 420) + [3, 3, 3, 2, 2, 2, 3, 2][i] * 60,
    subjectId: String(subject),
  })));
const impossible = week("35h infeasible", [11, 9, 7, 5, 3], [[2], [6], [4, 3], [], [6], [5]]);
impossible.subjects[2].deadlines = [due(asOf, 4)];
impossible.subjects[3].minHours = 4;
const cases = [gaps, exams, tight, heavy, saved, impossible];

export { asOf, week, cases };
