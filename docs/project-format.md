# Project format

A project is a folder you can keep in version control:

| Path            | Content                                                                                         | Commit it? |
| --------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| `project.json`  | Model, scenarios and run settings. Canonical JSON: sorted keys, 2-space indent, final newline.  | Yes        |
| `layout.json`   | Positions and visuals.                                                                          | Yes        |
| `dynamics.json` | System dynamics and agent-based parts, their couplings and diagram positions; absent when none. | Yes        |
| `assets/`       | Imported files (3D models, images, CSV data).                                                   | Yes        |
| `runs/`         | Stored results, one folder per run or experiment (see below).                                   | No         |
| `.gitignore`    | Written on first save if the folder has none.                                                   | Yes        |

Each stored result is `runs/<id>/manifest.json` plus `summary.json`, where the id is `run_…` or `exp_…` with a millisecond timestamp. The newest 50 are kept (`torvel serve --keep-results <n>`); `results.list` and `results.get` read them back after reopening.

Saves are atomic (temp file, fsync, rename, directory fsync) and skip files whose bytes did not change. The canonical project hash (`hashProjectDir`) covers `project.json`, `layout.json`, `dynamics.json` (when it holds anything) and `assets/` only, so stored results never change it.

The `.gitignore` Torvel writes:

```gitignore
# Torvel: stored simulation results are regenerable from the model.
runs/
# Temp files left by an interrupted save.
.*.tmp
```

Crash-recovery copies of unsaved work never go into the project folder. They live in the per-user app data folder as `recovery/<sha256(absolute project path)>.json`: `~/Library/Application Support/Torvel` on macOS, `%APPDATA%\Torvel` on Windows, `$XDG_DATA_HOME/Torvel` (default `~/.local/share/Torvel`) on Linux, or `$TORVEL_DATA_DIR` when set. `project.open` offers a copy only when it is newer than the saved `project.json`.
