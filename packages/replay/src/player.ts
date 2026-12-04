// The replay player. scripts/gen-replay-player.ts strips its types into player.gen.ts, and
// replayHtml inlines that script into the exported file, so it must not import anything at run
// time: only `import type`. It reads the data from <script id="replay-data">, draws the floor top
// down or in 3D, and plays the stays back. It never simulates: every position follows from the
// recorded stays.
import type { ReplayData, ReplayObject } from "./data.ts";

type Vec = { x: number; y: number; z: number };
type EntityState = "waiting" | "working" | "blocked" | "moving";

interface Placed {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly state: EntityState;
}

const SLOT = 0.6;
const ENTITY_RADIUS = 0.22;
const BUCKETS = 256;
const SPEEDS = [1, 10, 60, 300, 1800, 3600] as const;

function element<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`replay page is missing #${id}`);
  return el as T;
}

const data = JSON.parse(element("replay-data").textContent ?? "null") as ReplayData;
const canvas = element<HTMLCanvasElement>("stage");
const context = canvas.getContext("2d");
if (context === null) throw new Error("no 2D canvas");
const ctx: CanvasRenderingContext2D = context;
const playButton = element<HTMLButtonElement>("play");
const seek = element<HTMLInputElement>("seek");
const clock = element<HTMLOutputElement>("clock");
const speedSelect = element<HTMLSelectElement>("speed");
const recordButton = element<HTMLButtonElement>("record");
const viewButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-view]")];
const themeButton = element<HTMLButtonElement>("theme");

// ---------- time index ----------

const stays = data.stays;
const count = stays.inMs.length;
const span = Math.max(1, data.toMs - data.fromMs);
const bucketOf = (t: number) =>
  Math.min(BUCKETS - 1, Math.max(0, Math.floor(((t - data.fromMs) / span) * BUCKETS)));
const buckets: number[][] = Array.from({ length: BUCKETS }, () => []);
for (let i = 0; i < count; i++) {
  const out = stays.outMs[i] ?? -1;
  const first = bucketOf(stays.inMs[i] ?? 0);
  const last = bucketOf(out === -1 ? data.toMs : out);
  for (let b = first; b <= last; b++) buckets[b]?.push(i);
}
const pathOf = new Map(data.paths.map((p) => [p.object, p.points]));

function along(points: readonly { x: number; y: number }[], f: number): { x: number; y: number } {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as { x: number; y: number };
    const b = points[i] as { x: number; y: number };
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(l);
    total += l;
  }
  let left = Math.min(1, Math.max(0, f)) * total;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as { x: number; y: number };
    const b = points[i] as { x: number; y: number };
    const l = lengths[i - 1] ?? 0;
    if (left <= l || i === points.length - 1) {
      const g = l === 0 ? 0 : Math.min(1, left / l);
      return { x: a.x + (b.x - a.x) * g, y: a.y + (b.y - a.y) * g };
    }
    left -= l;
  }
  return points[0] ?? { x: 0, y: 0 };
}

