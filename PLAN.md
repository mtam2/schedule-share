# Schedule Share — Build Plan

## Goal

Build a personal shift calendar that answers two questions: **When am I scheduled, and how many hours am I scheduled for at each job?** Make it quick to enter a roster from a phone without requiring an account.

Follow the approach of `../But-Did-I/` and `../What-Did-I-Do/`: plain HTML, CSS, and JavaScript; data stored locally; no runtime dependencies or server; and a standalone HTML build that works offline. Use separate **Calendar** and **Reports** views in the same HTML file so both work offline and read the same data.

## First release

### Calendar

- Open to the current month with previous/next month and Today controls. Each date shows labeled, color-coded shifts; selecting a date shows its full agenda. On small screens, keep the grid compact and show details below it.
- Add a shift from a date, or choose **Add shifts**, pick a job and time range once, tap multiple dates, and confirm. Show the selected dates and shift count before saving. Let users change months without losing their selection.
- Allow more than one shift on a day, including for different jobs. Skip exact duplicates with a clear message; warn about time overlaps without blocking them. Check for overlaps across midnight, including shifts carried over from the previous day. Shifts that only touch at an endpoint do not overlap, and an edited shift is not compared with itself. Edit, move, or delete one shift without changing the others added in the same batch.
- Show overnight shifts on their start date and mark their end as next day. Show a continuation in the next day's agenda so a user opening that day can see they're still scheduled.

### Jobs

- Create, rename, recolor, and archive jobs. Allow custom job colors and keep text legible against each color; never make color the only way to identify a job.
- Optionally save default start and end times per job to speed up entry. Defaults are same-day only and prefill new shifts without changing existing shifts. To schedule overnight, explicitly select **Ends next day**. Renaming or recoloring updates existing shift labels; archiving hides the job from new entry but keeps its shifts and reporting history.

### Reports

- Provide **This week**, **This month**, and **Custom range** controls, with an optional job filter. Use Monday–Sunday weeks initially. Require both custom dates and reject a start date after the end date. Treat both dates as inclusive.
- Show scheduled hours per job and a combined total. Include archived jobs in the results and job filter when they have scheduled time in range. The active filter controls both the combined total and the empty state; show an empty state when no shifts match. Label the totals **scheduled hours**, not hours worked or paid.
- Count only the time inside the selected period. For example, a Saturday 19:00–Sunday 07:00 shift contributes 5 hours to a Saturday-only report and 7 hours to a Sunday-only report. Sum integer minutes, then display hours and minutes. Overlapping shifts count independently, so the combined total can exceed elapsed time.
- Treat shift dates and times as local wall-clock entries: 19:00–07:00 is 12 scheduled hours even on a daylight-saving transition. No automatic break deductions or payroll calculations in the first release.

## Data and delivery

| Record | Fields |
| --- | --- |
| Job | Stable ID, name, color, optional default times, archived flag |
| Shift | Stable ID, job ID, local start date, start time, end time, ends-next-day flag |
| Saved state | Schema version, jobs, shifts |

Store dates as `YYYY-MM-DD` and times as `HH:mm`. Apply the same validation to single-day creation, batch creation, editing, and restore: a same-day end must be later than the start; a next-day end requires the explicit next-day flag and must be earlier than the start. Equal times are invalid, so every shift lasts more than zero and less than 24 hours. Keep date and report calculations separate from rendering. Use calendar-day arithmetic and minute offsets rather than dividing elapsed timestamps, so travel or DST doesn't silently change saved schedules or totals.

Use `index.html`, `style.css`, and `app.js` for development. A small `build.sh` should inline the assets into `dist/schedule-share.html`. Support static hosting on GitHub Pages as well as opening the standalone file directly. Save versioned state to `localStorage`; if saving fails, keep the current session usable and warn that changes aren't saved. Add a downloadable JSON backup. Validate the entire backup before asking for confirmation: reject unsupported schema versions, missing or invalid fields, duplicate job or shift IDs, shifts that reference missing jobs, impossible dates, and invalid shift times. When storage is available, write the full replacement in one operation and update the displayed state only after that write succeeds; failed validation or writes must leave existing data unchanged.

Explain that storage is tied to the browser and app location, and that backup files contain private schedule data. If storage is unavailable, let users export their current session and open a validated backup for a clearly labeled session-only restore, with confirmation before replacing the in-memory schedule. Make clear that session-only changes will be lost at reload unless exported.

## Build sequence

- [x] **1. Build the calendar and job editor.** Add navigation, job creation and customization, and single-day shift entry. Verify a shift's label, color, and times persist after reload. Check that the job editor is keyboard-operable, with accessible names and visible focus.
- [x] **2. Make roster entry fast.** Add multi-date selection, duplicate and overlap handling, overnight shifts, and individual shift editing. Test identical time validation across all entry paths and verify job defaults never silently create an overnight shift. Test prior-day carryover, touching endpoints, and editing without self-overlap warnings. Verify the flow by touch and keyboard, including selection across a month boundary.
- [x] **3. Add reports.** Build range presets, custom dates, and job filtering. Test missing and reversed dates, filtered totals and empty states, archived jobs in the filter, overnight splits, month/year boundaries, and DST-independent totals. Verify keyboard operation, accessible names, and visible focus on report controls.
- [x] **4. Package the offline release.** Add backup/restore, the standalone build, and a short README. Verify backup round trips and session-only recovery. With existing saved data, simulate an invalid import and a failed replacement write; in each case, verify the current view and a fresh reload still show the original data once storage is accessible. Check restore confirmation with a keyboard, including accessible names and visible focus. Test mobile layout, offline use, and standalone persistence across reloads on desktop Chrome, Firefox, and Safari, plus Android Chrome and iOS Safari. Record actual browser versions and results in the README, including where users need the backup fallback.

## Later, if useful

- **Sharing:** Export a chosen date range and selected jobs as a read-only schedule snapshot, with a preview of exactly what will be shared. This would be a copy, not a live link. Keep full backups separate from sharing exports.
- **Calendar export and faster entry:** Consider `.ics` export, reusable shift presets, and copying a week before adding recurring rules.
- **Out of scope for now:** Accounts, cloud sync, shared editing, shift swaps, and timesheets or payroll. Revisit live sharing only if static exports aren't enough.

## Next step

Run the standalone smoke tests on desktop Safari, Android Chrome, and iOS Safari when those browsers are available. The first-release implementation is complete; [README.md](README.md) records what was verified and what remains untested.
