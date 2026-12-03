# Schedule Share

Schedule Share is a local shift calendar. Create jobs in **Jobs**, then select a date in **Calendar** to add or edit a shift. On a day with multiple shifts, choose which one to edit. Use **Add another shift** to add to a scheduled day, or **Add shifts** to enter the same shift on several dates. Choose any job color with the picker or enter a six-digit hex code. Scheduled days fill with the job color, and days with several jobs show a band for each. Entering a start time fills an empty end time eight hours later. You can override it; saved end times and job defaults are left alone. Select **Ends next day** if the shift ends after midnight or right at midnight. **Reports** totals scheduled hours (not hours actually worked or paid) for the selected dates and jobs, including overnight carryover.

Use **Bulk edit or delete shifts** to change or remove multiple existing shifts. Select a shift’s start date to toggle a single shift, or choose from a list when several shifts start that day. Selections carry across months. Blank fields and **Keep current** options leave those values unchanged. If any edit is invalid or would create a duplicate, no shifts are changed. To remove the selected shifts instead, choose **Delete** below the review list and confirm. Unselected shifts and jobs stay unchanged.

## Run or host it

- **Offline:** Run `./build.sh`, then open `dist/schedule-share.html` directly in your browser. The build inlines the CSS and JavaScript and doesn't need an internet connection.
- **Static hosting:** Publish `index.html`, `style.css`, and `app.js` together from the same directory (for example, the publishing branch's root on GitHub Pages). Or publish the standalone HTML as `index.html`. No backend or account is needed.

Saved schedules are tied to the browser profile and the app address or file location. Moving the standalone file, changing browsers, clearing site data, or switching between a hosted copy and a file may leave you with an empty calendar. Download a backup before switching.

## Back up or restore

Open **Settings → Backup and restore**. If saving fails, you can also download a backup directly from the warning on any tab.

1. **Download JSON backup** saves all jobs and shifts from the current tab, including unsaved changes. The file contains private schedule data. Keep it somewhere safe; the app never uploads it.
2. To restore, choose the file and select **Review saved restore**. The app validates the entire file before showing confirmation. **Replace saved schedule** replaces all jobs and shifts, not just matching ones. An invalid file or failed save leaves the current and saved schedules unchanged.
3. If storage can't be read or written, **Review session-only restore** is a separate option with its own confirmation. It changes only this tab. Download a backup before reloading or closing the tab, since the restored schedule and later edits won't be saved.

## Verified browsers

| Browser | Standalone offline checks |
| --- | --- |
| Chrome 157.0.8103.38 (Linux, headless, 320×740 mobile viewport) | Keyboard job/batch entry and date/time fields, overnight reports, JSON download/restore, visible focus and confirmation/cancel, reload persistence, invalid restore, simulated failed replacement write, blocked-storage session recovery, and delayed restore review while editing a job or shift. No horizontal overflow or HTTP(S) requests. The native file chooser was opened by keyboard and supplied a test file by automation. |
| Firefox 159.0.1 (Linux, headless, 488px content width) | Restore dialog opened by keyboard, visible duplicate-name labels and overnight agenda after reload, JSON download, no horizontal overflow or HTTP(S) resources. File selection was automated; storage failures weren't simulated in Firefox. |

Not tested on desktop Safari, Android Chrome, iOS Safari, physical mobile devices, or a deployed GitHub Pages site. Direct-file persistence may differ by browser and settings; if a reload doesn't retain your data, use the JSON backup and session-only fallback.

Run the Node checks with `TZ=UTC node --test tests/*.test.js` and `TZ=America/New_York node --test tests/*.test.js`.