/** Where every entity is at `t`, and how many each sink and queue holds then. */
function positionsAt(t: number): { entities: Placed[]; counts: Map<number, number> } {
  const byObject = new Map<number, number[]>();
  for (const i of buckets[bucketOf(t)] ?? []) {
    const inMs = stays.inMs[i] ?? 0;
    const out = stays.outMs[i] ?? -1;
    if (inMs > t || (out !== -1 && t >= out)) continue;
    const o = stays.object[i] ?? 0;
    const list = byObject.get(o);
    if (list) list.push(i);
    else byObject.set(o, [i]);
  }
  const entities: Placed[] = [];
  const counts = new Map<number, number>();
  for (const [o, list] of byObject) {
    const object = data.objects[o] as ReplayObject;
    if (object.role === "sink" || object.role === "queue") counts.set(o, list.length);
    if (object.role === "sink") continue;
    const p = object.placement;
    if (p === null) continue;
    list.sort((a, b) => (stays.inMs[a] ?? 0) - (stays.inMs[b] ?? 0) || a - b);
    const path = pathOf.get(o);
    const cols = Math.max(1, Math.floor(p.width / SLOT));
    const rows = Math.max(1, Math.floor(p.depth / SLOT));
    const angle = (p.rotation * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let slot = 0;
    for (const i of list) {
      const inMs = stays.inMs[i] ?? 0;
      const done = stays.doneMs[i] ?? -1;
      const working = done !== -1 ? t < done : false;
      const blocked = done !== -1 && t >= done;
      if (path && done > inMs && t < done) {
        const at = along(path, (t - inMs) / (done - inMs));
        entities.push({ x: at.x, y: at.y, z: p.height, state: "moving" });
        continue;
      }
      const col = slot % cols;
      const row = Math.floor(slot / cols) % rows;
      const layer = Math.floor(slot / (cols * rows));
      slot++;
      const lx = -p.width / 2 + (p.width - (cols - 1) * SLOT) / 2 + col * SLOT;
      const ly = -p.depth / 2 + (p.depth - (rows - 1) * SLOT) / 2 + row * SLOT;
      entities.push({
        x: p.x + lx * cos - ly * sin,
        y: p.y + lx * sin + ly * cos,
        z: p.height + layer * SLOT,
        state: blocked ? "blocked" : working ? "working" : "waiting",
      });
    }
  }
  return { entities, counts };
}

function walkersAt(t: number): Placed[] {
  const out: Placed[] = [];
  const w = data.walks;
  for (let i = 0; i < w.startMs.length; i++) {
    const start = w.startMs[i] ?? 0;
    const end = w.endMs[i] ?? 0;
    if (t < start || t >= end) continue;
    const a = data.objects[w.from[i] ?? 0]?.placement;
    const b = data.objects[w.to[i] ?? 0]?.placement;
    if (!a || !b) continue;
    const f = end === start ? 1 : (t - start) / (end - start);
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: 0, state: "moving" });
  }
  return out;
}

// ---------- colours ----------

let palette: Record<string, string> = {};
function readPalette(): void {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(`--${name}`).trim();
  palette = {
    floor: v("surface-1"),
    grid: v("grid-minor"),
    object: v("surface-3"),
    objectSide: v("raised"),
    line: v("line-control"),
    text: v("text"),
    muted: v("text-muted"),
    area: v("accent"),
    waiting: v("state-idle"),
    working: v("state-busy"),
    blocked: v("state-blocked"),
    moving: v("state-starved"),
    walker: v("accent"),
  };
}

// ---------- camera ----------

let view: "top" | "3d" = "top";
const floor = data.floor;
const centre = { x: floor.x + floor.width / 2, y: floor.y + floor.depth / 2 };
const plan = { scale: 1, panX: 0, panY: 0 };
const orbit = { yaw: -0.6, pitch: 0.75, distance: Math.max(floor.width, floor.depth) * 0.8 };
let cssWidth = 0;
let cssHeight = 0;

function fitTop(): void {
  const margin = 32;
  plan.scale = Math.min(
    (cssWidth - 2 * margin) / Math.max(1, floor.width),
    (cssHeight - 2 * margin) / Math.max(1, floor.depth),
  );
  plan.panX = cssWidth / 2 - centre.x * plan.scale;
  plan.panY = cssHeight / 2 - centre.y * plan.scale;
}

const toTop = (x: number, y: number) => ({
  x: x * plan.scale + plan.panX,
  y: y * plan.scale + plan.panY,
});

