"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STORAGE_KEY, shiftTimeIssue, sameDayTimeIssue, suggestedShiftEnd, shiftDayParts, agendaEntries,
  shiftConflict, addShifts, editShift, editShifts, activeJobOptions, loadSchedule, saveSchedule,
} = require("../app.js");

function shift(fields = {}) {
  return { id: "shift-1", jobId: "clinic", startDate: "2024-12-31", startTime: "19:00", endTime: "07:00", endsNextDay: true, ...fields };
}

const archivedJob = { id: "clinic", name: "Clinic", color: "#12613c", archived: true, defaultTimes: null };
const activeJob = { id: "lab", name: "Lab", color: "#17498b", archived: false, defaultTimes: null };

function memoryStorage(schedule) {
  let raw = JSON.stringify(schedule);
  return {
    getItem(key) { assert.equal(key, STORAGE_KEY); return raw; },
    setItem(key, value) { assert.equal(key, STORAGE_KEY); raw = value; },
  };
}

test("suggestedShiftEnd adds eight wall-clock hours, wrapping at midnight", () => {
  assert.equal(suggestedShiftEnd("08:15"), "16:15");
  assert.equal(suggestedShiftEnd("16:00"), "00:00");
  assert.equal(suggestedShiftEnd("23:59"), "07:59");
  assert.equal(suggestedShiftEnd(""), "");
  assert.equal(suggestedShiftEnd("24:00"), "");
});

test("shiftTimeIssue requires a matching explicit ending and less than 24 hours", () => {
  assert.equal(shiftTimeIssue("08:00", "16:00", false), null);
  assert.equal(shiftTimeIssue("19:00", "07:00", true), null);
  assert.equal(shiftTimeIssue("23:59", "00:00", true), null);
  assert.equal(shiftTimeIssue("19:00", "07:00", false).field, "end");
  assert.equal(shiftTimeIssue("08:00", "16:00", true).field, "end");
  for (const flag of [true, false]) {
    assert.equal(shiftTimeIssue("08:00", "08:00", flag).field, "end");
    assert.equal(shiftTimeIssue("24:00", "08:00", flag).field, "start");
    assert.equal(shiftTimeIssue("08:00", "07:60", flag).field, "end");
  }
  for (const flag of [undefined, null, "true", 1]) {
    assert.equal(shiftTimeIssue("19:00", "07:00", flag).field, "endsNextDay");
  }
  assert.deepEqual(sameDayTimeIssue("19:00", "07:00"), shiftTimeIssue("19:00", "07:00", false));
});

test("shiftDayParts keeps wall-clock minutes across DST, leap day, and year boundaries", () => {
  const dates = [
    ["2024-03-09", "2024-03-10"], ["2024-11-02", "2024-11-03"],
    ["2024-02-29", "2024-03-01"], ["2024-12-31", "2025-01-01"],
    ["9999-12-30", "9999-12-31"],
  ];
  for (const [startDate, nextDate] of dates) {
    const parts = shiftDayParts(shift({ startDate }));
    assert.deepEqual(parts, [{ date: startDate, start: 1140, end: 1440 }, { date: nextDate, start: 0, end: 420 }]);
    assert.equal(parts.reduce((total, part) => total + part.end - part.start, 0), 720);
  }
});

test("agendaEntries includes positive carryover, in order, only on the following date", () => {
  const overnight = shift();
  const morning = shift({ id: "morning", startDate: "2025-01-01", startTime: "07:00", endTime: "08:00", endsNextDay: false });
  const endsAtMidnight = shift({ id: "midnight", endTime: "00:00" });
  const shifts = [morning, overnight, endsAtMidnight];
  assert.deepEqual(agendaEntries(shifts, "2024-12-31").map(entry => entry.continued), [false, false]);
  assert.deepEqual(agendaEntries(shifts, "2025-01-01").map(entry => [entry.shift.id, entry.continued]), [[overnight.id, true], [morning.id, false]]);
  assert.deepEqual(agendaEntries(shifts, "2025-01-02"), []);
});

