# Packaging the CLI

Two ways to run Torvel headless without a checkout: a single executable file, and a container image built around it. Both are build recipes only. Nothing here publishes a binary or an image.

## Single-file executable

```sh
pnpm build:binary            # → apps/cli/dist/bin/torvel (torvel.exe on Windows)
```

`apps/cli/scripts/build-binary.ts` bundles the CLI with esbuild into one CommonJS file and injects it into a copy of the `node` that runs the build (Node's single executable application support, with `postject`). The worker-thread script is inlined as a string, so experiments still run on all cores with nothing beside the file. The result is about 120 MB, nearly all of it Node.

- **One platform per build.** The executable is the build machine's own Node, so build on macOS, Linux and Windows separately (or use the container below for Linux).
- **Signing.** On macOS the build signs the file ad hoc so it runs locally. Sign it with your own identity, and notarize it, before giving it to anyone else.
- **What it does not include.** The workbench UI. `torvel serve` runs the API only unless you pass `--static <dir>` with a built `apps/web/dist`. `torvel doctor` reports the executable as the install.
- **Licences.** The file contains Node (MIT, with the notices in Node's `LICENSE`) and Torvel's dependencies (`THIRD-PARTY-NOTICES.md`). Ship both notices with it.
- `pnpm build:binary -- --bundle` stops after the bundle (`dist/bin/torvel.cjs`, run it with `node`).
- The commit it reports (`torvel system.version`) comes from git, or from `TORVEL_COMMIT` when set.

`apps/cli/test/binary.test.ts` builds the executable and checks that an experiment it runs gives the same result as the source CLI, and that `mcp setup` and `doctor` treat it as its own program.

## Container image

```sh
docker build -f apps/cli/Dockerfile --build-arg TORVEL_COMMIT=$(git rev-parse HEAD) -t torvel-cli .
```

`apps/cli/Dockerfile` builds the Linux executable in a Node 24 image and copies it into a distroless image (glibc and libstdc++, no shell), running as a non-root user with `/work` as its folder. The entry point is `torvel`, so arguments are CLI arguments.

Run a project's experiment headless and keep the stored results in the project folder:

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/my-project:/work" torvel-cli \
  run /work --scenario baseline --replications 20 --json
```

Run a JSON script (the same format as `torvel script`):

```sh
docker run --rm -v "$PWD:/work" torvel-cli script /work/sweep.json --json
```

Run a remote worker (see SECURITY.md, "Remote workers", before exposing one):

```sh
torvel worker key worker.key             # once; copy it to the coordinator too
torvel worker identity worker.identity   # per worker; prints the fingerprint, keep the file there
docker run --rm -p 7341:7341 -v "$PWD/worker.key:/keys/worker.key:ro" \
  -v "$PWD/worker.identity:/keys/worker.identity:ro" torvel-cli \
  worker --key-file /keys/worker.key --identity /keys/worker.identity --host 0.0.0.0 --port 7341
```

The coordinator then calls `workers.connect` with the worker's `https://` URL, the fingerprint and its own copy of the key. Coordinator and worker must be the same build: `workers.connect` refuses a worker whose commit differs. The files are read by the image's non-root user, so make them readable to it (`chmod 644` on a single-user machine, or `--user` with your own id).
