"use strict";

const STORAGE_KEY = "schedule-share";
const SCHEMA_VERSION = 1;
const DEFAULT_JOB_COLOR = "#17498b";

function isJobColor(color) {
  return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
}

function jobTextColor(color) {
  const channels = [1, 3, 5].map(index => {
    const srgb = parseInt(color.slice(index, index + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [red, green, blue] = channels;
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  // Black and white have equal contrast at roughly this luminance.
  return luminance > 0.179 ? "#000" : "#fff";
}

function dateKey(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function localDateKey(date) {
  return dateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

// UTC is only used to do calendar math and formatting, never to interpret shift times.
function calendarDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function dateFromKey(key) {
  return calendarDate(...key.split("-").map(Number));
}

function isDateKey(key) {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const date = dateFromKey(key);
  const year = date.getUTCFullYear();
  return year >= 1 && dateKey(year, date.getUTCMonth() + 1, date.getUTCDate()) === key;
}

function adjacentMonth(month, offset) {
  const [year, number] = month.split("-").map(Number);
  const date = calendarDate(year, number + offset, 1);
  const newYear = date.getUTCFullYear();
  if (newYear < 1 || newYear > 9999) return month;
  return dateKey(newYear, date.getUTCMonth() + 1, 1).slice(0, 7);
}

function monthDays(month) {
  const [year, number] = month.split("-").map(Number);
  const leadingDays = calendarDate(year, number, 1).getUTCDay();
  const length = calendarDate(year, number + 1, 0).getUTCDate();
  const dates = Array.from({ length }, (_, index) => dateKey(year, number, index + 1));
  return { leadingDays, dates };
}

function timeMinutes(time) {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function suggestedShiftEnd(startTime) {
  const start = timeMinutes(startTime);
  if (start === null) return "";
  const end = (start + 8 * 60) % (24 * 60);
  return [Math.floor(end / 60), end % 60].map(part => String(part).padStart(2, "0")).join(":");
}

function shiftTimeIssue(startTime, endTime, endsNextDay) {
  const start = timeMinutes(startTime);
  const end = timeMinutes(endTime);
  if (start === null) return { field: "start", message: "Enter a valid start time." };
  if (end === null) return { field: "end", message: "Enter a valid end time." };
  if (typeof endsNextDay !== "boolean") return { field: "endsNextDay", message: "Specify whether this shift ends next day." };
  if (endsNextDay && end >= start) return { field: "end", message: "For a next-day ending, end time must be earlier than start time." };
  if (!endsNextDay && end <= start) return { field: "end", message: "End time must be later than start time on the same day." };
  return null;
}

function sameDayTimeIssue(startTime, endTime) {
  return shiftTimeIssue(startTime, endTime, false);
}

function offsetDate(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  const next = calendarDate(year, month, day + days);
  const nextYear = next.getUTCFullYear();
  if (nextYear < 1 || nextYear > 9999) return null;
  return dateKey(nextYear, next.getUTCMonth() + 1, next.getUTCDate());
}

function shiftDateIssue(startDate, endsNextDay) {
  if (!isDateKey(startDate)) return "Enter a valid start date.";
  if (endsNextDay && !offsetDate(startDate, 1)) return "A shift starting on December 31, 9999 cannot end next day.";
  return null;
}

function shiftDayParts(shift) {
  const end = timeMinutes(shift.endTime);
  const parts = [{ date: shift.startDate, start: timeMinutes(shift.startTime), end: shift.endsNextDay ? 1440 : end }];
  // Validated overnight shifts have a following date, but a midnight ending has no minutes on it.
  if (shift.endsNextDay && end > 0) parts.push({ date: offsetDate(shift.startDate, 1), start: 0, end });
  return parts;
}

function reportWeek(today) {
  const daysSinceMonday = (dateFromKey(today).getUTCDay() + 6) % 7;
  return {
    startDate: offsetDate(today, -daysSinceMonday),
    endDate: offsetDate(today, 6 - daysSinceMonday) ?? "9999-12-31",
  };
}

function reportMonth(today) {
  const { dates } = monthDays(today.slice(0, 7));
  return { startDate: dates[0], endDate: dates.at(-1) };
}

function reportRangeIssue(startDate, endDate) {
  for (const [field, date] of [["start", startDate], ["end", endDate]]) {
    if (date === "") return { field, message: field === "start" ? "Enter a start date." : "Enter an end date." };
    if (!isDateKey(date)) return { field, message: `Enter a valid ${field} date.` };
  }
  if (endDate < startDate) return { field: "end", message: "End date must be on or after the start date." };
  return null;
}

function reportJobEntries({ jobs, shifts }, { startDate, endDate }) {
  const minutesByJob = new Map();
  for (const shift of shifts) {
    for (const part of shiftDayParts(shift)) {
      if (part.date < startDate || part.date > endDate) continue;
      minutesByJob.set(shift.jobId, (minutesByJob.get(shift.jobId) ?? 0) + part.end - part.start);
    }
  }
  return Array.from(calendarJobsById(jobs).values(), entry => ({
    ...entry, minutes: minutesByJob.get(entry.job.id) ?? 0,
  })).filter(({ job, minutes }) => !job.archived || minutes > 0);
}

function reportTotals(jobs, jobId = "") {
  const rows = jobs.filter(({ job, minutes }) => minutes > 0 && (!jobId || job.id === jobId));
  return { rows, totalMinutes: rows.reduce((total, row) => total + row.minutes, 0) };
}

function formatScheduledMinutes(total) {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${hours} ${hours === 1 ? "hour" : "hours"} ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function agendaEntries(shifts, date) {
  const previousDate = offsetDate(date, -1);
  const entries = [];
  for (const shift of shifts) {
    if (shift.startDate !== date && shift.startDate !== previousDate) continue;
    const part = shiftDayParts(shift).find(part => part.date === date);
    if (part) entries.push({ shift, part, continued: shift.startDate !== date });
  }
  return entries.sort((a, b) => a.part.start - b.part.start || a.part.end - b.part.end);
}

function shiftConflict(shifts, candidate) {
  const parts = shiftDayParts(candidate);
  let overlap = false;
  for (const shift of shifts) {
    if (shift.id === candidate.id) continue;
    if (shift.startDate === candidate.startDate && shift.startTime === candidate.startTime &&
        shift.endTime === candidate.endTime && shift.endsNextDay === candidate.endsNextDay &&
        shift.jobId === candidate.jobId) return "duplicate";
    if (!overlap) {
      overlap = shiftDayParts(shift).some(a => parts.some(b => a.date === b.date && a.start < b.end && b.start < a.end));
    }
  }
  return overlap ? "overlap" : null;
}

function addShifts(shifts, dates, fields, makeId) {
  let added = 0;
  let duplicates = 0;
  let overlaps = 0;
  for (const startDate of dates) {
    const candidate = { ...fields, startDate };
    const conflict = shiftConflict(shifts, candidate);
    if (conflict === "duplicate") {
      duplicates++;
      continue;
    }
    shifts.push({ ...candidate, id: makeId() });
    added++;
    if (conflict === "overlap") overlaps++;
  }
  return { added, duplicates, overlaps };
}

function editShift(shifts, candidate) {
  const index = shifts.findIndex(shift => shift.id === candidate.id);
  const conflict = shiftConflict(shifts, candidate);
  if (conflict !== "duplicate") shifts[index] = candidate;
  return conflict;
}

function editShifts(shifts, selectedIds, patch) {
  const changed = [];
  const next = [];
  const fields = Object.entries(patch);
  for (const shift of shifts) {
    if (!selectedIds.has(shift.id) || fields.every(([field, value]) => value === shift[field])) {
      next.push(shift);
      continue;
    }
    const candidate = { ...shift, ...patch };
    const { startDate, startTime, endTime, endsNextDay } = candidate;
    const timeIssue = shiftTimeIssue(startTime, endTime, endsNextDay);
    if (timeIssue) return { issue: { ...timeIssue, shift } };
    const dateIssue = shiftDateIssue(startDate, endsNextDay);
    if (dateIssue) return { issue: { field: "endsNextDay", message: dateIssue, shift } };
    next.push(candidate);
    changed.push({ shift, candidate });
  }

  let overlaps = 0;
  for (const { shift, candidate } of changed) {
    const conflict = shiftConflict(next, candidate);
    if (conflict === "duplicate") return { issue: { message: "An identical shift would exist.", shift } };
    if (conflict === "overlap") overlaps++;
  }
  return { shifts: next, updated: changed.length, overlaps };
}

function shouldRefreshShiftDraft(previousTimes, nextTimes, touched) {
  return !touched && (previousTimes?.startTime !== nextTimes?.startTime || previousTimes?.endTime !== nextTimes?.endTime);
}

function activeJobNameTaken(jobs, name, editingJobId) {
  const matchingName = name.trim().toLowerCase();
  return jobs.some(job => !job.archived && job.id !== editingJobId && job.name.trim().toLowerCase() === matchingName);
}

function resolveJobName(jobs, job, initialName, submittedName) {
  const name = submittedName.trim();
  if (!name || name.length > 60) return { issue: "Enter a job name of 1–60 characters." };
  if (job && name === initialName.trim()) return { name: job.name };
  if (!job?.archived && activeJobNameTaken(jobs, name, job?.id)) {
    return { issue: "An active job already uses that name. Choose a different name." };
  }
  return { name };
}

function calendarJobsById(jobs) {
  // Jobs are only appended or archived; saved order gives each job a stable number.
  return new Map(jobs.map((job, index) => [job.id, { job, number: String(index + 1) }]));
}

function numberedJobLabel({ job, number }) {
  return `${number} — ${job.name.trim()}${job.archived ? " (archived)" : ""}`;
}

function activeJobOptions(jobs, retainedJobId) {
  return Array.from(calendarJobsById(jobs).values())
    .filter(({ job }) => !job.archived || job.id === retainedJobId)
    .map(entry => ({ label: numberedJobLabel(entry), value: entry.job.id }));
}

function jobListEntries(jobs) {
  return Array.from(calendarJobsById(jobs).values(), entry => {
    const label = numberedJobLabel(entry);
    return { job: entry.job, label, editLabel: `Edit job: ${label}` };
  });
}

function shiftTimeLabel(shift) {
  return `${shift.startTime}–${shift.endTime}${shift.endsNextDay ? " (ends next day)" : ""}`;
}

function emptySchedule() {
  return { version: SCHEMA_VERSION, jobs: [], shifts: [] };
}

function scheduleIssue(schedule) {
  if (schedule?.version !== SCHEMA_VERSION) return "The backup version is missing or unsupported.";
  if (!Array.isArray(schedule.jobs) || !Array.isArray(schedule.shifts)) return "The backup must contain job and shift lists.";
  const jobIds = new Set();
  for (const [index, job] of schedule.jobs.entries()) {
    const label = `Job ${index + 1}`;
    if (!job || typeof job.id !== "string" || !job.id) return `${label} is missing a valid ID.`;
    if (jobIds.has(job.id)) return `${label} has a duplicate job ID.`;
    if (typeof job.name !== "string" || !job.name.trim() || job.name.length > 60) return `${label} has an invalid name.`;
    if (!isJobColor(job.color)) return `${label} has an invalid color.`;
    if (typeof job.archived !== "boolean") return `${label} must specify whether it is archived.`;
    if (job.defaultTimes !== null && (!job.defaultTimes ||
        sameDayTimeIssue(job.defaultTimes.startTime, job.defaultTimes.endTime))) return `${label} has invalid default times.`;
    jobIds.add(job.id);
  }
  const shiftIds = new Set();
  for (const [index, shift] of schedule.shifts.entries()) {
    const label = `Shift ${index + 1}`;
    if (!shift || typeof shift.id !== "string" || !shift.id) return `${label} is missing a valid ID.`;
    if (shiftIds.has(shift.id)) return `${label} has a duplicate shift ID.`;
    if (!jobIds.has(shift.jobId)) return `${label} refers to a missing job.`;
    const issue = shiftDateIssue(shift.startDate, shift.endsNextDay) ||
      shiftTimeIssue(shift.startTime, shift.endTime, shift.endsNextDay)?.message;
    if (issue) return `${label}: ${issue}`;
    shiftIds.add(shift.id);
  }
  return null;
}

function parseScheduleBackup(raw) {
  let schedule;
  try {
    schedule = JSON.parse(raw);
  } catch {
    return { issue: "The file isn't valid JSON." };
  }
  const issue = scheduleIssue(schedule);
  return issue ? { issue } : { schedule };
}

function formatScheduleBackup(schedule) {
  return JSON.stringify(schedule, null, 2) + "\n";
}

function loadSchedule(openStorage) {
  try {
    const storage = openStorage();
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return { schedule: emptySchedule(), storage };
    const { schedule } = parseScheduleBackup(raw);
    if (schedule) return { schedule, storage };
  } catch {
    // If reads fail, don't risk overwriting a schedule we couldn't load.
  }
  return { schedule: emptySchedule(), storage: null };
}

function saveSchedule(storage, schedule) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(schedule));
    return true;
  } catch {
    return false;
  }
}

function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, "0")).join("");
}

function startApp() {
  const byId = id => document.getElementById(id);
  let { schedule, storage } = loadSchedule(() => window.localStorage);
  const warning = byId("storage-warning");
  const warningMessage = byId("storage-warning-message");
  const backupFile = byId("backup-file");
  const backupError = byId("backup-error");
  const backupStatus = byId("backup-status");
  const reviewRestore = byId("review-restore");
  const sessionRestore = byId("session-restore");
  const restoreDialog = byId("restore-dialog");
  const confirmRestore = byId("confirm-restore");
  const calendar = byId("calendar-days");
  const calendarKey = byId("calendar-key");
  const agenda = byId("agenda-shifts");
  const jobList = byId("job-list");
  const editor = byId("job-editor");
  const jobName = byId("job-name");
  const jobColor = byId("job-color");
  const jobColorHex = byId("job-color-hex");
  const defaultStart = byId("default-start");
  const defaultEnd = byId("default-end");
  const jobError = byId("job-error");
  const archiveJob = byId("archive-job");
  const newJob = byId("new-job");
  const shiftDraft = shiftFields("shift");
  const addShiftDialog = byId("add-shift-dialog");
  const batchDraft = shiftFields("batch");
  const editDraft = shiftFields("edit-shift");
  const startBatch = byId("start-batch");
  const startBulk = byId("start-bulk");
  const deleteBulk = byId("delete-bulk");
  const bulkForm = byId("bulk-form");
  const bulkJob = byId("bulk-job");
  const bulkStart = byId("bulk-start");
  const bulkEnd = byId("bulk-end");
  const bulkEnding = byId("bulk-ending");
  const bulkError = byId("bulk-error");
  const bulkPicker = byId("bulk-picker");
  const shiftEditor = byId("shift-editor");
  const shiftPicker = byId("shift-picker");
  const addFromShiftEditor = byId("add-from-shift-editor");
  const editShiftDate = byId("edit-shift-date");
  const shiftFeedback = byId("shift-feedback");
  const reportsTab = byId("show-reports");
  const jobsTab = byId("manage-jobs");
  const viewTabs = [byId("show-calendar"), reportsTab, jobsTab, byId("show-settings")];
  const reportPeriod = byId("report-period");
  const customDates = byId("report-custom-dates");
  const reportStart = byId("report-start");
  const reportEnd = byId("report-end");
  const reportError = byId("report-error");
  const reportResults = byId("report-results");
  const reportJob = byId("report-job");
  const monthFormat = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
  const dayFormat = new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" });
  const reviewDateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
  const editButtons = new Map();
  const shiftEditButtons = new Map();
  let selectedDate = localDateKey(new Date());
  let editingJobId = null;
  let initialJobName = "";
  let editingShiftId = null;
  let editFromCalendar = false;
  let batch = null;
  let customReportRange = null;
  let reportEntries = [];
  let readingBackup = false;
  let pendingRestore = null;

  function shiftFields(prefix) {
    return {
      form: byId(`${prefix}-form`), job: byId(`${prefix}-job`), start: byId(`${prefix}-start`),
      end: byId(`${prefix}-end`), nextDay: byId(`${prefix}-ends-next-day`), error: byId(`${prefix}-error`),
      touched: false, autoFilledEnd: false,
    };
  }

  function formatDay(date) {
    return dayFormat.format(dateFromKey(date));
  }

  function replaceJobOptions(select, options, placeholder = "Choose a job") {
    select.replaceChildren(new Option(placeholder, ""), ...options.map(({ label, value }) => new Option(label, value)));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function badge(job, { number, label = job.name } = {}) {
    const node = element("span", number ? "job-badge job-marker" : "job-badge", number ?? label);
    node.style.setProperty("--job-color", job.color);
    node.style.setProperty("--job-ink", jobTextColor(job.color));
    return node;
  }

  function announce(text) {
    byId("announcement").textContent = text;
  }

  function renderRestoreOptions(offerSession = !storage) {
    reviewRestore.hidden = !storage;
    sessionRestore.hidden = !offerSession;
  }

  function persist() {
    if (!storage) return;
    const saved = saveSchedule(storage, schedule);
    warning.hidden = saved;
    if (!saved) warningMessage.textContent = "Couldn't save changes. Download a backup before reloading unless a later save succeeds.";
    renderRestoreOptions(!saved);
  }

  function showBackupError(message) {
    backupStatus.textContent = "";
    backupError.textContent = message;
    backupError.hidden = !message;
  }

  async function reviewBackup(sessionOnly) {
    if (readingBackup || restoreDialog.open) return;
    showBackupError("");
    const file = backupFile.files[0];
    if (!file) {
      showBackupError("Choose a JSON backup file to restore.");
      backupFile.focus();
      return;
    }
    readingBackup = true;
    let result;
    try {
      result = parseScheduleBackup(await file.text());
    } catch {
      result = { issue: "Couldn't read the backup file." };
    } finally {
      readingBackup = false;
    }
    if (backupFile.files[0] !== file) return;
    const active = [
      [editor, "job editor"], [shiftEditor, "shift editor"],
      [addShiftDialog, "Add shift dialog"], [shiftPicker, "shift picker"], [bulkPicker, "bulk shift picker"],
    ].find(([dialog]) => dialog.open);
    if (active) {
      const [activeEditor, name] = active;
      const message = `Close the ${name}, then review the backup again. The current schedule wasn't changed.`;
      // The backup panel is inert while the editor is open.
      activeEditor.querySelector(".restore-retry").textContent = message;
      showBackupError(message);
      return;
    }
    if (result.issue) {
      showBackupError(`Restore stopped. ${result.issue} The current schedule wasn't changed.`);
      return;
    }

    pendingRestore = { schedule: result.schedule, sessionOnly };
    const { jobs, shifts } = result.schedule;
    byId("restore-summary").textContent = `This backup has ${jobs.length} ${jobs.length === 1 ? "job" : "jobs"} and ${shifts.length} ${shifts.length === 1 ? "shift" : "shifts"}.`;
    byId("restore-heading").textContent = sessionOnly ? "Restore for this session only?" : "Replace your saved schedule?";
    byId("restore-impact").textContent = sessionOnly
      ? "This replaces the schedule in this tab only. It won't change saved data and will be lost when you reload or close the tab unless you download a backup."
      : "This replaces all current jobs and shifts in this browser. Download a backup of the current schedule first if you want to keep it.";
    confirmRestore.textContent = sessionOnly ? "Restore for this session only" : "Replace saved schedule";
    restoreDialog.showModal();
  }

  function restoreBackup() {
    if (!pendingRestore) return;
    const { schedule: replacement, sessionOnly } = pendingRestore;
    pendingRestore = null;
    if (!sessionOnly && !saveSchedule(storage, replacement)) {
      renderRestoreOptions(true);
      restoreDialog.close();
      showBackupError("Couldn't save the replacement. The current and saved schedules weren't changed. Retry or review a separate session-only restore.");
      return;
    }

    schedule = replacement;
    if (sessionOnly) {
      // Subsequent edits to a session-only restore must not replace the prior save either.
      storage = null;
      warningMessage.textContent = "Session only: This schedule isn't saved. Download a backup before reloading or closing this tab.";
    }
    warning.hidden = !sessionOnly;
    renderRestoreOptions();
    batch = null;
    shiftFeedback.textContent = "";
    shiftDraft.job.value = "";
    batchDraft.job.value = "";
    renderJobs();
    fillShiftDefaults(shiftDraft);
    fillShiftDefaults(batchDraft);
    renderSchedule();
    reportJob.value = "";
    if (!byId("reports-view").hidden) renderReport();

    backupFile.value = "";
    restoreDialog.close();
    backupStatus.textContent = sessionOnly ? "Backup restored for this session only." : "Backup restored and saved.";
  }

  function downloadBackup() {
    const url = URL.createObjectURL(new Blob([formatScheduleBackup(schedule)], { type: "application/json" }));
    const link = element("a");
    link.href = url;
    link.download = "schedule-share-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function setFormError(error, message = "", field) {
    const previous = error.parentElement.querySelector("[aria-invalid]");
    previous?.removeAttribute("aria-invalid");
    previous?.removeAttribute("aria-errormessage");
    error.textContent = message;
    error.hidden = !message;
    if (field) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-errormessage", error.id);
      field.focus();
    }
  }

  function renderReportTotals() {
    const { rows, totalMinutes } = reportTotals(reportEntries, reportJob.value);
    byId("report-empty").hidden = rows.length > 0;
    byId("report-total").textContent = `Combined scheduled hours: ${formatScheduledMinutes(totalMinutes)}`;
    byId("report-job-totals").replaceChildren(...rows.map(entry => {
      const row = element("li");
      row.append(badge(entry.job, { label: numberedJobLabel(entry) }), element("span", "", formatScheduledMinutes(entry.minutes)));
      return row;
    }));
  }

  function renderReport() {
    const period = reportPeriod.elements.period.value;
    const today = localDateKey(new Date());
    const range = period === "custom" ? customReportRange : period === "week" ? reportWeek(today) : reportMonth(today);
    customDates.hidden = period !== "custom";
    reportResults.hidden = !range;
    if (!range) return;

    const { startDate, endDate } = range;
    byId("report-dates").textContent = startDate === endDate ? reviewDateFormat.format(dateFromKey(startDate))
      : `${reviewDateFormat.format(dateFromKey(startDate))} through ${reviewDateFormat.format(dateFromKey(endDate))}`;
    reportEntries = reportJobEntries(schedule, range);
    const selectedJob = reportJob.value;
    reportJob.replaceChildren(new Option("All jobs", ""), ...reportEntries.map(entry => new Option(numberedJobLabel(entry), entry.job.id)));
    if (reportEntries.some(({ job }) => job.id === selectedJob)) reportJob.value = selectedJob;
    renderReportTotals();
  }

  function showView(activeTab) {
    for (const tab of viewTabs) {
      const selected = tab === activeTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      byId(tab.getAttribute("aria-controls")).hidden = !selected;
    }
    if (activeTab === reportsTab) renderReport();
  }

  function checkTimes(error, start, end, endsNextDay = false) {
    const issue = shiftTimeIssue(start.value, end.value, endsNextDay);
    if (!issue) return true;
    setFormError(error, issue.message, issue.field === "start" ? start : end);
    return false;
  }

  function readShiftDraft(draft, retainedJobId) {
    setFormError(draft.error);
    const job = schedule.jobs.find(job => job.id === draft.job.value && (!job.archived || job.id === retainedJobId));
    if (!job) {
      setFormError(draft.error, "Choose a job.", draft.job);
      return null;
    }
    const endsNextDay = draft.nextDay.checked;
    if (!checkTimes(draft.error, draft.start, draft.end, endsNextDay)) return null;
    return { jobId: job.id, startTime: draft.start.value, endTime: draft.end.value, endsNextDay };
  }

  function checkShiftDates(draft, dates, endsNextDay, field = draft.nextDay) {
    for (const date of dates) {
      const issue = shiftDateIssue(date, endsNextDay);
      if (issue) {
        setFormError(draft.error, issue, field);
        return false;
      }
    }
    return true;
  }

  function agendaTimeLabel({ shift, continued }) {
    return continued
      ? `00:00–${shift.endTime} (continued from ${shift.startTime} on ${formatDay(shift.startDate)})`
      : shiftTimeLabel(shift);
  }

  function renderSchedule(focusDay = false) {
    const bulk = batch?.shiftIds;
    startBatch.hidden = Boolean(batch) || shiftDraft.form.hidden;
    startBulk.hidden = Boolean(batch) || schedule.shifts.length === 0;
    byId("batch-selection").hidden = !batch;
    byId("batch-add-fields").hidden = Boolean(bulk);
    byId("batch-help").hidden = Boolean(bulk);
    byId("bulk-help").hidden = !bulk;
    bulkForm.hidden = !bulk;
    byId("batch-heading").textContent = bulk ? "Bulk edit or delete shifts" : "Add shifts on multiple dates";
    byId("batch-review").hidden = !batch;
    byId("agenda").hidden = Boolean(batch);
    if (batch) calendar.setAttribute("aria-describedby", bulk ? "bulk-help" : "batch-help");
    else calendar.removeAttribute("aria-describedby");
    const viewDate = batch?.focusDate ?? selectedDate;
    const month = viewDate.slice(0, 7);
    const today = localDateKey(new Date());
    const jobsById = calendarJobsById(schedule.jobs);
    const shiftsByDate = new Map();
    const monthJobIds = new Set();
    for (const shift of schedule.shifts) {
      if (shift.startDate.slice(0, 7) !== month) continue;
      if (!shiftsByDate.has(shift.startDate)) shiftsByDate.set(shift.startDate, []);
      shiftsByDate.get(shift.startDate).push(shift);
      monthJobIds.add(shift.jobId);
    }
    for (const shifts of shiftsByDate.values()) {
      shifts.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime));
    }
    const heading = monthFormat.format(dateFromKey(`${month}-01`));
    if (byId("month-heading").textContent !== heading) byId("month-heading").textContent = heading;
    const { leadingDays, dates } = monthDays(month);
    const cells = [];
    let selectedButton;
    for (let index = 0; index < leadingDays; index++) cells.push(element("span"));
    for (const date of dates) {
      const shifts = shiftsByDate.get(date) ?? [];
      const button = element("button", "day");
      button.type = "button";
      button.dataset.date = date;
      if (!batch || (bulk && shifts.length > 1)) button.setAttribute("aria-haspopup", "dialog");
      const picked = bulk ? shifts.filter(shift => bulk.has(shift.id)).length : 0;
      const pressed = bulk ? picked > 0 : batch ? batch.dates.has(date) : date === selectedDate;
      if (!bulk || shifts.length === 1) button.setAttribute("aria-pressed", String(pressed));
      if (bulk && shifts.length === 0) button.setAttribute("aria-disabled", "true");
      if (batch) button.tabIndex = date === viewDate ? 0 : -1;
      if (date === today) button.setAttribute("aria-current", "date");
      const dayJobs = [...new Set(shifts.map(shift => jobsById.get(shift.jobId)))];
      const names = dayJobs.length ? `: ${dayJobs.map(({ job, number }) => `${number} ${job.name}`).join(", ")}` : "";
      const selection = picked && shifts.length > 1 ? `, ${picked} selected` : "";
      button.setAttribute("aria-label", formatDay(date) + names + selection);
      const dayLabel = element("span", "day-label");
      dayLabel.append(element("span", "day-number", String(Number(date.slice(8)))));
      if (batch && pressed) {
        const check = element("span", "day-check", "✓");
        check.setAttribute("aria-hidden", "true");
        dayLabel.append(check);
      }
      button.append(dayLabel);
      if (dayJobs.length) {
        button.classList.add("scheduled-day");
        const color = dayJobs[0].job.color;
        button.style.setProperty("--day-color", color);
        button.style.setProperty("--day-ink", jobTextColor(color));
        const bands = element("span", "day-jobs");
        bands.append(...dayJobs.map(({ job, number }) => badge(job, { number })));
        button.append(bands);
      }
      cells.push(button);
      if (date === viewDate) selectedButton = button;
    }
    calendar.replaceChildren(...cells);
    if (focusDay) selectedButton.focus({ preventScroll: !batch });

    const keyItems = [];
    for (const { job, number } of jobsById.values()) {
      if (!monthJobIds.has(job.id)) continue;
      const item = element("li");
      item.append(badge(job, { number }), element("span", "", job.name + (job.archived ? " (archived)" : "")));
      keyItems.push(item);
    }
    calendarKey.querySelector("ul").replaceChildren(...keyItems);
    calendarKey.hidden = keyItems.length === 0;

    if (batch) {
      renderBatchReview(jobsById);
      return;
    }

    const agendaHeading = byId("agenda-heading");
    const dayLabel = formatDay(selectedDate);
    if (agendaHeading.textContent !== dayLabel) agendaHeading.textContent = dayLabel;
    const entries = agendaEntries(schedule.shifts, selectedDate);
    byId("empty-agenda").hidden = entries.length > 0;
    shiftEditButtons.clear();
    agenda.replaceChildren(...entries.map(agendaEntry => {
      const { shift } = agendaEntry;
      const row = element("li");
      const entry = jobsById.get(shift.jobId);
      const label = numberedJobLabel(entry);
      const time = agendaTimeLabel(agendaEntry);
      const edit = element("button", "", "Edit");
      edit.type = "button";
      edit.setAttribute("aria-label", `Edit shift: ${label}, ${time}`);
      edit.addEventListener("click", () => openShiftEditor(shift));
      shiftEditButtons.set(shift.id, edit);
      row.append(badge(entry.job, { label }), element("span", "shift-time", time), edit);
      return row;
    }));
  }

  function renderBatchReview(jobsById) {
    const bulk = batch.shiftIds;
    const shortDate = date => reviewDateFormat.format(dateFromKey(date));
    const labels = bulk
      ? schedule.shifts.filter(shift => bulk.has(shift.id))
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime))
        .map(shift => `${shortDate(shift.startDate)}: ${numberedJobLabel(jobsById.get(shift.jobId))}, ${shiftTimeLabel(shift)}`)
      : Array.from(batch.dates).sort().map(shortDate);
    const count = `${labels.length} ${labels.length === 1 ? "shift" : "shifts"}`;
    if (byId("batch-count").textContent !== `${count} selected.`) byId("batch-count").textContent = `${count} selected.`;
    byId("batch-review-heading").textContent = bulk ? "Review selected shifts" : "Review selected dates";
    byId("batch-empty").textContent = bulk ? "No shifts selected yet." : "No dates selected yet.";
    byId("batch-empty").hidden = labels.length > 0;
    byId("batch-items").replaceChildren(...labels.map(label => element("li", "", label)));
    const saveBatch = byId("save-batch");
    saveBatch.setAttribute("form", bulk ? bulkForm.id : batchDraft.form.id);
    saveBatch.textContent = labels.length ? `Save ${count}` : "Save shifts";
    saveBatch.disabled = labels.length === 0 || (!bulk && batchDraft.form.hidden);
    deleteBulk.hidden = !bulk;
    deleteBulk.disabled = !bulk || labels.length === 0;
    deleteBulk.textContent = labels.length ? `Delete ${count}` : "Delete selected shifts";
  }

  function finishBulkChange(message) {
    const date = batch.focusDate;
    batch = null;
    selectDay(date);
    shiftFeedback.textContent = message;
    shiftFeedback.focus();
  }

  function fillShiftDefaults(draft) {
    const job = schedule.jobs.find(job => job.id === draft.job.value);
    draft.start.value = job?.defaultTimes?.startTime ?? "";
    draft.end.value = job?.defaultTimes?.endTime ?? "";
    draft.nextDay.checked = false;
    draft.touched = false;
    draft.autoFilledEnd = false;
    setFormError(draft.error);
  }

  function renderJobs() {
    editButtons.clear();
    byId("empty-jobs").hidden = schedule.jobs.length > 0;
    jobList.replaceChildren(...jobListEntries(schedule.jobs).map(({ job, label, editLabel }) => {
      const row = element("li");
      const edit = element("button", "", "Edit");
      edit.type = "button";
      edit.setAttribute("aria-label", editLabel);
      edit.addEventListener("click", () => openJobEditor(job));
      editButtons.set(job.id, edit);
      row.append(badge(job, { label }), edit);
      return row;
    }));

    const options = activeJobOptions(schedule.jobs);
    byId("no-active-jobs").hidden = options.length > 0;
    byId("save-shift").hidden = options.length === 0;
    byId("batch-no-active-jobs").hidden = options.length > 0;
    for (const draft of [shiftDraft, batchDraft]) {
      const previousId = draft.job.value;
      draft.form.hidden = options.length === 0;
      replaceJobOptions(draft.job, options);
      if (options.some(option => option.value === previousId)) draft.job.value = previousId;
      else if (options.length === 1) draft.job.value = options[0].value;
      if (draft.job.value !== previousId) fillShiftDefaults(draft);
    }
  }

  function selectDay(date, focusDay = false) {
    if (batch) batch.focusDate = date;
    else {
      selectedDate = date;
      shiftFeedback.textContent = "";
      setFormError(shiftDraft.error);
    }
    renderSchedule(focusDay);
  }

  function openAddShift() {
    byId("new-shift-date").textContent = formatDay(selectedDate);
    fillShiftDefaults(shiftDraft);
    addShiftDialog.querySelector(".restore-retry").textContent = "";
    addShiftDialog.showModal();
  }

  function openDayShiftDialog() {
    const entries = agendaEntries(schedule.shifts, selectedDate);
    if (entries.length === 0) {
      openAddShift();
      return;
    }
    if (entries.length === 1) {
      openShiftEditor(entries[0].shift, true);
      return;
    }

    const jobsById = calendarJobsById(schedule.jobs);
    byId("shift-picker-date").textContent = formatDay(selectedDate);
    byId("shift-choices").replaceChildren(...entries.map(entry => {
      const item = element("li");
      const pick = element("button");
      pick.type = "button";
      pick.append(element("strong", "", numberedJobLabel(jobsById.get(entry.shift.jobId))),
        element("span", "muted shift-time", agendaTimeLabel(entry)));
      pick.addEventListener("click", () => {
        shiftPicker.close();
        openShiftEditor(entry.shift, true);
      });
      item.append(pick);
      return item;
    }));
    shiftPicker.querySelector(".restore-retry").textContent = "";
    shiftPicker.showModal();
  }

  function selectBulkDay(date) {
    const shifts = agendaEntries(schedule.shifts, date).filter(entry => !entry.continued);
    if (shifts.length === 0) return;
    if (shifts.length === 1) {
      const { id } = shifts[0].shift;
      if (!batch.shiftIds.delete(id)) batch.shiftIds.add(id);
      setFormError(bulkError);
      selectDay(date, true);
      return;
    }
    batch.focusDate = date;
    openBulkPicker(date, shifts);
  }

  function openBulkPicker(date, shifts) {
    const jobsById = calendarJobsById(schedule.jobs);
    byId("bulk-picker-date").textContent = formatDay(date);
    byId("bulk-choices").replaceChildren(...shifts.map(({ shift }) => {
      const item = element("li");
      const label = element("label", "checkbox");
      const input = element("input");
      input.type = "checkbox";
      input.checked = batch.shiftIds.has(shift.id);
      input.addEventListener("change", () => {
        if (input.checked) batch.shiftIds.add(shift.id);
        else batch.shiftIds.delete(shift.id);
        setFormError(bulkError);
        renderBatchReview(jobsById);
      });
      label.append(input, element("span", "", `${numberedJobLabel(jobsById.get(shift.jobId))}, ${shiftTimeLabel(shift)}`));
      item.append(label);
      return item;
    }));
    bulkPicker.querySelector(".restore-retry").textContent = "";
    bulkPicker.showModal();
  }

  function focusCalendarDay() {
    if (byId("calendar-view").hidden || addShiftDialog.open || shiftPicker.open || shiftEditor.open) return;
    calendar.querySelector('[aria-pressed="true"]')?.focus();
  }

  function openShiftEditor(shift, fromCalendar = false) {
    editingShiftId = shift.id;
    editFromCalendar = fromCalendar;
    addFromShiftEditor.hidden = !fromCalendar;
    editShiftDate.value = shift.startDate;
    replaceJobOptions(editDraft.job, activeJobOptions(schedule.jobs, shift.jobId));
    editDraft.job.value = shift.jobId;
    editDraft.start.value = shift.startTime;
    editDraft.end.value = shift.endTime;
    editDraft.autoFilledEnd = false;
    editDraft.nextDay.checked = shift.endsNextDay;
    setFormError(editDraft.error);
    shiftEditor.querySelector(".restore-retry").textContent = "";
    shiftEditor.showModal();
  }

  function addedShiftFeedback(result, successText) {
    const { added, duplicates, overlaps } = result;
    const messages = [];
    if (added) messages.push(successText);
    if (duplicates) messages.push(`Skipped ${duplicates} exact ${duplicates === 1 ? "duplicate" : "duplicates"}.`);
    if (overlaps) messages.push(`Warning: ${overlaps} added ${overlaps === 1 ? "shift overlaps" : "shifts overlap"} other scheduled time.`);
    shiftFeedback.textContent = messages.join(" ");
  }

  function openJobEditor(job) {
    editingJobId = job?.id ?? null;
    byId("job-editor-heading").textContent = job ? "Edit job" : "New job";
    jobName.value = job?.name ?? "";
    initialJobName = jobName.value;
    jobColor.value = job?.color ?? DEFAULT_JOB_COLOR;
    jobColorHex.value = jobColor.value;
    defaultStart.value = job?.defaultTimes?.startTime ?? "";
    defaultEnd.value = job?.defaultTimes?.endTime ?? "";
    archiveJob.hidden = !job || job.archived;
    setFormError(jobError);
    editor.querySelector(".restore-retry").textContent = "";
    editor.showModal();
  }

  function finishJobChange(message) {
    persist();
    renderJobs();
    renderSchedule();
    editor.close();
    announce(message);
  }

  if (!storage) {
    warningMessage.textContent = "Couldn't read the saved schedule. Existing data won't be overwritten. Download a backup of this session before reloading or closing this tab.";
    warning.hidden = false;
  }
  renderJobs();
  renderSchedule();
  renderRestoreOptions();

  byId("download-backup").addEventListener("click", downloadBackup);
  byId("download-warning-backup").addEventListener("click", downloadBackup);
  backupFile.addEventListener("change", () => showBackupError(""));
  reviewRestore.addEventListener("click", () => reviewBackup(false));
  sessionRestore.addEventListener("click", () => reviewBackup(true));
  byId("cancel-restore").addEventListener("click", () => restoreDialog.close());
  restoreDialog.addEventListener("close", () => { if (!restoreDialog.open) pendingRestore = null; });
  confirmRestore.addEventListener("click", restoreBackup);

  viewTabs.forEach((tab, index) => {
    tab.addEventListener("click", () => showView(tab));
    tab.addEventListener("keydown", event => {
      let next;
      if (event.key === "ArrowLeft") next = (index + viewTabs.length - 1) % viewTabs.length;
      else if (event.key === "ArrowRight") next = (index + 1) % viewTabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = viewTabs.length - 1;
      else return;
      event.preventDefault();
      showView(viewTabs[next]);
      viewTabs[next].focus();
    });
  });
  for (const link of document.querySelectorAll('a[href="#jobs"]')) {
    link.addEventListener("click", event => {
      event.preventDefault();
      if (addShiftDialog.open) addShiftDialog.close();
      showView(jobsTab);
      newJob.focus();
    });
  }
  reportPeriod.addEventListener("change", event => {
    if (event.target.name !== "period") return;
    setFormError(reportError);
    renderReport();
  });
  customDates.addEventListener("input", () => {
    customReportRange = null;
    setFormError(reportError);
    reportResults.hidden = true;
  });
  reportPeriod.addEventListener("submit", event => {
    event.preventDefault();
    if (reportPeriod.elements.period.value !== "custom") return;
    const startDate = reportStart.value;
    const endDate = reportEnd.value;
    const issue = reportRangeIssue(
      reportStart.validity.badInput ? null : startDate,
      reportEnd.validity.badInput ? null : endDate,
    );
    setFormError(reportError, issue?.message, issue ? (issue.field === "start" ? reportStart : reportEnd) : undefined);
    customReportRange = issue ? null : { startDate, endDate };
    renderReport();
  });
  reportJob.addEventListener("change", renderReportTotals);

  calendar.addEventListener("click", event => {
    const day = event.target.closest("button[data-date]");
    if (!day) return;
    const { date } = day.dataset;
    if (batch?.shiftIds) {
      selectBulkDay(date);
      return;
    }
    if (batch && !batch.dates.delete(date)) batch.dates.add(date);
    selectDay(date, true);
    if (!batch) openDayShiftDialog();
  });
  calendar.addEventListener("keydown", event => {
    if (!batch || !event.target.matches("button[data-date]")) return;
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!offset) return;
    event.preventDefault();
    const date = offsetDate(event.target.dataset.date, offset);
    if (date) selectDay(date, true);
  });
  function changeMonth(offset) {
    const month = (batch?.focusDate ?? selectedDate).slice(0, 7);
    const next = adjacentMonth(month, offset);
    if (next !== month) selectDay(`${next}-01`);
  }
  byId("previous-month").addEventListener("click", () => changeMonth(-1));
  byId("next-month").addEventListener("click", () => changeMonth(1));
  byId("today").addEventListener("click", () => selectDay(localDateKey(new Date())));
  startBatch.addEventListener("click", () => {
    batch = { focusDate: selectedDate, dates: new Set() };
    batchDraft.job.value = shiftDraft.job.value;
    fillShiftDefaults(batchDraft);
    renderSchedule();
    batchDraft.job.focus();
  });
  startBulk.addEventListener("click", () => {
    batch = { focusDate: selectedDate, shiftIds: new Set() };
    replaceJobOptions(bulkJob, activeJobOptions(schedule.jobs), "Keep current job");
    bulkForm.reset();
    setFormError(bulkError);
    renderSchedule();
    bulkJob.focus();
  });
  byId("finish-bulk-pick").addEventListener("click", () => bulkPicker.close());
  bulkPicker.addEventListener("close", () => {
    if (!bulkPicker.open && batch?.shiftIds) renderSchedule(true);
  });
  byId("cancel-batch").addEventListener("click", () => {
    const trigger = batch.shiftIds ? startBulk : startBatch;
    batch = null;
    renderSchedule();
    if (trigger.hidden) focusCalendarDay();
    else trigger.focus();
  });
  newJob.addEventListener("click", () => openJobEditor());
  byId("cancel-job").addEventListener("click", () => editor.close());
  editor.addEventListener("close", () => (editButtons.get(editingJobId) ?? newJob).focus());
  for (const event of ["input", "change"]) {
    jobColor.addEventListener(event, () => { jobColorHex.value = jobColor.value; });
  }
  jobColorHex.addEventListener("input", () => {
    const color = jobColorHex.value.trim();
    if (isJobColor(color)) jobColor.value = color;
  });

  byId("job-form").addEventListener("submit", event => {
    event.preventDefault();
    setFormError(jobError);
    const job = schedule.jobs.find(job => job.id === editingJobId);
    const { name, issue } = resolveJobName(schedule.jobs, job, initialJobName, jobName.value);
    if (issue) {
      setFormError(jobError, issue, jobName);
      return;
    }
    const color = jobColorHex.value.trim().toLowerCase();
    if (!isJobColor(color)) {
      setFormError(jobError, "Enter a six-digit hex color, such as #17498b.", jobColorHex);
      return;
    }
    const usesDefaults = defaultStart.value || defaultEnd.value || defaultStart.validity.badInput || defaultEnd.validity.badInput;
    if (usesDefaults && !checkTimes(jobError, defaultStart, defaultEnd)) return;
    const fields = {
      name,
      color,
      defaultTimes: usesDefaults ? { startTime: defaultStart.value, endTime: defaultEnd.value } : null,
    };
    if (job) {
      const refreshDrafts = [shiftDraft, batchDraft].filter(draft => {
        const touched = draft.touched || draft.start.validity.badInput || draft.end.validity.badInput;
        return job.id === draft.job.value && shouldRefreshShiftDraft(job.defaultTimes, fields.defaultTimes, touched);
      });
      Object.assign(job, fields);
      refreshDrafts.forEach(fillShiftDefaults);
      finishJobChange(`Job updated: ${name.trim()}.`);
    } else {
      schedule.jobs.push({ id: newId(), ...fields, archived: false });
      finishJobChange(`Job added: ${name}.`);
    }
  });

  archiveJob.addEventListener("click", () => {
    const job = schedule.jobs.find(job => job.id === editingJobId);
    if (!job || job.archived) return;
    job.archived = true;
    finishJobChange(`Job archived: ${job.name}. Existing shifts were kept.`);
  });

  for (const draft of [shiftDraft, batchDraft, editDraft]) {
    for (const event of ["input", "change"]) {
      draft.start.addEventListener(event, () => {
        draft.touched = true;
        if (draft.end.value && !draft.autoFilledEnd) return;
        draft.end.value = suggestedShiftEnd(draft.start.value);
        draft.autoFilledEnd = Boolean(draft.end.value);
      });
      draft.end.addEventListener(event, () => {
        draft.touched = true;
        draft.autoFilledEnd = false;
      });
      draft.nextDay.addEventListener(event, () => { draft.touched = true; });
    }
  }
  for (const draft of [shiftDraft, batchDraft]) {
    draft.job.addEventListener("change", () => fillShiftDefaults(draft));
  }

  byId("cancel-add-shift").addEventListener("click", () => addShiftDialog.close());
  addShiftDialog.addEventListener("close", focusCalendarDay);
  byId("cancel-shift-picker").addEventListener("click", () => shiftPicker.close());
  shiftPicker.addEventListener("close", focusCalendarDay);
  byId("add-from-shift-picker").addEventListener("click", () => {
    shiftPicker.close();
    openAddShift();
  });
  addFromShiftEditor.addEventListener("click", () => {
    shiftEditor.close();
    openAddShift();
  });
  shiftDraft.form.addEventListener("submit", event => {
    event.preventDefault();
    shiftFeedback.textContent = "";
    const fields = readShiftDraft(shiftDraft);
    if (!fields) return;
    const dates = [selectedDate];
    if (!checkShiftDates(shiftDraft, dates, fields.endsNextDay)) return;
    const result = addShifts(schedule.shifts, dates, fields, newId);
    if (!result.added) {
      setFormError(shiftDraft.error, "An identical shift already exists. No shift was added.", shiftDraft.start);
      return;
    }
    persist();
    renderSchedule();
    addShiftDialog.close();
    const job = schedule.jobs.find(job => job.id === fields.jobId);
    addedShiftFeedback(result, `Shift added for ${job.name} on ${formatDay(selectedDate)}.`);
  });

  batchDraft.form.addEventListener("submit", event => {
    event.preventDefault();
    if (!batch?.dates?.size) return;
    const fields = readShiftDraft(batchDraft);
    if (!fields) return;
    const dates = Array.from(batch.dates).sort();
    if (!checkShiftDates(batchDraft, dates, fields.endsNextDay)) return;
    const result = addShifts(schedule.shifts, dates, fields, newId);
    if (result.added) persist();
    batch = null;
    selectDay(dates[0]);
    addedShiftFeedback(result, `Added ${result.added} ${result.added === 1 ? "shift" : "shifts"}.`);
    shiftFeedback.focus();
  });

  bulkForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!batch?.shiftIds?.size) return;
    setFormError(bulkError);
    const patch = {};
    if (bulkJob.value) {
      if (!schedule.jobs.some(job => job.id === bulkJob.value && !job.archived)) {
        setFormError(bulkError, "Choose an active job or keep the current job.", bulkJob);
        return;
      }
      patch.jobId = bulkJob.value;
    }
    for (const [field, input] of [["startTime", bulkStart], ["endTime", bulkEnd]]) {
      if (input.validity.badInput) {
        setFormError(bulkError, `Enter a valid ${field === "startTime" ? "start" : "end"} time or clear the field.`, input);
        return;
      }
      if (input.value) patch[field] = input.value;
    }
    if (bulkEnding.value) patch.endsNextDay = bulkEnding.value === "next";
    const result = editShifts(schedule.shifts, batch.shiftIds, patch);
    if (result.issue) {
      const { message, field, shift } = result.issue;
      const job = calendarJobsById(schedule.jobs).get(shift.jobId);
      const input = { start: bulkStart, end: bulkEnd, endsNextDay: bulkEnding }[field];
      setFormError(bulkError, `${formatDay(shift.startDate)}, ${numberedJobLabel(job)}, ${shiftTimeLabel(shift)}: ${message} No shifts were changed.`, input);
      if (!input) bulkError.focus();
      return;
    }
    if (result.updated) {
      schedule.shifts = result.shifts;
      persist();
    }
    const count = result.updated;
    const overlaps = result.overlaps;
    const warning = overlaps ? ` Warning: ${overlaps} updated ${overlaps === 1 ? "shift overlaps" : "shifts overlap"} other scheduled time.` : "";
    finishBulkChange(count ? `Updated ${count} ${count === 1 ? "shift" : "shifts"}.${warning}` : "No shifts were changed.");
  });

  deleteBulk.addEventListener("click", () => {
    const selected = batch?.shiftIds;
    if (!selected?.size) return;
    const remaining = schedule.shifts.filter(shift => !selected.has(shift.id));
    const count = schedule.shifts.length - remaining.length;
    if (!count) return;
    const label = `${count} ${count === 1 ? "shift" : "shifts"}`;
    if (!window.confirm(`Delete ${label} from the schedule? This can’t be undone.`)) return;
    schedule.shifts = remaining;
    persist();
    finishBulkChange(`Deleted ${label}.`);
  });

  byId("cancel-edit-shift").addEventListener("click", () => shiftEditor.close());
  shiftEditor.addEventListener("close", () => {
    // Native focus restoration may let the user reopen the dialog before this event runs.
    if (shiftEditor.open || editingShiftId === null) return;
    const shiftId = editingShiftId;
    editingShiftId = null;
    if (editFromCalendar) focusCalendarDay();
    else (shiftEditButtons.get(shiftId) ?? byId("agenda-heading")).focus();
  });
  editDraft.form.addEventListener("submit", event => {
    event.preventDefault();
    const shift = schedule.shifts.find(shift => shift.id === editingShiftId);
    const fields = readShiftDraft(editDraft, shift.jobId);
    if (!fields) return;
    const startDate = editShiftDate.value;
    if (!checkShiftDates(editDraft, [startDate], fields.endsNextDay, editShiftDate)) return;
    const conflict = editShift(schedule.shifts, { ...shift, ...fields, startDate });
    if (conflict === "duplicate") {
      setFormError(editDraft.error, "An identical shift already exists. This shift was not changed.", editShiftDate);
      return;
    }
    persist();
    if (startDate !== shift.startDate) selectDay(startDate);
    else renderSchedule();
    shiftEditor.close();
    shiftFeedback.textContent = conflict === "overlap" ? "Shift updated. Warning: This shift overlaps other scheduled time." : "Shift updated.";
  });
  byId("delete-shift").addEventListener("click", () => {
    const index = schedule.shifts.findIndex(shift => shift.id === editingShiftId);
    const shift = schedule.shifts[index];
    const label = numberedJobLabel(calendarJobsById(schedule.jobs).get(shift.jobId));
    if (!window.confirm(`Delete the ${label} shift on ${formatDay(shift.startDate)}, ${shiftTimeLabel(shift)}?`)) return;
    schedule.shifts.splice(index, 1);
    persist();
    renderSchedule();
    shiftEditor.close();
    shiftFeedback.textContent = "Shift deleted.";
  });
}

if (typeof module !== "undefined") {
  module.exports = {
    STORAGE_KEY, localDateKey, isDateKey, adjacentMonth, monthDays, sameDayTimeIssue, shiftTimeIssue, suggestedShiftEnd,
    shiftDayParts, agendaEntries, shiftConflict, addShifts, editShift, editShifts,
    reportWeek, reportMonth, reportRangeIssue, reportJobEntries, reportTotals, formatScheduledMinutes,
    shouldRefreshShiftDraft, activeJobNameTaken, resolveJobName, calendarJobsById, activeJobOptions, jobListEntries,
    jobTextColor, parseScheduleBackup, formatScheduleBackup, loadSchedule, saveSchedule,
  };
}
if (typeof document !== "undefined") startApp();
