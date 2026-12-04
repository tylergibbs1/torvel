# Running replications on other machines

Large experiments and studies can run their replications on the user's other machines. The results are byte-identical to a local run with the same seeds, so nothing about reading them changes.

## What the user does first

The user, not you, starts each worker: `torvel worker key worker.key` once (the coordinator needs a copy of this file), `torvel worker identity worker.identity` on each worker machine (it prints the fingerprint), then `torvel worker --key-file worker.key --identity worker.identity --host 0.0.0.0`. Ask for each worker's URL and fingerprint and where the key file is; never ask them to paste the key.

## Steps

1. `workers_connect {url, keyFile, fingerprint}` for each worker (`https://`). The reply lists every connected worker and the total `concurrency`.
2. `workers_list {}` shows where runs go: `runsOn` is `remote` while any worker is connected, `local` otherwise.
3. Run as usual: `experiment_run`, `experiment_study` and `simulation_start` with several replications all use the workers.
4. `workers_disconnect {url}` when done, so later runs go back to this machine.

## Known traps

- `not_available` from `workers_connect` names the cause: the worker is unreachable, refused the key, or runs a different Torvel build. Coordinator and workers must run the same build; say which one differs.
- `keyFile` must be inside the folders this connection may read, like any other path.
- A fingerprint error means the certificate is not the one the worker printed: do not retry with another fingerprint, ask the user to check it on the worker.
- `http://` works only for a worker on this machine started with `--insecure-local`; any other `http://` URL is refused.
