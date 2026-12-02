"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STORAGE_KEY, localDateKey, isDateKey, adjacentMonth, monthDays, sameDayTimeIssue, jobTextColor,
  shouldRefreshShiftDraft, activeJobNameTaken, calendarJobsById, activeJobOptions, jobListEntries, loadSchedule, saveSchedule,
} = require("../app.js");

function savedSchedule() {
  return {
    version: 1,
    jobs: [{
      id: "job-1", name: "Clinic", color: "#12613c", archived: true,
      defaultTimes: { startTime: "09:00", endTime: "16:00" },
    }],
    shifts: [{
      id: "shift-1", jobId: "job-1", startDate: "2024-02-29", startTime: "08:00", endTime: "15:00", endsNextDay: false,
    }],
  };
}

function memoryStorage(raw = null) {
  return {
    getItem(key) {
      assert.equal(key, STORAGE_KEY);
      return raw;
    },
    setItem(key, value) {
      assert.equal(key, STORAGE_KEY);
      raw = value;
    },
  };
}

test("jobTextColor chooses readable text on light, dark, and midtone colors", () => {
  for (const color of ["#ffffff", "#FFF2B0", "#ff0000", "#767676"]) {
    assert.equal(jobTextColor(color), "#000", color);
  }
  for (const color of ["#000000", "#17498b", "#0000ff", "#757575"]) {
    assert.equal(jobTextColor(color), "#fff", color);
  }
});

test("localDateKey uses the local calendar day", () => {
  assert.equal(localDateKey(new Date(2024, 2, 10, 0, 15)), "2024-03-10");
  assert.equal(localDateKey(new Date(2024, 10, 3, 23, 45)), "2024-11-03");
});

test("adjacentMonth navigates across calendar years", () => {
  assert.equal(adjacentMonth("2024-12", 1), "2025-01");
  assert.equal(adjacentMonth("2025-01", -1), "2024-12");
});

test("monthDays includes leap day and aligns the first week from Sunday", () => {
  const leapFebruary = monthDays("2024-02");
  assert.equal(leapFebruary.leadingDays, 4);
  assert.equal(leapFebruary.dates.length, 29);
  assert.equal(leapFebruary.dates.at(-1), "2024-02-29");
  assert.equal(monthDays("2025-02").dates.length, 28);
  assert.equal(monthDays("2024-09").leadingDays, 0);
  assert.equal(monthDays("2024-06").leadingDays, 6);
});

test("monthDays keeps local calendar labels consecutive across DST transitions", () => {
  assert.deepEqual(monthDays("2024-03").dates.slice(8, 11), ["2024-03-09", "2024-03-10", "2024-03-11"]);
  assert.deepEqual(monthDays("2024-11").dates.slice(1, 4), ["2024-11-02", "2024-11-03", "2024-11-04"]);
});

test("isDateKey rejects noncanonical and impossible dates", () => {
  assert.equal(isDateKey("2024-02-29"), true);
  for (const value of [null, "2024-2-01", "2025-02-29", "2024-00-10", "2024-11-31", "0000-01-01"]) {
    assert.equal(isDateKey(value), false, value);
  }
});

test("sameDayTimeIssue accepts ordered HH:mm times including midnight", () => {
  assert.equal(sameDayTimeIssue("00:00", "00:01"), null);
  assert.equal(sameDayTimeIssue("08:05", "23:59"), null);
});

test("sameDayTimeIssue rejects missing, malformed, equal, and overnight times", () => {
  for (const start of ["", "8:00", "08:00:00", "24:00", "08:60"]) {
    assert.equal(sameDayTimeIssue(start, "09:00").field, "start");
  }
  for (const end of ["", "24:00", "19:00", "07:00"]) {
    assert.equal(sameDayTimeIssue("19:00", end).field, "end");
  }
});

test("shouldRefreshShiftDraft only applies changed defaults to an untouched draft", () => {
  const original = { startTime: "08:00", endTime: "16:00" };
  const updated = { startTime: "09:00", endTime: "16:00" };
  assert.equal(shouldRefreshShiftDraft(original, { ...original }, false), false);
  assert.equal(shouldRefreshShiftDraft(original, { ...original }, true), false);
  assert.equal(shouldRefreshShiftDraft(original, updated, false), true);
  assert.equal(shouldRefreshShiftDraft(original, updated, true), false);
  assert.equal(shouldRefreshShiftDraft(null, original, false), true);
  assert.equal(shouldRefreshShiftDraft(original, null, false), true);
});

