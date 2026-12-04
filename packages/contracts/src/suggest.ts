/** Case and separators (`_`, `-`, `.`, space) do not distinguish names. */
const normalize = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[-_.\s]+/g, ".");

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(above + 1, (row[j - 1] ?? 0) + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return row[b.length] ?? 0;
}

const sharedPrefix = (a: string, b: string) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

/**
 * The candidate nearest to `input`, ignoring case and separators, or null when none is close
 * enough to be the intended name: a few edits away, or the same name cut short or with another
 * ending ("expo" → exponential, "triangle" → triangular).
 */
export function closest(input: string, candidates: readonly string[]): string | null {
  const wanted = normalize(input);
  let best: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  let stem: string | null = null;
  let stemLength = 0;
  for (const candidate of candidates) {
    const name = normalize(candidate);
    const d = distance(wanted, name);
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
    const shared = sharedPrefix(wanted, name);
    if (wanted.length >= 3 && shared >= Math.min(5, wanted.length) && shared > stemLength) {
      stem = candidate;
      stemLength = shared;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(wanted.length / 3)) ? best : stem;
}
