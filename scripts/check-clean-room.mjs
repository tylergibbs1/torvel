// Clean-room guards (docs/CLEAN-ROOM.md). Three checks over every tracked or
// unignored file:
//   trademark  vendor product names appear only on allowlisted files/lines
//   provenance every asset, sample and vendored file is covered by provenance.json,
//              and every bundled font/icon package has a THIRD-PARTY-NOTICES.md entry
//   format     no code reads or writes a proprietary simulation model format
//   notice     the Apache-2.0 NOTICE file exists and every original entry names its licence
// provenance.json is read together with provenance.pending/*.json: new entries go in a
// pending file of their own so parallel changes never conflict on one list, and
// `pnpm fold:pending` folds them in. An entry that appears twice fails.
// Before the real scan it plants one probe per guard and fails unless each
// guard reports its probe, so a broken guard cannot pass silently.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SELF = "scripts/check-clean-room.mjs";
const PROBE_DIR = "scripts/.clean-room-probe";
const PENDING_DIR = "provenance.pending";
const LISTS = ["original", "thirdParty", "bundled"];

const TRADEMARK = /anylogic|flexsim|plant\s*simulation|\barena\b|simio|automod/i;

/**
 * Where a vendor name may appear. `path` is a file, or a folder when it ends in "/".
 * With `lines`, only lines containing one of those strings are allowed in that file.
 * Every entry must still match something, so the list cannot rot.
 */
const ALLOW = [
  { path: "docs/CLEAN-ROOM.md", reason: "the policy names what it governs" },
  { path: "README.md", reason: "familiarity statement and trademark notice (nominative)" },
  { path: "THIRD-PARTY-NOTICES.md", reason: "trademark notice line" },
  { path: "CONTRIBUTING.md", reason: "contributor rules name the tools not to copy from" },
  { path: "AGENTS.md", reason: "agent rules name the tools not to copy from" },
  {
    path: "docs/PRD.md",
    reason: "competitive references and non-goals (nominative comparison)",
  },
  {
    path: "docs/DESIGN.md",
    reason: "the 'Familiar to AnyLogic users' section and design notes (nominative)",
  },
  {
    path: "packages/commands/src/design.generated.ts",
    reason: "generated mirror of docs/DESIGN.md served to agents",
  },
  { path: "docs/UI-ARCHITECTURE.md", reason: "familiarity notes (nominative)" },
  { path: "docs/PLAN.md", reason: "behaviour comparison in a changelog entry (nominative)" },
  { path: "docs/EXEMPLARS.md", reason: "familiarity notes and the clean-room rule (nominative)" },
  {
    path: "docs/audits/",
    reason: "design and conformance records that compare with the familiar tool (nominative)",
  },
  {
    path: "apps/web/keymaps/eclipse.json",
    lines: ["_provenance"],
    reason: "profile description says who it is familiar to",
  },
  {
    path: "apps/web/src/workspace/keymap.ts",
    lines: ["anylogic: "],
    reason: "legacy saved profile id mapped forward",
  },
  {
    path: "apps/web/test/workspace.test.ts",
    lines: ['parseKeymapName("anylogic")'],
    reason: "migration test for the legacy profile id",
  },
  {
    path: "apps/web/test/keymap-migration.test.ts",
    lines: ['saved("anylogic")'],
    reason: "migration test for the legacy profile id",
  },
  {
    path: "packages/model/src/expressions.ts",
    lines: ["triangular(min, max, mode)", "(min, max, mode)"],
    reason: "accepts the argument order users bring from another tool (interoperability)",
  },
  {
    path: "apps/web/src/workspace/canvas/wheel.ts",
    lines: ["AnyLogic scrolls on the wheel"],
    reason: "code comment describing observed behaviour (nominative)",
  },
  {
    path: "apps/web/src/workspace/layout/handles.ts",
    lines: ["AnyLogic-style plans"],
    reason: "code comment describing observed behaviour (nominative)",
  },
  {
    path: "apps/web/src/workspace/process/BlockNode.tsx",
    lines: ["AnyLogic-style ports"],
    reason: "code comment describing observed behaviour (nominative)",
  },
  {
    path: "apps/landing/src/sections/Views.tsx",
    lines: ["in AnyLogic, the blocks"],
    reason: "landing page familiarity statement (nominative)",
  },
  {
    path: "apps/landing/src/sections/Footer.tsx",
    lines: ["AnyLogic is a trademark of its owner"],
    reason: "landing page trademark notice",
  },
  {
    path: "apps/web/src/workspace/Toolbar.tsx",
    lines: ["AnyLogic shows run controls"],
    reason: "code comment describing observed behaviour (nominative)",
  },
];

