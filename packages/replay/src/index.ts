import type { ReplayData } from "./data.ts";
import { PLAYER_JS } from "./player.gen.ts";

export type {
  ReplayArea,
  ReplayData,
  ReplayObject,
  ReplayPath,
  ReplayRole,
  ReplayStays,
  ReplayWalks,
} from "./data.ts";

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** JSON that cannot close the <script> element it sits in. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

// Colours are the design system's (docs/DESIGN.md) for the few roles the player draws.
const STYLE = `
:root{color-scheme:light;--canvas:#f6f6f7;--surface-1:#ffffff;--surface-2:#f4f4f5;--surface-3:#e9e9ec;--raised:#d9d9de;--line:rgb(0 0 0 / .07);--line-strong:rgb(0 0 0 / .12);--line-control:#83838d;--text:#0b0b0d;--text-muted:#52525b;--grid-minor:rgb(0 0 0 / .045);--accent:#8b5cf6;--state-idle:#83838d;--state-busy:#059669;--state-blocked:#b45309;--state-starved:#0369a1;--focus:#8b5cf6}
:root[data-theme="dark"]{color-scheme:dark;--canvas:#09090b;--surface-1:#18181b;--surface-2:#1f1f23;--surface-3:#33333a;--raised:#27272b;--line:rgb(255 255 255 / .07);--line-strong:rgb(255 255 255 / .12);--line-control:#74747e;--text:#fafafa;--text-muted:#a1a1aa;--grid-minor:rgb(255 255 255 / .035);--state-idle:#71717a;--state-busy:#34d399;--state-blocked:#fbbf24;--state-starved:#7dd3fc}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--canvas:#09090b;--surface-1:#18181b;--surface-2:#1f1f23;--surface-3:#33333a;--raised:#27272b;--line:rgb(255 255 255 / .07);--line-strong:rgb(255 255 255 / .12);--line-control:#74747e;--text:#fafafa;--text-muted:#a1a1aa;--grid-minor:rgb(255 255 255 / .035);--state-idle:#71717a;--state-busy:#34d399;--state-blocked:#fbbf24;--state-starved:#7dd3fc}}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--text);font:14px/1.45 Inter,ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:1200px;margin:0 auto;padding:24px 16px;display:grid;gap:12px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between}
h1{font-size:18px;font-weight:600;margin:0;text-wrap:balance}
header p{margin:2px 0 0;color:var(--text-muted)}
.group{display:flex;gap:4px;align-items:center}
button,select{font:inherit;font-size:13px;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:6px;padding:5px 10px;cursor:pointer}
button:hover:not(:disabled),select:hover{background:var(--surface-2)}
button[aria-pressed="true"]{background:var(--surface-3)}
button:disabled{opacity:.5;cursor:not-allowed}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
#stage{display:block;width:100%;height:clamp(320px,60vw,640px);background:var(--surface-2);border:1px solid var(--line);border-radius:8px;touch-action:none;cursor:grab}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#play{min-width:68px}
#seek{flex:1 1 220px;accent-color:var(--accent)}
output{font:13px/1 "JetBrains Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums;min-width:9ch}
.legend{display:flex;flex-wrap:wrap;gap:14px;color:var(--text-muted);font-size:12px;margin:0;padding:0;list-style:none}
.legend li{display:flex;align-items:center;gap:6px}
.legend i{width:9px;height:9px;border-radius:50%;display:inline-block}
.note{color:var(--text-muted);font-size:12px;margin:0}
`;

/** One self-contained HTML file that plays a run back offline: no network, no engine. */
export function replayHtml(data: ReplayData): string {
  const notice = data.complete
    ? ""
    : '<p class="note">This run recorded more movement than the file keeps; entities that arrived after the limit are not shown.</p>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Torvel">
<title>${escapeHtml(data.title)} replay</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<div><h1>${escapeHtml(data.title)}</h1><p>${escapeHtml(data.subtitle)}</p></div>
<div class="group">
<button type="button" data-view="top" aria-pressed="true">Top</button>
<button type="button" data-view="3d" aria-pressed="false">3D</button>
<button type="button" id="theme" aria-label="Switch light or dark">Theme</button>
</div>
</header>
<canvas id="stage" aria-label="Floor plan replay: drag to pan or orbit, wheel to zoom"></canvas>
<div class="controls">
<button type="button" id="play" aria-pressed="false">Play</button>
<output id="clock" for="seek" aria-live="off">00:00:00</output>
<input id="seek" type="range" aria-label="Model time">
<label class="group">Speed <select id="speed" aria-label="Playback speed"></select></label>
<button type="button" id="record">Record WebM</button>
</div>
<ul class="legend">
<li><i style="background:var(--state-idle)"></i>Waiting</li>
<li><i style="background:var(--state-busy)"></i>Working</li>
<li><i style="background:var(--state-blocked)"></i>Blocked</li>
<li><i style="background:var(--state-starved)"></i>Travelling</li>
<li><i style="background:var(--accent)"></i>Walking resource</li>
</ul>
${notice}
</main>
<script type="application/json" id="replay-data">${scriptJson(data)}</script>
<script type="module">${PLAYER_JS}</script>
</body>
</html>
`;
}
