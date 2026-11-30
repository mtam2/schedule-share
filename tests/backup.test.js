"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STORAGE_KEY, parseScheduleBackup, formatScheduleBackup, loadSchedule, saveSchedule, jobListEntries, resolveJobName,
} = require("../app.js");

function versionOneSchedule() {
  return {
    version: 1,
    jobs: [
      { id: "first", name: "Clinic", color: "#12613c", archived: true, defaultTimes: { startTime: "08:00", endTime: "16:00" } },
      { id: "second", name: " Clinic ", color: "#12613c", archived: false, defaultTimes: null },
      { id: "third", name: "Clinic", color: "#12613c", archived: false, defaultTimes: null },
    ],
    shifts: [
      { id: "same-day", jobId: "first", startDate: "2024-02-29", startTime: "08:00", endTime: "16:00", endsNextDay: false },
      { id: "overnight", jobId: "second", startDate: "2024-12-31", startTime: "19:00", endTime: "07:00", endsNextDay: true },
    ],
  };
}

function checkRejected(change, expected) {
  const schedule = versionOneSchedule();
  change(schedule);
  const raw = JSON.stringify(schedule);
  const parsed = parseScheduleBackup(raw);
  assert.equal(parsed.schedule, undefined);
  assert.match(parsed.issue, expected);
  assert.equal(loadSchedule(() => ({ getItem: () => raw })).storage, null);
}

