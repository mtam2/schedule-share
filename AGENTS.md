# Schedule Share — Agent Guide

## Keep the app small and offline

- Use plain HTML, CSS, and JavaScript. Do not add runtime dependencies, CDN assets, accounts, or a backend.
- Keep Calendar and Reports in the same HTML document, backed by the same saved state. Use `index.html`, `style.css`, and `app.js` for development; `build.sh` should produce `dist/schedule-share.html` for offline use.
- Store versioned state in `localStorage`. Preserve existing data on invalid imports, confirm before restoring over saved data, and tell the user if saving fails. Never upload schedule data.
- Design for phones and keyboards. Give controls accessible names and visible focus, and identify jobs by label as well as color.

## Protect scheduling and reporting rules

- Use stable IDs to link shifts to jobs. Changing a job's defaults must not rewrite shifts. Archiving a job must preserve its shifts and report history.
- Store local calendar dates and wall-clock times. Require explicit next-day endings, and use integer minutes for scheduled duration rather than elapsed timestamps. Keep payroll and actual hours worked out of scheduled-hour totals.
- Treat report start and end dates as inclusive. Count only the minutes of a shift that fall inside the report period, including overnight carryover. Count overlapping shifts independently.

## Verify changes

- Keep date and report calculations separate from rendering so they can be tested directly. For calculation changes, cover overnight splits, month/year boundaries, and daylight-saving transitions.
- For user-facing changes, check the affected flow at a narrow viewport and with a keyboard. For persistence and import changes, verify reload and confirm invalid data does not overwrite existing state.
- Once the build script exists, run `./build.sh` after changes that affect the standalone file and open `dist/schedule-share.html` offline to verify the affected flow. Report any checks you could not run.

## Commits

- Make each commit one coherent change that leaves the project usable and its checks passing. Keep a behavior change with its tests. Split unrelated changes and pure preparatory refactors when each can stand on its own; don't split a change that must land atomically.
- Inspect `git diff --staged` before committing. Run the checks relevant to the change and report any you couldn't run.
- Use a short, imperative subject in sentence case with no trailing period. Name the specific change (`Count overnight hours in both report dates`), not the implementation detail or a vague category (`Update reports`).
- Add a body after a blank line if the reason, trade-off, or scope isn't obvious. Explain why the change is needed rather than listing edited files. Say a commit prepares for later work only if that work depends on it.
- Check every claim against that commit's diff, including after a reword or squash. Narrow a fix's subject if it handles only some cases. Link a relevant issue or PR if one exists; don't invent references.