test("shiftConflict recognizes exact matches and overlap across midnight in both directions", () => {
  const overnight = shift();
  const candidate = fields => shift({ id: "new", ...fields });
  const nextDate = fields => candidate({ startDate: "2025-01-01", startTime: "06:59", endTime: "08:00", endsNextDay: false, ...fields });
  assert.equal(shiftConflict([overnight], candidate()), "duplicate");
  assert.equal(shiftConflict([overnight], candidate({ jobId: "lab" })), "overlap");
  assert.equal(shiftConflict([overnight], nextDate()), "overlap");
  assert.equal(shiftConflict([nextDate()], overnight), "overlap");
  assert.equal(shiftConflict([overnight], nextDate({ startTime: "07:00" })), null);
  assert.equal(shiftConflict([overnight], candidate({ startTime: "14:00", endTime: "19:00", endsNextDay: false })), null);
  assert.equal(shiftConflict([shift({ endTime: "00:00" })], nextDate({ startTime: "00:00" })), null);
  assert.equal(shiftConflict([overnight], overnight), null);
});

test("addShifts skips exact duplicates but saves independent records with overlap counts", () => {
  const existing = shift();
  const overlapping = shift({ id: "other", jobId: "lab", startDate: "2025-01-02", startTime: "02:00", endTime: "05:00", endsNextDay: false });
  const shifts = [existing, overlapping];
  const fields = { jobId: existing.jobId, startTime: existing.startTime, endTime: existing.endTime, endsNextDay: true };
  let id = 0;
  const result = addShifts(shifts, ["2024-12-31", "2025-01-01", "2025-01-02"], fields, () => `new-${++id}`);
  assert.deepEqual(result, { added: 2, duplicates: 1, overlaps: 1 });
  assert.deepEqual(shifts, [existing, overlapping, { ...fields, id: "new-1", startDate: "2025-01-01" }, { ...fields, id: "new-2", startDate: "2025-01-02" }]);
  assert.notEqual(shifts[2], shifts[3]);
});

test("editShift retains the ID, affects just one shift, and rejects a duplicate move", () => {
  const original = shift();
  const sibling = shift({ id: "batch-sibling", startDate: "2025-01-01" });
  const shifts = [original, sibling];
  assert.equal(editShift(shifts, { ...original }), null);
  assert.equal(editShift(shifts, { ...original, startDate: sibling.startDate }), "duplicate");
  assert.deepEqual(shifts, [original, sibling]);
  const moved = { ...original, startDate: "2025-01-02", startTime: "06:00", endTime: "08:00", endsNextDay: false };
  assert.equal(editShift(shifts, moved), "overlap");
  assert.deepEqual(shifts, [moved, sibling]);
  assert.equal(shifts[1], sibling);
});

test("editShifts applies only shared fields to selected IDs across months", () => {
  const overnight = shift();
  const morning = shift({ id: "morning", startDate: "2025-01-01", startTime: "08:00", endTime: "16:00", endsNextDay: false });
  const other = shift({ id: "other", jobId: "relief" });
  const shifts = [overnight, morning, other];
  const result = editShifts(shifts, new Set([overnight.id, morning.id]), { endTime: "06:00" });
  assert.equal(result.issue.shift, morning);
  assert.equal(result.issue.field, "end");
  assert.deepEqual(shifts, [overnight, morning, other]);
  const updated = editShifts(shifts, new Set([overnight.id, morning.id]), { jobId: "lab" });
  assert.deepEqual(updated.shifts, [{ ...overnight, jobId: "lab" }, { ...morning, jobId: "lab" }, other]);
  assert.equal(updated.shifts[2], other);
  assert.equal(updated.updated, 2);
  assert.equal(updated.overlaps, 1);
  assert.equal(editShifts(shifts, new Set([overnight.id]), {}).updated, 0);
});

test("editShifts rejects duplicates against selected or unselected shifts without partial edits", () => {
  const first = shift();
  const second = shift({ id: "second", jobId: "lab" });
  for (const ids of [[second.id], [first.id, second.id]]) {
    const shifts = [first, second];
    const result = editShifts(shifts, new Set(ids), { jobId: "clinic" });
    assert.equal(result.issue.shift, second);
    assert.match(result.issue.message, /identical shift/i);
    assert.deepEqual(shifts, [first, second]);
  }
});

