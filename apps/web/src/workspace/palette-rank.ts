import { fuzzyScore } from "../lib/fuzzy.ts";

export type PaletteGroup = "actions" | "objects" | "add";
const GROUP_ORDER: readonly PaletteGroup[] = ["actions", "objects", "add"];

/** What ranking needs to know about a ⌘K entry. */
export interface RankedEntry {
  readonly id: string;
  readonly group: PaletteGroup;
  readonly label: string;
  /** Secondary text (an object's block kind). Matches only break ties between labels. */
  readonly hint?: string;
  readonly enabled: boolean;
}

/**
 * How well `query` matches `text`, by tier: the whole text, its start, a word's start, anywhere,
 * then scattered letters. A higher tier always wins, so "cut" finds the block Cutting (start)
 * before Keyboard shortcuts (letters inside a word). Null when it does not match at all.
 */
export function matchScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  const s = text.toLowerCase();
  if (!q) return 0;
  if (s === q) return 5000;
  if (s.startsWith(q)) return 4000;
  if (s.split(/[\s._\-·/]+/).some((_, i, words) => words.slice(i).join(" ").startsWith(q)))
    return 3000;
  if (s.includes(q)) return 2000;
  const fuzzy = fuzzyScore(q, s);
  return fuzzy === null ? null : Math.min(fuzzy, 999);
}

/**
 * Ranks ⌘K entries for `query` and groups them, groups ordered by their best match so the first
 * item, the one Enter runs, is always the best match. An empty query keeps the catalogue order.
 */
export function rankEntries<E extends RankedEntry>(
  entries: readonly E[],
  query: string,
): { group: PaletteGroup; items: E[] }[] {
  const scored = entries.flatMap((e, index) => {
    const label = matchScore(query, e.label);
    // Hints match as words, never as scattered letters ("cut" is not in Select Output).
    const hintScore = e.hint === undefined ? null : matchScore(query, e.hint);
    const hint = hintScore !== null && hintScore >= 2000 ? hintScore : null;
    if (label === null && hint === null) return [];
    // A hint-only match sits below every label match; on labels the hint only breaks ties.
    const score = label === null ? (hint ?? 0) / 10_000 : label + (hint ?? 0) / 10_000;
    return [{ e, index, score }];
  });
  const ranked = query.trim()
    ? scored.sort(
        (a, b) =>
          b.score - a.score || Number(b.e.enabled) - Number(a.e.enabled) || a.index - b.index,
      )
    : scored;
  const groups = GROUP_ORDER.map((group) => ({
    group,
    items: ranked.filter((x) => x.e.group === group),
  })).filter((g) => g.items.length > 0);
  // A group ranks by its best enabled match, so a disabled exact match cannot pull its group
  // above a group holding the best match Enter can run.
  const best = (g: (typeof groups)[number]) =>
    Math.max(...g.items.map((x) => (x.e.enabled ? x.score : x.score - 10_000)));
  if (query.trim()) groups.sort((a, b) => best(b) - best(a));
  return groups.map((g) => ({ group: g.group, items: g.items.map((x) => x.e) }));
}

/** The entry Enter runs: the best enabled match (a disabled one only explains itself). */
export function preselect(
  groups: readonly { items: readonly RankedEntry[] }[],
): string | undefined {
  return groups.flatMap((g) => g.items).find((e) => e.enabled)?.id;
}