/** Perspective projection of a world point (z up); null behind the camera. */
function project(p: Vec): { x: number; y: number; depth: number; scale: number } | null {
  const cp = Math.cos(orbit.pitch);
  const eye = {
    x: centre.x + orbit.distance * cp * Math.sin(orbit.yaw),
    y: centre.y + orbit.distance * cp * Math.cos(orbit.yaw),
    z: orbit.distance * Math.sin(orbit.pitch),
  };
  const f = norm({ x: centre.x - eye.x, y: centre.y - eye.y, z: -eye.z });
  const r = norm(cross(f, { x: 0, y: 0, z: 1 }));
  const u = cross(r, f);
  const d = { x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z };
  const depth = dot(d, f);
  if (depth < 0.1) return null;
  const focal = (cssHeight * 0.9) / (2 * Math.tan(0.45));
  const scale = focal / depth;
  return {
    x: cssWidth / 2 + dot(d, r) * scale,
    y: cssHeight / 2 - dot(d, u) * scale,
    depth,
    scale,
  };
}
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec, b: Vec): Vec => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

// ---------- drawing ----------

function corners(p: NonNullable<ReplayObject["placement"]>): { x: number; y: number }[] {
  const angle = (p.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx = 0, sy = 0]) => {
    const lx = (sx * p.width) / 2;
    const ly = (sy * p.depth) / 2;
    return { x: p.x + lx * cos - ly * sin, y: p.y + lx * sin + ly * cos };
  });
}

function drawTop(t: number): void {
  const a = toTop(floor.x, floor.y);
  ctx.fillStyle = palette.floor ?? "";
  ctx.fillRect(a.x, a.y, floor.width * plan.scale, floor.depth * plan.scale);
  ctx.strokeStyle = palette.grid ?? "";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.ceil(floor.x); x <= floor.x + floor.width; x++) {
    const p = toTop(x, floor.y);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x, p.y + floor.depth * plan.scale);
  }
  for (let y = Math.ceil(floor.y); y <= floor.y + floor.depth; y++) {
    const p = toTop(floor.x, y);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + floor.width * plan.scale, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = palette.area ?? "";
  for (const area of data.areas) {
    const p = toTop(area.x, area.y);
    ctx.strokeRect(p.x, p.y, area.width * plan.scale, area.depth * plan.scale);
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = palette.line ?? "";
  ctx.lineWidth = 2;
  for (const path of data.paths) {
    trace(path.points.map((pt) => toTop(pt.x, pt.y)));
    ctx.stroke();
  }
  const { entities, counts } = positionsAt(t);
  ctx.lineWidth = 1;
  data.objects.forEach((o, i) => {
    if (o.placement === null) return;
    const cs = corners(o.placement).map((c) => toTop(c.x, c.y));
    trace(cs);
    ctx.closePath();
    ctx.fillStyle = palette.object ?? "";
    ctx.fill();
    ctx.stroke();
    const at = toTop(o.placement.x, o.placement.y + o.placement.depth / 2);
    labels.push({ text: labelText(o, counts.get(i)), x: at.x, y: at.y + 4, depth: 0 });
  });
  for (const e of [...entities, ...walkersAt(t)]) {
    const p = toTop(e.x, e.y);
    dotAt(p.x, p.y, Math.max(2.5, ENTITY_RADIUS * plan.scale), e.state);
  }
}

interface Label {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** Nearer labels win a collision. */
  readonly depth: number;
}

/** Names waiting to be drawn this frame, after the scene, so none hides under a box. */
const labels: Label[] = [];

const labelText = (o: ReplayObject, held: number | undefined) =>
  held === undefined ? o.name : `${o.name} · ${held}`;

/** Draws the frame's labels nearest first, leaving out any that would overlap one drawn. */
function drawLabels(): void {
  ctx.font = "12px Inter, ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = palette.muted ?? "";
  const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (const l of labels.sort((a, b) => a.depth - b.depth)) {
    const w = ctx.measureText(l.text).width;
    const box = { x0: l.x - w / 2 - 2, x1: l.x + w / 2 + 2, y0: l.y - 1, y1: l.y + 15 };
    if (taken.some((t) => t.x0 < box.x1 && box.x0 < t.x1 && t.y0 < box.y1 && box.y0 < t.y1)) {
      continue;
    }
    taken.push(box);
    ctx.fillText(l.text, l.x, l.y);
  }
  labels.length = 0;
}

function dotAt(x: number, y: number, r: number, state: EntityState): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = palette[state] ?? "";
  ctx.fill();
}