/** Folders whose files are assets, samples or someone else's code. */
const ASSET_DIRS = new Set([
  "icons",
  "images",
  "img",
  "fonts",
  "brand",
  "samples",
  "public",
  "assets",
  // Preset numbers (vehicle classes and the like) must say they were invented, not copied.
  "presets",
]);
const VENDOR_DIRS = new Set(["vendor", "vendored", "third_party", "third-party", "external"]);
const MEDIA =
  /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|icns|woff2?|ttf|otf|eot|glb|gltf|obj|fbx|stl|hdr|exr|mp3|mp4|webm|wav|ogg|pdf)$/i;
/** Dependencies that ship assets (fonts, icon sets) into the built app. */
const ASSET_PACKAGE = /font|icon|lucide|emoji/i;

/** A string literal naming a proprietary model file, or a format's signature. */
const PROPRIETARY_FORMAT = [
  /["'`][^"'`\n]*\.(alpx?|fsm|fsx|spp|psobj|spfx|spf|doe)\b[^"'`\n]*["'`]/i,
  /AnyLogicWorkspace|<\s*AnyLogic|FlexSimModel|SimioProject/,
];
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rs|go|java|kt|swift)$/;
const TEXT =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|md|mdx|txt|html|css|yml|yaml|toml|grit|py|rs|go|java|kt|swift|sh|svg)$|(^|\/)[^./]+$/;

const listFiles = () =>
  execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((f) => f !== "" && existsSync(f) && !f.startsWith(".claude/") && f !== SELF);

const covers = (entry, file) =>
  entry.path.endsWith("/") ? file.startsWith(entry.path) : file === entry.path;
const segments = (file) => file.split("/").slice(0, -1);

function checkTrademarks(files) {
  const problems = [];
  const used = new Set();
  for (const file of files.filter((f) => TEXT.test(f))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!TRADEMARK.test(line)) return;
      const entry = ALLOW.find(
        (e) => covers(e, file) && (!e.lines || e.lines.some((l) => line.includes(l))),
      );
      if (entry) used.add(entry);
      else
        problems.push(
          `${file}:${i + 1} names a vendor product. Rewrite it in general DES terms, or add an allowlist entry with a reason in ${SELF}.`,
        );
    });
  }
  return { problems, used };
}

const keyOf = (list, entry) => `${list}:${entry.package ?? entry.path}`;

/** provenance.json plus every pending file in `pendingDirs`, and the entries that appear twice. */
function loadManifest(pendingDirs) {
  const sources = [["provenance.json", JSON.parse(readFileSync("provenance.json", "utf8"))]];
  for (const dir of pendingDirs.filter((d) => existsSync(d)))
    for (const name of readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .sort())
      sources.push([`${dir}/${name}`, JSON.parse(readFileSync(`${dir}/${name}`, "utf8"))]);
  const manifest = Object.fromEntries(LISTS.map((l) => [l, []]));
  const seen = new Map();
  const problems = [];
  for (const [source, data] of sources)
    for (const list of LISTS)
      for (const entry of data[list] ?? []) {
        const key = keyOf(list, entry);
        if (seen.has(key))
          problems.push(
            `${source}: ${list} entry ${entry.package ?? entry.path} is already in ${seen.get(key)}; keep one.`,
          );
        else seen.set(key, source);
        manifest[list].push(entry);
      }
  return { manifest, problems };
}

function checkNotice(manifest) {
  const problems = [];
  if (!existsSync("NOTICE"))
    problems.push("NOTICE is missing. Apache-2.0 redistributors carry it forward; restore it.");
  for (const entry of manifest.original)
    if (typeof entry.licence !== "string" || entry.licence === "")
      problems.push(
        `provenance.json: original entry ${entry.path} needs a "licence" (an SPDX id such as Apache-2.0).`,
      );
  return { problems };
}

function checkProvenance(files, manifest) {
  const notices = readFileSync("THIRD-PARTY-NOTICES.md", "utf8");
  const headings = new Set(notices.match(/^## .+$/gm)?.map((h) => h.slice(3).trim()) ?? []);
  const problems = [];
  const used = new Set();
  for (const entry of manifest.thirdParty)
    if (!headings.has(entry.notice) || !notices.includes(entry.source))
      problems.push(
        `provenance.json: ${entry.path} needs a "## ${entry.notice}" section with ${entry.source} in THIRD-PARTY-NOTICES.md.`,
      );
  const entries = [...manifest.original, ...manifest.thirdParty];
  for (const file of files) {
    const dirs = segments(file);
    const isAsset = MEDIA.test(file) || dirs.some((d) => ASSET_DIRS.has(d));
    const isVendored = dirs.some((d) => VENDOR_DIRS.has(d));
    if (!isAsset && !isVendored) continue;
    const entry = entries.find((e) => covers(e, file));
    if (entry) used.add(entry);
    else
      problems.push(
        `${file} is an asset, sample or vendored file with no provenance. Add it to provenance.json (original, or thirdParty with a THIRD-PARTY-NOTICES.md section).`,
      );
  }
  for (const entry of entries)
    if (!used.has(entry))
      problems.push(`provenance.json: ${entry.path} matches no file; remove it.`);

  const bundled = new Map(manifest.bundled.map((b) => [b.package, b]));
  for (const pkg of files.filter((f) => f.endsWith("package.json"))) {
    const json = JSON.parse(readFileSync(pkg, "utf8"));
    for (const dep of Object.keys({ ...json.dependencies, ...json.devDependencies })) {
      if (!ASSET_PACKAGE.test(dep)) continue;
      const b = bundled.get(dep);
      if (!b)
        problems.push(
          `${pkg}: ${dep} ships assets. Add it to provenance.json "bundled" with a THIRD-PARTY-NOTICES.md section.`,
        );
      else if (!headings.has(b.notice) || !notices.includes(b.source))
        problems.push(
          `provenance.json: ${dep} needs a "## ${b.notice}" section with ${b.source} in THIRD-PARTY-NOTICES.md.`,
        );
    }
  }
  return { problems };
}

function checkFormats(files) {
  const problems = [];
  for (const file of files.filter((f) => CODE.test(f))) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (PROPRIETARY_FORMAT.some((re) => re.test(line)))
          problems.push(
            `${file}:${i + 1} refers to a proprietary model file format. Torvel does not read or write them (docs/CLEAN-ROOM.md).`,
          );
      });
  }
  return { problems };
}

