/**
 * Spoken / typed replies to a pending draft card ("Haan, save karo?"):
 * Hindi, Hinglish and Marathi, Latin and Devanagari. Used only while a khata or cash-sale draft
 * is waiting, so a short "haan" can never trigger anything on its own.
 */
export type DraftReply = "confirm" | "cancel";

const CONFIRM = [
  // Hindi / Hinglish
  "haan", "haa", "han", "ha", "haanji", "haan ji", "ji haan", "ji", "theek hai", "thik hai", "theek", "thik", "sahi hai", "sahi",
  "save", "save karo", "save kar do", "save kardo", "save kar", "sev", "sev karo", "kar do", "kardo", "karo", "likh do", "likho",
  "bilkul", "chalega", "done", "pakka", "confirm", "ok", "okay", "yes", "yes save", "go ahead",
  "bhejo", "bhej do", "bhej", "send", "send karo", "bhej dijiye",
  // Marathi
  "ho", "hoy", "ho kar", "kara", "save kara", "barobar", "chalel", "lihi", "lihun ghe",
  "pathva", "pathav", "pathvun dya",
  // Devanagari
  "हाँ", "हां", "हा", "हाँजी", "जी", "जी हाँ", "ठीक है", "ठीक", "सही है", "सेव", "सेव करो", "सेव कर दो", "कर दो", "करो",
  "लिख दो", "बिल्कुल", "चलेगा", "पक्का", "ओके", "हो", "होय", "करा", "सेव करा", "बरोबर", "चालेल",
  "भेजो", "भेज दो", "भेज", "पाठवा",
];
const CANCEL = [
  "nahi", "nahin", "nai", "na", "no", "mat", "mat karo", "save mat karo", "rehne do", "rehne de", "cancel", "cancel karo",
  "radd", "radd karo", "galat", "galat hai", "chhodo", "chodo", "hatao", "nako", "nahi nako", "nako karu", "rad kara",
  "नहीं", "नही", "ना", "मत", "मत करो", "रहने दो", "कैंसल", "रद्द", "रद्द करो", "गलत", "गलत है", "छोड़ो", "हटाओ", "नको", "रद्द करा",
];
const FILLERS = new Set(["bhai", "bhaiya", "please", "plz", "ab", "abhi", "to", "toh", "ji", "जी", "भाई", "अब", "तो", "na", "re", "yaar", "bas", "बस"]);

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[.,!?।"“”'’…:;-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const CONFIRM_SET = new Set(CONFIRM.map(normalise));
const CANCEL_SET = new Set(CANCEL.map(normalise));
/** Every word that may appear in a yes/no reply. */
const VOCAB = new Set([...CONFIRM_SET, ...CANCEL_SET, ...FILLERS].flatMap((p) => normalise(p).split(" ")));
const CANCEL_WORDS = /(^| )(nahi|nahin|nai|mat|cancel|radd|rad|galat|nako|no|नहीं|नही|मत|रद्द|कैंसल|गलत|नको)( |$)/;

/**
 * "confirm" / "cancel" when the whole reply is a short yes/no (fillers allowed, up to 5 words),
 * else null (treat it as a new command). Any digit → null: "haan 200 aur" is a new instruction.
 */
export function classifyDraftReply(text: string | null | undefined): DraftReply | null {
  if (!text) return null;
  const t = normalise(text);
  if (!t || /\d/.test(t)) return null;
  const words = t.split(" ");
  if (words.length > 5) return null;

  // Only replies made entirely of yes/no words and fillers count: "kaun customer nahi aa raha" is a
  // new command even though it contains "nahi".
  if (!words.every((w) => VOCAB.has(w))) return null;

  // "save mat karo" / "nahi, cancel" → cancel wins over confirm words
  if (CANCEL_SET.has(t) || CANCEL_WORDS.test(t)) return "cancel";
  if (CONFIRM_SET.has(t)) return "confirm";

  // Every word is a confirm phrase or a filler ("haan bhai save karo", "ho barobar")
  const core = words.filter((w) => !FILLERS.has(w));
  if (!core.length) return null;
  const rest = core.join(" ");
  if (CONFIRM_SET.has(rest)) return "confirm";
  // Greedy: split into known confirm phrases ("haan save karo" = "haan" + "save karo")
  let i = 0;
  while (i < core.length) {
    let matched = 0;
    for (let n = Math.min(3, core.length - i); n >= 1; n--) {
      if (CONFIRM_SET.has(core.slice(i, i + n).join(" "))) { matched = n; break; }
    }
    if (!matched) return null;
    i += matched;
  }
  return "confirm";
}