function draw3d(t: number): void {
  // Floor
  const fc = [
    { x: floor.x, y: floor.y, z: 0 },
    { x: floor.x + floor.width, y: floor.y, z: 0 },
    { x: floor.x + floor.width, y: floor.y + floor.depth, z: 0 },
    { x: floor.x, y: floor.y + floor.depth, z: 0 },
  ].map(project);
  if (fc.every((p) => p !== null)) {
    trace(fc);
    ctx.closePath();
    ctx.fillStyle = palette.floor ?? "";
    ctx.fill();
  }
  ctx.strokeStyle = palette.line ?? "";
  ctx.lineWidth = 2;
  for (const path of data.paths) {
    ctx.beginPath();
    let started = false;
    for (const pt of path.points) {
      const p = project({ x: pt.x, y: pt.y, z: 0.02 });
      if (p === null) continue;
      if (started) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
      started = true;
    }
    ctx.stroke();
  }
  type Drawable = { depth: number; draw: () => void };
  const items: Drawable[] = [];
  const { entities, counts } = positionsAt(t);
  data.objects.forEach((o, i) => {
    const p = o.placement;
    if (p === null) return;
    const base = corners(p);
    const lo = base.map((c) => project({ ...c, z: 0 }));
    const hi = base.map((c) => project({ ...c, z: p.height }));
    const mid = project({ x: p.x, y: p.y, z: p.height / 2 });
    if (mid === null || lo.some((c) => c === null) || hi.some((c) => c === null)) return;
    const L = lo as { x: number; y: number }[];
    const H = hi as { x: number; y: number }[];
    items.push({
      depth: mid.depth,
      draw: () => {
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.line ?? "";
        for (let k = 0; k < 4; k++) {
          const a = L[k] as { x: number; y: number };
          const b = L[(k + 1) % 4] as { x: number; y: number };
          const c = H[(k + 1) % 4] as { x: number; y: number };
          const d = H[k] as { x: number; y: number };
          // Screen-space winding: draw only faces turned towards the camera.
          if ((b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) > 0) continue;
          poly([a, b, c, d], palette.objectSide ?? "");
        }
        poly(H, palette.object ?? "");
        const above = project({ x: p.x, y: p.y, z: p.height + 0.3 });
        if (above) {
          labels.push({
            text: labelText(o, counts.get(i)),
            x: above.x,
            y: above.y - 18,
            depth: above.depth,
          });
        }
      },
    });
  });
  for (const e of [...entities, ...walkersAt(t)]) {
    const p = project({ x: e.x, y: e.y, z: e.z + ENTITY_RADIUS });
    if (p === null) continue;
    items.push({
      depth: p.depth - 0.01,
      draw: () => dotAt(p.x, p.y, Math.max(2, ENTITY_RADIUS * p.scale), e.state),
    });
  }
  items.sort((a, b) => b.depth - a.depth);
  for (const item of items) item.draw();
}

