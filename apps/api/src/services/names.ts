/**
 * Name helpers for customer matching and avatars. Speech-to-text returns Hindi / Marathi in
 * Devanagari ("सुरेश") while customers are stored in Latin ("Suresh Patil"), so matching
 * compares phonetic Latin keys: toLatinKey("सुरेश") = toLatinKey("Suresh") = "suresh".
 */

/** "Deepak Tiwari" → "DT", "Mehta ji" → "MJ", "Priya" → "P". */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

const VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऋ": "ri", "ऑ": "o", "ॲ": "e",
};
const MATRAS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o", "ॅ": "e",
};
const CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
  "ष": "sh", "स": "s", "ह": "h", "ळ": "l", "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "फ़": "f", "ड़": "r", "ढ़": "rh",
};
const NUKTA = "़";
const VIRAMA = "्";
const NASAL = new Set(["ं", "ँ"]);
const VISARGA = "ः";

/** Simple Devanagari → Latin transliteration (schwa kept mid-word, dropped at word end). */
export function transliterate(text: string): string {
  const chars = [...text.normalize("NFC")];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i]!;
    if (chars[i + 1] === NUKTA && CONSONANTS[ch + NUKTA]) { ch += NUKTA; i++; }
    const consonant = CONSONANTS[ch];
    if (consonant) {
      out += consonant;
      const next = chars[i + 1];
      const nextIsLetter = next !== undefined && (CONSONANTS[next] !== undefined || VOWELS[next] !== undefined);
      if (next && MATRAS[next]) { out += MATRAS[next]; i++; }
      else if (next === VIRAMA) i++;
      else if (nextIsLetter || (next !== undefined && NASAL.has(next))) out += "a";
      continue;
    }
    if (VOWELS[ch]) { out += VOWELS[ch]; continue; }
    if (MATRAS[ch]) { out += MATRAS[ch]; continue; }
    if (NASAL.has(ch)) { out += "n"; continue; }
    if (ch === VISARGA) { out += "h"; continue; }
    if (ch === "।" || ch === "॥") { out += "."; continue; }
    out += ch;
  }
  return out;
}

/**
 * Phonetic Latin key for comparing spoken and stored names:
 * lower-case, Devanagari transliterated, long vowels collapsed (aa→a, ee→i, oo→u), w→v, z→j.
 */
export function toLatinKey(text: string): string {
  return transliterate(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/aa+/g, "a")
    .replace(/ee+|ii+/g, "i")
    .replace(/oo+|uu+/g, "u")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ph/g, "f")
    .replace(/[^a-z0-9.?\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
 * How well `query` matches `name` (lower is better, null = no match). Works for Latin and
 * Devanagari queries. 0 exact first name · 1 a word starts with the query · 2 partial match ·
 * 3+ first name within a small edit distance ("sursh" ~ "suresh").
 */
export function nameMatchScore(query: string, name: string): number | null {
  const q = toLatinKey(query).replace(/[.?]/g, "").trim();
  const n = toLatinKey(name).replace(/[.?]/g, "").trim();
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
