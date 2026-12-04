---
name: torvel-reporting
description: Turn a suspected Torvel bug into a small, reproducible, privacy-safe report, and file it only with the user's approval; record datasets, statistics and dashboards and export an HTML report. Read this when a tool fails unexpectedly, a result looks wrong, or the user wants results to read or share.
---

# Reporting a problem with Torvel

A useful report is one a maintainer can run in a minute. Most of the work is making the problem small and making sure it is Torvel's fault, not the model's.

## Workflow

1. **Record what you saw.** Call `system_version {}` for the version and commit. If the problem is the connection (unauthorized, server unreachable, tools missing), `system_doctor {}` checks the install and each agent client's config and says how to fix each finding; it never shows tokens. Copy the exact error result (`code`, `message`, `next`) or the exact numbers that look wrong. Do not paraphrase.
2. **Rule out the model.** Many surprises are model mistakes. Run `model_validate {}` and read the warnings. For a number that looks wrong, work out what it should be by hand (arrival rate, service time ÷ capacity, utilization) and say how far apart the two are. A result inside its confidence interval of the hand value is not a bug. Before calling a mean wrong, check its series and distribution (`results_series`, `results_distribution`; see `reference.md`): a long tail or an unsettled warm-up explains many surprises.
3. **Reproduce from scratch.** In a fresh project (`project_new {name}`), rebuild only what the problem needs with one `model_apply`. Use a fixed seed (`simulation_start {seed: 1}`), and the fewest replications and shortest horizon that still show it.
4. **Minimise.** Drop objects, ops and settings one at a time and re-run. Keep a step only if the problem disappears without it. Stop when every remaining step matters.
5. **Collect the trail.** `audit_list {limit: 20}` shows the commands that led up to it; include the relevant lines, not the whole log.
6. **Protect the user.** Never attach the user's project, data CSVs or screenshots of them unless they say so. Replace private paths, names of their sites, products and people with neutral ones. The minimal script from step 4 usually needs none of their data.
7. **Check for duplicates.** Search the existing issues for the error code and the command name before writing a new one.
8. **Ask, then file.** Show the user the finished report (template in `reference/report-template.md`) and file it only after they approve. If they decline, give them the text to keep.

## What not to report as a bug

- A `conflict` error after the user edited the model: that is the revision check working.
- `permission_denied`: the agent lacks a scope; ask the user for it.
- An experiment verdict of `no-difference`: that is a finding about the model.

## Results to read or share

Datasets, user statistics, dashboards, the HTML report and the run database each have a short guide and a worked example in `reference.md` ("Recording more, and handing results to a person").