test("editShifts validates next-day boundaries and allows overlapping carryover", () => {
  const lastDay = shift({ startDate: "9999-12-31", startTime: "08:00", endTime: "16:00", endsNextDay: false });
  const nextDayPatch = { startTime: "23:00", endTime: "07:00", endsNextDay: true };
  const result = editShifts([lastDay], new Set([lastDay.id]), nextDayPatch);
  assert.match(result.issue.message, /December 31, 9999/);
  for (const [startDate, nextDate] of [["2024-03-09", "2024-03-10"], ["2024-12-31", "2025-01-01"]]) {
    const overnight = shift({ startDate });
    const morning = shift({ id: "morning", startDate: nextDate, startTime: "06:00", endTime: "09:00", endsNextDay: false });
    const edited = editShifts([overnight, morning], new Set([overnight.id]), nextDayPatch);
    assert.equal(edited.overlaps, 1);
    assert.deepEqual(edited.shifts, [{ ...overnight, ...nextDayPatch }, morning]);
  }
});

test("activeJobOptions lets an existing shift retain only its own archived job", () => {
  const jobs = [archivedJob, activeJob, { ...archivedJob, id: "other" }];
  assert.deepEqual(activeJobOptions(jobs), [{ label: "2 — Lab", value: "lab" }]);
  assert.deepEqual(activeJobOptions(jobs, "clinic"), [{ label: "1 — Clinic (archived)", value: "clinic" }, { label: "2 — Lab", value: "lab" }]);
});

test("loadSchedule keeps legacy same-day shifts and round-trips explicit overnight shifts", () => {
  const legacy = shift({ startTime: "08:00", endTime: "16:00", endsNextDay: false });
  const schedule = { version: 1, jobs: [archivedJob], shifts: [legacy] };
  const storage = memoryStorage(schedule);
  const raw = storage.getItem(STORAGE_KEY);
  assert.deepEqual(loadSchedule(() => storage), { schedule, storage });
  assert.equal(storage.getItem(STORAGE_KEY), raw);
  const updated = { ...schedule, shifts: [legacy, shift({ id: "overnight" })] };
  assert.equal(saveSchedule(storage, updated), true);
  assert.deepEqual(loadSchedule(() => storage), { schedule: updated, storage });
});

test("loadSchedule rejects a next-day ending beyond the date limit without touching storage", () => {
  const lastDate = "9999-12-31";
  const sameDay = shift({ startDate: lastDate, startTime: "08:00", endTime: "16:00", endsNextDay: false });
  const overnight = shift({ id: "overnight", startDate: "9999-12-30" });
  const schedule = { version: 1, jobs: [archivedJob], shifts: [sameDay, overnight] };
  const storage = memoryStorage(schedule);
  assert.deepEqual(loadSchedule(() => storage), { schedule, storage });
  for (const endTime of ["00:00", "07:00"]) {
    const invalid = { ...schedule, shifts: [sameDay, { ...overnight, startDate: lastDate, endTime }] };
    const invalidStorage = memoryStorage(invalid);
    assert.equal(loadSchedule(() => invalidStorage).storage, null);
    assert.equal(invalidStorage.getItem(STORAGE_KEY), JSON.stringify(invalid));
  }
});

test("loadSchedule rejects implicit or invalid overnight times and overnight job defaults without touching storage", () => {
  const state = { version: 1, jobs: [archivedJob], shifts: [] };
  for (const invalid of [
    { ...state, shifts: [shift({ endsNextDay: undefined })] },
    { ...state, shifts: [shift({ endsNextDay: false })] },
    { ...state, shifts: [shift({ endsNextDay: "true" })] },
    { ...state, shifts: [shift({ endTime: "20:00" })] },
    { ...state, shifts: [shift({ endTime: "19:00" })] },
    { ...state, jobs: [{ ...archivedJob, defaultTimes: { startTime: "19:00", endTime: "07:00" } }] },
  ]) {
    const storage = memoryStorage(invalid);
    assert.equal(loadSchedule(() => storage).storage, null);
    assert.equal(storage.getItem(STORAGE_KEY), JSON.stringify(invalid));
  }
});