function scan(pendingDirs) {
  const files = listFiles();
  const trademarks = checkTrademarks(files);
  const { manifest, problems: duplicates } = loadManifest(pendingDirs);
  return {
    trademark: trademarks.problems,
    provenance: [...duplicates, ...checkProvenance(files, manifest).problems],
    notice: checkNotice(manifest).problems,
    format: checkFormats(files).problems,
    unusedAllow: ALLOW.filter((e) => !trademarks.used.has(e)),
  };
}

// Probes: one file per guard that the guard must report.
const PROBES = {
  trademark: { file: `${PROBE_DIR}/probe.md`, text: "Imported from FlexSim.\n" },
  provenance: { file: `${PROBE_DIR}/icons/probe.svg`, text: "<svg/>\n" },
  presets: { file: `${PROBE_DIR}/presets/probe.ts`, text: "export const speed = 1;\n" },
  format: { file: `${PROBE_DIR}/probe.ts`, text: 'export const ext = "model.alpx";\n' },
  bundled: {
    file: `${PROBE_DIR}/package.json`,
    text: '{ "dependencies": { "@fontsource/probe-font": "1.0.0" } }\n',
  },
  duplicate: {
    file: `${PROBE_DIR}/${PENDING_DIR}/probe.json`,
    text: `${JSON.stringify({
      original: [{ path: "packages/fixtures/samples/", how: "probe", licence: "Apache-2.0" }],
    })}\n`,
  },
  unlicensed: {
    file: `${PROBE_DIR}/${PENDING_DIR}/probe-unlicensed.json`,
    text: `${JSON.stringify({ original: [{ path: `${PROBE_DIR}/icons/probe.svg`, how: "probe" }] })}\n`,
  },
};

let failed = false;
try {
  for (const { file, text } of Object.values(PROBES)) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
  const probed = scan([PENDING_DIR, `${PROBE_DIR}/${PENDING_DIR}`]);
  const fired = (list, file) => list.some((p) => p.startsWith(file));
  const expectations = [
    ["trademark", probed.trademark, PROBES.trademark.file],
    ["format", probed.format, PROBES.format.file],
    ["provenance (bundled packages)", probed.provenance, PROBES.bundled.file],
    ["provenance (preset numbers)", probed.provenance, PROBES.presets.file],
    ["provenance (duplicate pending entry)", probed.provenance, PROBES.duplicate.file],
    [
      "notice (original entry without a licence)",
      probed.notice,
      `provenance.json: original entry ${PROBE_DIR}/icons/probe.svg`,
    ],
  ];
  // The unlicensed probe entry covers the provenance probe, so probe that guard without it.
  rmSync(PROBES.unlicensed.file);
  if (!fired(scan([PENDING_DIR]).provenance, PROBES.provenance.file)) {
    console.error(
      `clean-room guard "provenance" did not fire on its probe ${PROBES.provenance.file}`,
    );
    failed = true;
  }
  for (const [guard, list, file] of expectations)
    if (!fired(list, file)) {
      console.error(`clean-room guard "${guard}" did not fire on its probe ${file}`);
      failed = true;
    }
} finally {
  rmSync(PROBE_DIR, { recursive: true, force: true });
}

const result = scan([PENDING_DIR]);
for (const p of [...result.trademark, ...result.provenance, ...result.format, ...result.notice]) {
  console.error(p);
  failed = true;
}
for (const e of result.unusedAllow) {
  console.error(`${SELF}: allowlist entry ${e.path} matches nothing; remove it.`);
  failed = true;
}
if (failed) process.exit(1);
console.log("clean-room guards fire and the tree is clean");