/** Starts a path through `points` (screen coordinates). */
function trace(points: readonly { x: number; y: number }[]): void {
  ctx.beginPath();
  for (const [i, p] of points.entries()) {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
}

function poly(points: readonly { x: number; y: number }[], fill: string): void {
  trace(points);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
}

// ---------- playback ----------

let now = data.fromMs;
let playing = false;
let speed: number = SPEEDS[SPEEDS.length - 1] ?? 3600;
let last = 0;

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const hms = [Math.floor((s % 86_400) / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return d > 0 ? `${d}d ${hms}` : hms;
}

function render(): void {
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  if (view === "top") drawTop(now);
  else draw3d(now);
  drawLabels();
  clock.value = formatTime(now);
  seek.value = String(now);
}

function frame(at: number): void {
  if (playing) {
    now = Math.min(data.toMs, now + ((at - last) / 1000) * speed * 1000);
    if (now >= data.toMs) setPlaying(false);
  }
  last = at;
  render();
  if (playing) requestAnimationFrame(frame);
}

function setPlaying(on: boolean): void {
  if (on && now >= data.toMs) now = data.fromMs;
  playing = on;
  playButton.setAttribute("aria-pressed", String(on));
  playButton.textContent = on ? "Pause" : "Play";
  if (on) {
    last = performance.now();
    requestAnimationFrame(frame);
  } else if (recorder?.state === "recording") recorder.stop();
}

function resize(): void {
  const box = canvas.getBoundingClientRect();
  cssWidth = box.width;
  cssHeight = box.height;
  canvas.width = Math.round(box.width * devicePixelRatio);
  canvas.height = Math.round(box.height * devicePixelRatio);
  fitTop();
  render();
}

// ---------- input ----------

seek.min = String(data.fromMs);
seek.max = String(data.toMs);
seek.step = "1";
seek.addEventListener("input", () => {
  now = Number(seek.value);
  render();
});
playButton.addEventListener("click", () => setPlaying(!playing));
for (const s of SPEEDS) {
  const option = document.createElement("option");
  option.value = String(s);
  option.textContent = `${s}×`;
  speedSelect.append(option);
}
// Default: the whole window in about a minute, rounded to a listed speed.
speed = SPEEDS.find((s) => s * 60_000 >= span) ?? speed;
speedSelect.value = String(speed);
speedSelect.addEventListener("change", () => {
  speed = Number(speedSelect.value);
});
for (const button of viewButtons) {
  button.addEventListener("click", () => {
    view = button.dataset.view === "3d" ? "3d" : "top";
    for (const b of viewButtons) b.setAttribute("aria-pressed", String(b === button));
    render();
  });
}
themeButton.addEventListener("click", () => {
  const dark =
    document.documentElement.dataset.theme === "dark" ||
    (document.documentElement.dataset.theme !== "light" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "light" : "dark";
  readPalette();
  render();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  readPalette();
  render();
});

let drag: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", (e) => {
  drag = { x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointerup", () => {
  drag = null;
});
canvas.addEventListener("pointermove", (e) => {
  if (drag === null) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag = { x: e.clientX, y: e.clientY };
  if (view === "top") {
    plan.panX += dx;
    plan.panY += dy;
  } else {
    orbit.yaw -= dx * 0.005;
    orbit.pitch = Math.min(1.5, Math.max(0.15, orbit.pitch + dy * 0.005));
  }
  render();
});
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0015);
    if (view === "top") {
      const box = canvas.getBoundingClientRect();
      const mx = e.clientX - box.left;
      const my = e.clientY - box.top;
      plan.panX = mx - (mx - plan.panX) * factor;
      plan.panY = my - (my - plan.panY) * factor;
      plan.scale *= factor;
    } else orbit.distance = Math.max(2, orbit.distance / factor);
    render();
  },
  { passive: false },
);
document.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.key === " ") {
    e.preventDefault();
    setPlaying(!playing);
  }
});

// ---------- recording (WebM, the browser's own encoder) ----------

let recorder: MediaRecorder | null = null;
const webm = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(
  (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
);
if (webm === undefined || typeof canvas.captureStream !== "function") {
  recordButton.disabled = true;
  recordButton.title = "This browser cannot record a canvas to WebM.";
}
recordButton.addEventListener("click", () => {
  if (recorder?.state === "recording") {
    recorder.stop();
    return;
  }
  if (webm === undefined) return;
  const chunks: Blob[] = [];
  recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: webm });
  recorder.addEventListener("dataavailable", (e) => chunks.push(e.data));
  recorder.addEventListener("stop", () => {
    recordButton.textContent = "Record WebM";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
    link.download = `${data.title.replace(/[^\w.-]+/g, "-")}.webm`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  recorder.start();
  recordButton.textContent = "Stop recording";
  setPlaying(true);
});

readPalette();
new ResizeObserver(resize).observe(canvas);
resize();
