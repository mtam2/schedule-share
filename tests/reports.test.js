"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  reportWeek, reportMonth, reportRangeIssue, reportJobEntries, reportTotals, formatScheduledMinutes,
} = require("../app.js");

function range(startDate, endDate = startDate) {
  return { startDate, endDate };
}

function shift(fields = {}) {
  return { jobId: "clinic", startDate: "2024-12-31", startTime: "19:00", endTime: "07:00", endsNextDay: true, ...fields };
}

const jobs = [
  { id: "clinic", name: "Clinic", archived: true },
  { id: "lab", name: "Lab", archived: false },
  { id: "ward", name: "Ward", archived: false },
  { id: "old", name: "Old Ward", archived: true },
];

function total(shifts, dates, jobId) {
  return reportTotals(reportJobEntries({ jobs, shifts }, dates), jobId).totalMinutes;
}

test("reportWeek starts Monday and ends Sunday across month and year boundaries", () => {
  for (const today of ["2024-12-30", "2025-01-01", "2025-01-05"]) {
    assert.deepEqual(reportWeek(today), range("2024-12-30", "2025-01-05"));
  }
  assert.deepEqual(reportWeek("2024-03-01"), range("2024-02-26", "2024-03-03"));
  assert.deepEqual(reportWeek("2025-01-06"), range("2025-01-06", "2025-01-12"));
  assert.deepEqual(reportWeek("9999-12-31"), range("9999-12-27", "9999-12-31"));
});

test("reportMonth includes the first and last dates of the current month", () => {
  assert.deepEqual(reportMonth("2024-02-10"), range("2024-02-01", "2024-02-29"));
  assert.deepEqual(reportMonth("2025-02-10"), range("2025-02-01", "2025-02-28"));
  assert.deepEqual(reportMonth("2024-12-31"), range("2024-12-01", "2024-12-31"));
  assert.deepEqual(reportMonth("2025-01-01"), range("2025-01-01", "2025-01-31"));
});

test("reportRangeIssue identifies missing, invalid, and reversed dates and accepts one inclusive day", () => {
  const day = "2025-01-01";
  assert.deepEqual(reportRangeIssue("", day), { field: "start", message: "Enter a start date." });
  assert.deepEqual(reportRangeIssue(day, ""), { field: "end", message: "Enter an end date." });
  assert.deepEqual(reportRangeIssue(null, day), { field: "start", message: "Enter a valid start date." });
  for (const invalid of ["2025-02-29", "2025-1-01", "10000-01-01", "0000-01-01"]) {
    assert.deepEqual(reportRangeIssue(day, invalid), { field: "end", message: "Enter a valid end date." });
  }
  assert.deepEqual(reportRangeIssue(day, "2024-12-31"), { field: "end", message: "End date must be on or after the start date." });
  assert.equal(reportRangeIssue(day, day), null);
  assert.equal(reportRangeIssue("2024-12-31", day), null);
});

test("reportJobEntries clips to both inclusive endpoints, including overnight carryover across years", () => {
  const newYearsEve = shift();
  const newYearsDay = shift({ startDate: "2025-01-01" });
  assert.equal(total([newYearsEve], reportMonth("2024-12-01")), 5 * 60);
  assert.equal(total([newYearsEve], reportMonth("2025-01-01")), 7 * 60);
  assert.equal(total([newYearsEve], range("2024-12-31", "2025-01-01")), 12 * 60);
  assert.equal(total([newYearsEve], range("2025-01-02")), 0);
  assert.equal(total([newYearsEve, newYearsDay], range("2025-01-01")), (7 + 5) * 60);
  assert.equal(total([shift({ startDate: "2024-02-29" })], reportMonth("2024-03-01")), 7 * 60);
});

test("reportJobEntries includes active jobs and archived jobs with positive minutes in range", () => {
  const shifts = [
    shift(),
    shift({ jobId: "old", endTime: "00:00" }), // Midnight ending adds no time to the next day.
  ];
  const entries = dates => reportJobEntries({ jobs, shifts }, dates).map(({ job, number, minutes }) => [job.id, number, minutes]);
  assert.deepEqual(entries(range("2025-01-01")), [["clinic", "1", 420], ["lab", "2", 0], ["ward", "3", 0]]);
  assert.deepEqual(entries(range("2024-12-31")), [["clinic", "1", 300], ["lab", "2", 0], ["ward", "3", 0], ["old", "4", 300]]);
  assert.deepEqual(entries(range("2025-01-02")), [["lab", "2", 0], ["ward", "3", 0]]);
});

test("reportTotals counts each overlap independently and filters both totals and rows", () => {
  const shifts = [
    shift(),
    shift({ startDate: "2025-01-01", startTime: "06:00", endTime: "08:01", endsNextDay: false }),
    shift({ jobId: "lab", startDate: "2025-01-01", startTime: "06:00", endTime: "07:00", endsNextDay: false }),
  ];
  const entries = reportJobEntries({ jobs, shifts }, range("2025-01-01"));
  const clinic = entries[0];
  const lab = entries[1];
  assert.equal(clinic.minutes, 541);
  assert.equal(lab.minutes, 60);
  assert.deepEqual(reportTotals(entries), { rows: [clinic, lab], totalMinutes: 601 });
  assert.deepEqual(reportTotals(entries, "lab"), { rows: [lab], totalMinutes: 60 });
  assert.deepEqual(reportTotals(entries, "clinic"), { rows: [clinic], totalMinutes: 541 });
  assert.deepEqual(reportTotals(entries, "ward"), { rows: [], totalMinutes: 0 });
  assert.deepEqual(reportTotals(reportJobEntries({ jobs: [], shifts: [] }, range("2025-01-01"))), { rows: [], totalMinutes: 0 });
});

test("reportJobEntries counts spring-forward and fall-back nights as wall-clock minutes", () => {
  for (const [saturday, sunday] of [["2024-03-09", "2024-03-10"], ["2024-11-02", "2024-11-03"]]) {
    const shifts = [shift({ startDate: saturday })];
    assert.equal(total(shifts, range(saturday)), 300);
    assert.equal(total(shifts, range(sunday)), 420);
    assert.equal(total(shifts, reportWeek(saturday)), 720);
  }
});

test("formatScheduledMinutes displays total hours and remaining integer minutes without wrapping at 24 hours", () => {
  assert.equal(formatScheduledMinutes(0), "0 hours 0 minutes");
  assert.equal(formatScheduledMinutes(59), "0 hours 59 minutes");
  assert.equal(formatScheduledMinutes(61), "1 hour 1 minute");
  assert.equal(formatScheduledMinutes(1502), "25 hours 2 minutes");
});