test("formatScheduleBackup and parseScheduleBackup preserve version 1 order, fields, and distinct job labels", () => {
  const original = versionOneSchedule();
  const raw = formatScheduleBackup(original);
  assert.match(raw, /^\{\n  "version": 1,/);
  assert.ok(raw.endsWith("}\n"));
  const { schedule } = parseScheduleBackup(raw);
  assert.deepEqual(schedule, original);
  assert.deepEqual(jobListEntries(schedule.jobs).map(entry => entry.label), [
    "1 — Clinic (archived)", "2 — Clinic", "3 — Clinic",
  ]);
  assert.deepEqual(parseScheduleBackup('{"version":1,"jobs":[],"shifts":[]}').schedule, {
    version: 1, jobs: [], shifts: [],
  });
});

test("custom RGB job colors round trip through backups and saved schedules", () => {
  const original = versionOneSchedule();
  [original.jobs[0].color, original.jobs[1].color, original.jobs[2].color] = ["#000000", "#Ff48C1", "#ffffff"];
  const raw = formatScheduleBackup(original);
  assert.deepEqual(parseScheduleBackup(raw).schedule, original);
  const storage = { getItem: () => raw };
  assert.deepEqual(loadSchedule(() => storage), { schedule: original, storage });
});

test("resolveJobName preserves the stored name on a non-name edit to a restored job with a duplicate display name", () => {
  const { schedule: { jobs } } = parseScheduleBackup(formatScheduleBackup(versionOneSchedule()));
  const job = jobs[1];
  const initialName = job.name;
  assert.deepEqual(resolveJobName(jobs, job, initialName, initialName), { name: " Clinic " });
  assert.deepEqual(resolveJobName(jobs, job, initialName, "Clinic"), { name: " Clinic " });
  assert.match(resolveJobName(jobs, job, initialName, "clinic").issue, /active job already uses that name/);
  assert.deepEqual(resolveJobName(jobs, job, initialName, " Clinic West "), { name: "Clinic West" });
});

test("parseScheduleBackup rejects malformed JSON, unsupported versions, and missing record lists", () => {
  assert.match(parseScheduleBackup('{"version":1,').issue, /isn't valid JSON/);
  for (const raw of ["null", "[]", "1", "{}", '{"version":2}', '{"version":"1"}']) {
    assert.match(parseScheduleBackup(raw).issue, /version/, raw);
  }
  checkRejected(schedule => { delete schedule.jobs; }, /job and shift lists/);
  checkRejected(schedule => { schedule.shifts = {}; }, /job and shift lists/);
});

test("parseScheduleBackup rejects invalid job fields and duplicate job IDs", () => {
  checkRejected(({ jobs }) => { jobs[0] = null; }, /Job 1.*valid ID/);
  for (const id of [undefined, "", 2]) {
    checkRejected(({ jobs }) => { jobs[0].id = id; }, /Job 1.*valid ID/);
  }
  for (const name of [undefined, "  ", 2, "x".repeat(61)]) {
    checkRejected(({ jobs }) => { jobs[0].name = name; }, /invalid name/);
  }
  for (const color of [undefined, "#123", "#000000ff", "#ZZZZZZ", "#FFFFFF\n", "red", "toString", 2]) {
    checkRejected(({ jobs }) => { jobs[0].color = color; }, /invalid color/);
  }
  checkRejected(({ jobs }) => { jobs[0].archived = "true"; }, /whether it is archived/);
  checkRejected(({ jobs }) => { delete jobs[0].archived; }, /whether it is archived/);
  for (const defaultTimes of [undefined, {}, "08:00", { startTime: "08:00" },
    { startTime: "8:00", endTime: "16:00" }, { startTime: "08:00", endTime: "08:00" },
    { startTime: "19:00", endTime: "07:00" }]) {
    checkRejected(({ jobs }) => { jobs[0].defaultTimes = defaultTimes; }, /invalid default times/);
  }
  checkRejected(({ jobs }) => { jobs[2].id = jobs[0].id; }, /Job 3.*duplicate job ID/);
});

test("parseScheduleBackup rejects invalid shift fields, duplicate shift IDs, and orphan references", () => {
  checkRejected(({ shifts }) => { shifts[0] = null; }, /Shift 1.*valid ID/);
  for (const id of [undefined, "", 2]) {
    checkRejected(({ shifts }) => { shifts[0].id = id; }, /Shift 1.*valid ID/);
  }
  checkRejected(({ shifts }) => { shifts[1].id = shifts[0].id; }, /Shift 2.*duplicate shift ID/);
  for (const jobId of [undefined, "unknown-job", 2]) {
    checkRejected(({ shifts }) => { shifts[1].jobId = jobId; }, /Shift 2.*missing job/);
  }
  for (const startDate of [undefined, "2024-2-29", "2025-02-29", "2024-11-31", "0000-01-01"]) {
    checkRejected(({ shifts }) => { shifts[1].startDate = startDate; }, /Shift 2.*valid start date/);
  }
  checkRejected(({ shifts }) => { shifts[1].startDate = "9999-12-31"; }, /cannot end next day/);
  for (const patch of [
    { startTime: undefined }, { endTime: undefined }, { startTime: "7:00" }, { startTime: "19:60" }, { endTime: "24:00" },
    { endTime: "19:00" }, { endTime: "20:00" }, { endsNextDay: false }, { endsNextDay: "true" }, { endsNextDay: undefined },
  ]) {
    checkRejected(({ shifts }) => { Object.assign(shifts[1], patch); }, /Shift 2.*(?:time|ends next day)/);
  }
  checkRejected(({ shifts }) => { shifts[0].endTime = shifts[0].startTime; }, /same day/);
});

test("saveSchedule writes the confirmed replacement in one operation and leaves prior bytes on failure", () => {
  const original = versionOneSchedule();
  let raw = formatScheduleBackup(original);
  const { schedule: replacement } = parseScheduleBackup('{"version":1,"jobs":[],"shifts":[]}');
  let writes = 0;
  let fail = true;
  const storage = {
    getItem: key => {
      assert.equal(key, STORAGE_KEY);
      return raw;
    },
    setItem(key, value) {
      writes++;
      if (fail) throw new Error("Storage write failed");
      assert.equal(key, STORAGE_KEY);
      assert.deepEqual(JSON.parse(value), replacement);
      raw = value;
    },
  };
  assert.equal(saveSchedule(storage, replacement), false);
  assert.equal(writes, 1);
  assert.equal(raw, formatScheduleBackup(original));
  assert.deepEqual(loadSchedule(() => storage).schedule, original);
  fail = false;
  assert.equal(saveSchedule(storage, replacement), true);
  assert.equal(writes, 2);
  assert.deepEqual(loadSchedule(() => storage).schedule, replacement);
});
