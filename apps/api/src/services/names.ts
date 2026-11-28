/** Name helpers for customer matching and avatars. */

/** "Deepak Tiwari" → "DT", "Mehta ji" → "MJ", "Priya" → "P". */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

export function normalizeName(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * How well `query` matches `name` (lower is better, null = no match).
 * 0 exact first name · 1 a word starts with the query · 2 partial match ·
 * 3+ first name within a small edit distance ("suresh" ~ "suresj").
 */
export function nameMatchScore(query: string, name: string): number | null {
  const q = normalizeName(query);
  const n = normalizeName(name);
  if (!q) return null;
  const words = n.split(" ");
  const first = words[0] ?? "";
  const qFirst = q.split(" ")[0] ?? q;

  if (n === q || first === q) return 0;
  if (words.some((w) => w.startsWith(q)) || n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;

  const maxEdits = qFirst.length <= 4 ? 1 : 2;
  const distance = levenshtein(qFirst, first);
  return distance <= maxEdits ? 2 + distance : null;
}