test("activeJobNameTaken compares trimmed names ignoring case, self, and archived jobs", () => {
  const jobs = [
    { id: "active", name: " Clinic ", archived: false },
    { id: "archived", name: "Lab", archived: true },
  ];
  assert.equal(activeJobNameTaken(jobs, " cLiNiC  "), true);
  assert.equal(activeJobNameTaken(jobs, " cLiNiC  ", "another-job"), true);
  assert.equal(activeJobNameTaken(jobs, " cLiNiC  ", "active"), false);
  assert.equal(activeJobNameTaken(jobs, " lab "), false);
  assert.equal(activeJobNameTaken(jobs, "Clinic West"), false);
});

test("calendarJobsById gives shared prefixes unique numbers stable through job changes and reload", () => {
  const jobs = [
    { id: "east", name: "Regional Medical Center East", color: "#17498b", archived: false },
    { id: "west", name: "Regional Medical Center West", color: "#17498b", archived: false },
  ];
  const numbers = records => Array.from(calendarJobsById(records), ([id, { number }]) => [id, number]);
  assert.deepEqual(numbers(jobs), [["east", "1"], ["west", "2"]]);
  jobs[0] = { ...jobs[0], name: "Regional Annex", color: "#12613c", archived: true };
  jobs.push({ id: "new", name: "New job", color: "#17498b", archived: false });
  const storage = memoryStorage();
  assert.equal(saveSchedule(storage, { version: 1, jobs: jobs.map(job => ({ ...job, defaultTimes: null })), shifts: [] }), true);
  assert.deepEqual(numbers(loadSchedule(() => storage).schedule.jobs), [["east", "1"], ["west", "2"], ["new", "3"]]);
});

test("activeJobOptions and jobListEntries distinguish whitespace-equivalent and duplicate saved names by calendar number", () => {
  const schedule = savedSchedule();
  const [archived] = schedule.jobs;
  const names = ["Clinic Day", " Clinic  Day ", "Clinic Day"];
  schedule.jobs.push(...names.map((name, index) => ({ ...archived, id: `active-${index + 1}`, name, archived: false })));
  const raw = JSON.stringify(schedule);
  const storage = memoryStorage(raw);
  const { schedule: loaded } = loadSchedule(() => storage);
  assert.deepEqual(activeJobOptions(loaded.jobs), [
    { label: "2 — Clinic Day", value: "active-1" },
    { label: "3 — Clinic  Day", value: "active-2" },
    { label: "4 — Clinic Day", value: "active-3" },
  ]);
  assert.deepEqual(jobListEntries(loaded.jobs).map(({ job, label, editLabel }) => [job.id, label, editLabel]), [
    ["job-1", "1 — Clinic (archived)", "Edit job: 1 — Clinic (archived)"],
    ["active-1", "2 — Clinic Day", "Edit job: 2 — Clinic Day"],
    ["active-2", "3 — Clinic  Day", "Edit job: 3 — Clinic  Day"],
    ["active-3", "4 — Clinic Day", "Edit job: 4 — Clinic Day"],
  ]);
  assert.deepEqual(loaded, schedule);
  assert.equal(storage.getItem(STORAGE_KEY), raw);
});

test("versioned storage round-trips archived jobs and shifts with independent times", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadSchedule(() => storage).schedule, { version: 1, jobs: [], shifts: [] });
  const schedule = savedSchedule();
  assert.equal(saveSchedule(storage, schedule), true);
  assert.deepEqual(loadSchedule(() => storage).schedule, schedule);
});

test("loadSchedule does not open unreadable or unsupported data for writes", () => {
  const schedule = savedSchedule();
  const rawValues = [
    "{not JSON",
    JSON.stringify({ ...schedule, version: 2 }),
    JSON.stringify({ ...schedule, jobs: [] }),
    JSON.stringify({ ...schedule, shifts: [{ ...schedule.shifts[0], startDate: "2024-02-30" }] }),
  ];
  for (const raw of rawValues) {
    const storage = memoryStorage(raw);
    assert.equal(loadSchedule(() => storage).storage, null);
    assert.equal(storage.getItem(STORAGE_KEY), raw);
  }
  assert.equal(loadSchedule(() => { throw new Error("Storage is blocked"); }).storage, null);
});

test("saveSchedule reports write failure without clearing the session or the prior save", () => {
  const original = savedSchedule();
  const storage = memoryStorage(JSON.stringify(original));
  const { schedule } = loadSchedule(() => storage);
  schedule.jobs[0].name = "New name";
  const write = storage.setItem;
  storage.setItem = () => { throw new Error("Storage is full"); };
  assert.equal(saveSchedule(storage, schedule), false);
  assert.equal(schedule.jobs[0].name, "New name");
  assert.deepEqual(loadSchedule(() => storage).schedule, original);
  storage.setItem = write;
  assert.equal(saveSchedule(storage, schedule), true);
  assert.deepEqual(loadSchedule(() => storage).schedule, schedule);
});
