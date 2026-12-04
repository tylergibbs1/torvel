# Project format

A project is a folder you can keep in version control:

| Path            | Content                                                                                         | Commit it? |
| --------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| `project.json`  | Model, scenarios and run settings. Canonical JSON: sorted keys, 2-space indent, final newline.  | Yes        |
| `layout.json`   | Positions and visuals.                                                                          | Yes        |
| `dynamics.json` | System dynamics and agent-based parts, their couplings and diagram positions; absent when none. | Yes        |
| `tables/`       | One CSV per model table (`<id>.csv`): a header of column names, then the rows.                  | Yes        |
| `assets/`       | Imported files (3D models, images, CSV data).                                                   | Yes        |
| `runs/`         | Stored results, one folder per run or experiment (see below).                                   | No         |
| `.gitignore`    | Written on first save if the folder has none.                                                   | Yes        |

Each stored result is `runs/<id>/manifest.json` plus `summary.json`, where the id is `run_…` or `exp_…` with a millisecond timestamp. The newest 50 are kept (`torvel serve --keep-results <n>`); `results.list` and `results.get` read them back after reopening.

A model table in `project.json` keeps its columns, its `file` and the `sha256` of that file's bytes; the rows are in the file, so a spreadsheet or a diff tool reads them directly. On save the table files are written before `project.json`, and files of deleted tables are removed after it. A file edited outside Torvel is read as it is now: `project.open` names it in `tablesChangedOnDisk` and the project counts as unsaved until the next save records the new hash. A header that does not match the columns, or a number column cell that is not a number, refuses to load (`malformed_file`). Projects written with rows inside `project.json` load unchanged and move their rows to files on the next save. In memory a table always holds its rows, so the model hash (and every run's `modelHash`) covers the data however it was stored.

Saves are atomic (temp file, fsync, rename, directory fsync) and skip files whose bytes did not change. The canonical project hash (`hashProjectDir`) covers `project.json`, `layout.json`, `dynamics.json` (when it holds anything), the table rows and `assets/` only, so stored results never change it.

The `.gitignore` Torvel writes:

```gitignore
# Torvel: stored simulation results are regenerable from the model.
runs/
# Temp files left by an interrupted save.
.*.tmp
```

Crash-recovery copies of unsaved work never go into the project folder. They live in the per-user app data folder as `recovery/<sha256(absolute project path)>.json`: `~/Library/Application Support/Torvel` on macOS, `%APPDATA%\Torvel` on Windows, `$XDG_DATA_HOME/Torvel` (default `~/.local/share/Torvel`) on Linux, or `$TORVEL_DATA_DIR` when set. `project.open` offers a copy only when it is newer than the saved `project.json`.

## Viewer parameters

`project.json` may list `viewerParameters`: the fields someone who opens the project read-only may change. Each names one object field (`objectId`, `path`), a typed `range` (`{ "kind": "number", "min", "max", "integer" }`) and optionally the `scenarios` it applies to (every scenario when absent). Validation refuses a range whose either end makes the model invalid, so a viewer can never break it. `viewer.allow` and `viewer.disallow` edit the list; the key is absent when the list is empty.

A viewer's changes (`viewer.set`) never touch the folder. They live in the server session, per scenario, and runs and experiments of that scenario use them. `viewer.export_scenario` writes them as one scenario JSON file (the scenario's own patches, then the changes) that the owner can pass to `scenario.create`.
