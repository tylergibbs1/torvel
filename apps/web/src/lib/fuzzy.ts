/**
 * Subsequence fuzzy match. Returns null when `query` isn't a subsequence of `text`;
 * otherwise a score where word-start and consecutive matches rank higher.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const s = text.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let qi = 0;
  let prev = -2;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] !== q[qi]) continue;
    const wordStart = i === 0 || /[\s._\-·/]/.test(s[i - 1] ?? "");
    score += 1 + (wordStart ? 3 : 0) + (i === prev + 1 ? 2 : 0);
    prev = i;
    qi++;
  }
  if (qi < q.length) return null;
  return score - s.length * 0.01;
}
