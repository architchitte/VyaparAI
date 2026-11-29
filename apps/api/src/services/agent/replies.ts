/**
 * Every spoken / shown reply of the voice agent. `text` is for the screen (₹2,100),
 * `speech` is for Sarvam TTS (Devanagari, amounts as "2100 रुपये" — Bulbul reads a bare "₹"
 * badly; numbers are normalised by enable_preprocessing).
 */

export type ReplyLanguage = "hi" | "mr" | "en";
export type Reply = { text: string; speech: string };

/** "₹2,100" (Indian grouping: ₹1,00,000). */
export function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

const spoken = (amount: number, lang: ReplyLanguage) =>
  lang === "en" ? `${amount} rupees` : `${amount} रुपये`;

const WEEKDAYS: Record<ReplyLanguage, { text: string[]; speech: string[] }> = {
  hi: {
    text: ["ravivaar", "somvaar", "mangalvaar", "budhvaar", "guruvaar", "shukravaar", "shanivaar"],
    speech: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  },
  mr: {
    text: ["ravivar", "somvar", "mangalvar", "budhvar", "guruvar", "shukravar", "shanivar"],
    speech: ["रविवार", "सोमवार", "मंगळवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  },
  en: {
    text: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    speech: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  },
};

/** Real restock data for the restock_query reply (top items + order-by date). */
export type RestockFacts = {
  /** Festival names: `text` Latin ("Makar Sankranti"), `speech` Devanagari ("मकर संक्रांति"). */
  festival: { text: string; speech: string; daysLeft: number } | null;
  /** Biggest lines first. `text` / `speech` are the short item names ("Til" / "तिल"). */
  items: Array<{ text: string; speech: string; qty: number; unit: string }>;
  /** YYYY-MM-DD; null when nothing has to be ordered. */
  orderBy: string | null;
  /** Today (YYYY-MM-DD), to say "aaj" instead of a date. */
  today: string;
};

const MONTHS: Record<ReplyLanguage, { text: string[]; speech: string[] }> = {
  hi: {
    text: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    speech: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
  },
  mr: {
    text: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    speech: ["जानेवारी", "फेब्रुवारी", "मार्च", "एप्रिल", "मे", "जून", "जुलै", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"],
  },
  en: {
    text: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    speech: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  },
};

const UNITS: Record<string, { text: string; speech: string }> = {
  kg: { text: "kilo", speech: "किलो" },
  roll: { text: "roll", speech: "रोल" },
  pouch: { text: "pouch", speech: "पाउच" },
  packet: { text: "packet", speech: "पैकेट" },
  pack: { text: "pack", speech: "पैक" },
  bag: { text: "bag", speech: "बैग" },
  pcs: { text: "", speech: "" },
};
const unitOf = (u: string, speech: boolean) => (UNITS[u] ? (speech ? UNITS[u].speech : UNITS[u].text) : u);
const dayMonth = (date: string, lang: ReplyLanguage, speech: boolean) =>
  `${Number(date.slice(8, 10))} ${MONTHS[lang][speech ? "speech" : "text"][Number(date.slice(5, 7)) - 1] ?? ""}`;
const qtyList = (items: RestockFacts["items"], speech: boolean) =>
  items.map((i) => `${speech ? i.speech : i.text} ${i.qty} ${unitOf(i.unit, speech)}`.trim()).join(", ");

/** "मकर संक्रांति" → "संक्रांति" (spoken replies stay under the TTS limit). */
const shortName = (name: string) => name.split(" ").slice(-1)[0] ?? name;

/** TTS speaks at most this much (voiceCommand TTS_MAX_CHARS is 90): fewer items in the speech. */
const SPEECH_BUDGET = 88;
function fitSpeech(build: (n: number) => string, max: number): string {
  for (let n = Math.min(max, 2); n >= 1; n--) {
    const s = build(n);
    if (s.length <= SPEECH_BUDGET || n === 1) return s;
  }
  return build(1);
}

type Templates = {
  khataConfirm(p: { name: string; amount: number; type: "credit" | "payment"; newBalance: number }): Reply;
  askAmount(): Reply;
  paymentExceeds(p: { name: string; amount: number; balance: number }): Reply;
  askName(): Reply;
  newCustomer(): Reply;
  paymentReceived(p: { amount: number; name: string; minutesAgo: number }): Reply;
  paymentNotReceived(): Reply;
  paymentVerified(p: { amount: number }): Reply;
  paymentPending(): Reply;
  paymentFailed(): Reply;
  khataBalance(p: { name: string; amount: number; days: number }): Reply;
  khataClear(p: { name: string }): Reply;
  khataTotal(p: { amount: number; count: number }): Reply;
  /** Voice "Vedant ko reminder bhejo": the app sends after "haan". */
  reminderConfirm(p: { name: string; amount: number }): Reply;
  reminderNoPhone(p: { name: string }): Reply;
  salesToday(p: { amount: number; pct: number | null; weekday: number }): Reply;
  /** Without facts: the fixed "opening the list" reply (pre-warmed TTS). */
  restock(facts?: RestockFacts): Reply;
  regulars(): Reply;
  briefing(): Reply;
  unknown(): Reply;
};

const hi: Templates = {
  khataConfirm: ({ name, amount, type, newBalance }) =>
    type === "credit"
      ? {
          text: `${name} ka ${formatRupees(amount)} udhaar likhun? Naya baaki ${formatRupees(newBalance)} hoga.`,
          speech: `${name} का ${spoken(amount, "hi")} उधार लिखूँ? नया बाकी ${spoken(newBalance, "hi")} होगा।`,
        }
      : {
          text: `${name} se ${formatRupees(amount)} jama karun? Baaki ${formatRupees(newBalance)} bachega.`,
          speech: `${name} से ${spoken(amount, "hi")} जमा करूँ? बाकी ${spoken(newBalance, "hi")} बचेगा।`,
        },
  askAmount: () => ({ text: "Kitne rupaye?", speech: "कितने रुपये?" }),
  paymentExceeds: ({ name, amount, balance }) => ({
    text: `${name} ka baaki sirf ${formatRupees(balance)} hai, ${formatRupees(amount)} nahi. Sahi rakam boliye.`,
    speech: `${name} का बाकी सिर्फ़ ${spoken(balance, "hi")} है, ${spoken(amount, "hi")} नहीं। सही रकम बोलिए।`,
  }),
  askName: () => ({ text: "Kiske khate mein? Naam boliye.", speech: "किसके खाते में? नाम बोलिए।" }),
  newCustomer: () => ({ text: "Yeh naya customer hai? Naam dobara boliye.", speech: "यह नया कस्टमर है? नाम दोबारा बोलिए।" }),
  paymentReceived: ({ amount, name, minutesAgo }) => ({
    text: `Haan, ${formatRupees(amount)} aaya, ${name} se, ${minutesAgo < 1 ? "abhi abhi" : `${minutesAgo} minute pehle`}.`,
    speech: `हाँ, ${spoken(amount, "hi")} आया, ${name} से, ${minutesAgo < 1 ? "अभी अभी" : `${minutesAgo} मिनट पहले`}।`,
  }),
  paymentNotReceived: () => ({ text: "Nahi aaya. Saaman mat dena.", speech: "नहीं आया। सामान मत देना।" }),
  paymentVerified: ({ amount }) => ({
    text: `Haan, ${formatRupees(amount)} aaya, Paytm se confirm hai.`,
    speech: `हाँ, ${spoken(amount, "hi")} आया, Paytm से कन्फ़र्म है।`,
  }),
  paymentPending: () => ({ text: "Payment pending hai, thoda ruko.", speech: "पेमेंट पेंडिंग है, थोड़ा रुको।" }),
  paymentFailed: () => ({ text: "Payment fail hua.", speech: "पेमेंट फ़ेल हुआ।" }),
  khataBalance: ({ name, amount, days }) => ({
    text: `${name} ka ${formatRupees(amount)} baaki hai${days > 0 ? `, ${days} din se` : ""}.`,
    speech: `${name} का ${spoken(amount, "hi")} बाकी है${days > 0 ? `, ${days} दिन से` : ""}।`,
  }),
  khataClear: ({ name }) => ({ text: `${name} ka koi udhaar baaki nahi hai.`, speech: `${name} का कोई उधार बाकी नहीं है।` }),
  reminderConfirm: ({ name, amount }) => ({
    text: `${name} ko ${formatRupees(amount)} ka WhatsApp reminder bhejun?`,
    speech: `${name} को ${spoken(amount, "hi")} का व्हाट्सऐप रिमाइंडर भेजूँ?`,
  }),
  reminderNoPhone: ({ name }) => ({ text: `${name} ka phone number nahi hai. Pehle number jodiye.`, speech: `${name} का फ़ोन नंबर नहीं है। पहले नंबर जोड़िए।` }),
  khataTotal: ({ amount, count }) => ({
    text: `Kul ${formatRupees(amount)} baaki hai, ${count} logon par.`,
    speech: `कुल ${spoken(amount, "hi")} बाकी है, ${count} लोगों पर।`,
  }),
  salesToday: ({ amount, pct, weekday }) => {
    if (pct === null || Math.abs(pct) < 1) {
      return { text: `Aaj ki bikri ${formatRupees(amount)} hai.`, speech: `आज की बिक्री ${spoken(amount, "hi")} है।` };
    }
    const more = pct > 0;
    const p = Math.round(Math.abs(pct));
    return {
      text: `Aaj ki bikri ${formatRupees(amount)} hai, pichle ${WEEKDAYS.hi.text[weekday]} se ${p}% ${more ? "zyada" : "kam"}.`,
      speech: `आज की बिक्री ${spoken(amount, "hi")} है, पिछले ${WEEKDAYS.hi.speech[weekday]} से ${p} प्रतिशत ${more ? "ज़्यादा" : "कम"}।`,
    };
  },
  restock: (f) => {
    if (!f) return { text: "Kal ke liye mangwane ki list khol raha hoon.", speech: "कल के लिए मँगवाने की लिस्ट खोल रहा हूँ।" };
    if (!f.items.length || !f.orderBy) return { text: "Abhi kuch mangwana nahi hai, stock theek hai.", speech: "अभी कुछ मँगवाना नहीं है, स्टॉक ठीक है।" };
    const when = (s: boolean) => (f.orderBy! <= f.today ? (s ? "आज ही" : "aaj hi") : (s ? `${dayMonth(f.orderBy!, "hi", true)} तक` : `${dayMonth(f.orderBy!, "hi", false)} tak`));
    const head = f.festival ? `${f.festival.text} ${f.festival.daysLeft} din mein hai. ` : "";
    const headS = f.festival ? `${shortName(f.festival.speech)} ${f.festival.daysLeft} दिन में। ` : "";
    return {
      text: `${head}${qtyList(f.items.slice(0, 3), false)} mangwana hai. Order ${when(false)} bhejiye.`,
      speech: fitSpeech((n) => `${headS}${qtyList(f.items.slice(0, n), true)} मँगवाइए। ऑर्डर ${when(true)} भेजिए।`, f.items.length),
    };
  },
  regulars: () => ({
    text: "Jo regular customer nahi aa rahe, unki list dikha raha hoon.",
    speech: "जो रेगुलर कस्टमर नहीं आ रहे, उनकी लिस्ट दिखा रहा हूँ।",
  }),
  briefing: () => ({ text: "Aaj ka hisaab khol raha hoon.", speech: "आज का हिसाब खोल रहा हूँ।" }),
  unknown: () => ({ text: "Maaf kijiye, samajh nahi aaya. Dobara boliye.", speech: "माफ़ कीजिए, समझ नहीं आया। दोबारा बोलिए।" }),
};

const mr: Templates = {
  khataConfirm: ({ name, amount, type, newBalance }) =>
    type === "credit"
      ? {
          text: `${name} chya khatyat ${formatRupees(amount)} udhari lihu? Navi baaki ${formatRupees(newBalance)} hoil.`,
          speech: `${name} च्या खात्यात ${spoken(amount, "mr")} उधारी लिहू? नवीन बाकी ${spoken(newBalance, "mr")} होईल।`,
        }
      : {
          text: `${name} kadun ${formatRupees(amount)} jama karu? Baaki ${formatRupees(newBalance)} rahil.`,
          speech: `${name} कडून ${spoken(amount, "mr")} जमा करू? बाकी ${spoken(newBalance, "mr")} राहील।`,
        },
  askAmount: () => ({ text: "Kiti rupaye?", speech: "किती रुपये?" }),
  paymentExceeds: ({ name, amount, balance }) => ({
    text: `${name} yanchi baaki fakt ${formatRupees(balance)} aahe, ${formatRupees(amount)} nahi. Barobar rakkam sanga.`,
    speech: `${name} यांची बाकी फक्त ${spoken(balance, "mr")} आहे, ${spoken(amount, "mr")} नाही. बरोबर रक्कम सांगा।`,
  }),
  askName: () => ({ text: "Konachya khatyat? Nav sanga.", speech: "कोणाच्या खात्यात? नाव सांगा।" }),
  newCustomer: () => ({ text: "Ha nava customer aahe ka? Nav punha sanga.", speech: "हा नवा कस्टमर आहे का? नाव पुन्हा सांगा।" }),
  paymentReceived: ({ amount, name, minutesAgo }) => ({
    text: `Ho, ${formatRupees(amount)} aale, ${name} kadun, ${minutesAgo < 1 ? "aatach" : `${minutesAgo} minitanpurvi`}.`,
    speech: `हो, ${spoken(amount, "mr")} आले, ${name} कडून, ${minutesAgo < 1 ? "आत्ताच" : `${minutesAgo} मिनिटांपूर्वी`}।`,
  }),
  paymentNotReceived: () => ({ text: "Nahi aale. Saaman deu naka.", speech: "नाही आले. सामान देऊ नका।" }),
  paymentVerified: ({ amount }) => ({
    text: `Ho, ${formatRupees(amount)} aale, Paytm kadun confirm aahe.`,
    speech: `हो, ${spoken(amount, "mr")} आले, Paytm कडून कन्फर्म आहे।`,
  }),
  paymentPending: () => ({ text: "Payment pending aahe, thoda thamba.", speech: "पेमेंट पेंडिंग आहे, थोडा थांबा।" }),
  paymentFailed: () => ({ text: "Payment fail jhale.", speech: "पेमेंट फेल झाले।" }),
  khataBalance: ({ name, amount, days }) => ({
    text: `${name} yanche ${formatRupees(amount)} baaki aahet${days > 0 ? `, ${days} divasanpasun` : ""}.`,
    speech: `${name} यांचे ${spoken(amount, "mr")} बाकी आहेत${days > 0 ? `, ${days} दिवसांपासून` : ""}।`,
  }),
  khataClear: ({ name }) => ({ text: `${name} yanchi kahi baaki nahi.`, speech: `${name} यांची काही बाकी नाही।` }),
  reminderConfirm: ({ name, amount }) => ({
    text: `${name} yanna ${formatRupees(amount)} sathi WhatsApp reminder pathvu?`,
    speech: `${name} यांना ${spoken(amount, "mr")} साठी व्हॉट्सॲप रिमाइंडर पाठवू?`,
  }),
  reminderNoPhone: ({ name }) => ({ text: `${name} yancha phone number nahi. Aadhi number joda.`, speech: `${name} यांचा फोन नंबर नाही. आधी नंबर जोडा.` }),
  khataTotal: ({ amount, count }) => ({
    text: `Ekun ${formatRupees(amount)} baaki aahe, ${count} lokanvar.`,
    speech: `एकूण ${spoken(amount, "mr")} बाकी आहे, ${count} लोकांवर।`,
  }),
  salesToday: ({ amount, pct, weekday }) => {
    if (pct === null || Math.abs(pct) < 1) {
      return { text: `Aajchi vikri ${formatRupees(amount)} aahe.`, speech: `आजची विक्री ${spoken(amount, "mr")} आहे।` };
    }
    const more = pct > 0;
    const p = Math.round(Math.abs(pct));
    return {
      text: `Aajchi vikri ${formatRupees(amount)} aahe, maagchya ${WEEKDAYS.mr.text[weekday]}peksha ${p}% ${more ? "jaast" : "kami"}.`,
      speech: `आजची विक्री ${spoken(amount, "mr")} आहे, मागच्या ${WEEKDAYS.mr.speech[weekday]}पेक्षा ${p} टक्के ${more ? "जास्त" : "कमी"}।`,
    };
  },
  restock: (f) => {
    if (!f) return { text: "Udyasathi magvaychi yaadi ughadto.", speech: "उद्यासाठी मागवायची यादी उघडतो।" };
    if (!f.items.length || !f.orderBy) return { text: "Aata kahi magvayche nahi, stock barobar aahe.", speech: "आता काही मागवायचे नाही, स्टॉक बरोबर आहे।" };
    const when = (s: boolean) => (f.orderBy! <= f.today ? (s ? "आजच" : "aajach") : (s ? `${dayMonth(f.orderBy!, "mr", true)} पर्यंत` : `${dayMonth(f.orderBy!, "mr", false)} paryant`));
    const head = f.festival ? `${f.festival.text} ${f.festival.daysLeft} divasat aahe. ` : "";
    const headS = f.festival ? `${shortName(f.festival.speech)} ${f.festival.daysLeft} दिवसांत। ` : "";
    return {
      text: `${head}${qtyList(f.items.slice(0, 3), false)} magvayche aahe. Order ${when(false)} pathva.`,
      speech: fitSpeech((n) => `${headS}${qtyList(f.items.slice(0, n), true)} मागवायचे आहे। ऑर्डर ${when(true)} पाठवा।`, f.items.length),
    };
  },
  regulars: () => ({
    text: "Je regular customer yet nahit, tyanchi yaadi dakhavto.",
    speech: "जे रेगुलर कस्टमर येत नाहीत, त्यांची यादी दाखवतो।",
  }),
  briefing: () => ({ text: "Aajcha hishob ughadto.", speech: "आजचा हिशोब उघडतो।" }),
  unknown: () => ({ text: "Maaf kara, samajla nahi. Punha sanga.", speech: "माफ करा, समजलं नाही. पुन्हा सांगा।" }),
};

const same = (text: string): Reply => ({ text, speech: text });
const en: Templates = {
  khataConfirm: ({ name, amount, type, newBalance }) =>
    type === "credit"
      ? {
          text: `Add ${formatRupees(amount)} udhaar for ${name}? New balance will be ${formatRupees(newBalance)}.`,
          speech: `Add ${spoken(amount, "en")} credit for ${name}? New balance will be ${spoken(newBalance, "en")}.`,
        }
      : {
          text: `Record ${formatRupees(amount)} payment from ${name}? Balance left ${formatRupees(newBalance)}.`,
          speech: `Record ${spoken(amount, "en")} payment from ${name}? Balance left ${spoken(newBalance, "en")}.`,
        },
  askAmount: () => same("How much?"),
  paymentExceeds: ({ name, amount, balance }) => ({
    text: `${name} owes only ${formatRupees(balance)}, not ${formatRupees(amount)}. Please say the right amount.`,
    speech: `${name} owes only ${spoken(balance, "en")}, not ${spoken(amount, "en")}. Please say the right amount.`,
  }),
  askName: () => same("Whose account? Please say the name."),
  newCustomer: () => same("Is this a new customer? Please say the name again."),
  paymentReceived: ({ amount, name, minutesAgo }) => ({
    text: `Yes, ${formatRupees(amount)} received from ${name}, ${minutesAgo < 1 ? "just now" : `${minutesAgo} minutes ago`}.`,
    speech: `Yes, ${spoken(amount, "en")} received from ${name}, ${minutesAgo < 1 ? "just now" : `${minutesAgo} minutes ago`}.`,
  }),
  paymentNotReceived: () => same("Not received. Don't hand over the goods."),
  paymentVerified: ({ amount }) => ({
    text: `Yes, ${formatRupees(amount)} received, confirmed by Paytm.`,
    speech: `Yes, ${spoken(amount, "en")} received, confirmed by Paytm.`,
  }),
  paymentPending: () => same("The payment is pending, please wait a moment."),
  paymentFailed: () => same("The payment failed."),
  khataBalance: ({ name, amount, days }) => ({
    text: `${name} owes ${formatRupees(amount)}${days > 0 ? `, for ${days} days` : ""}.`,
    speech: `${name} owes ${spoken(amount, "en")}${days > 0 ? `, for ${days} days` : ""}.`,
  }),
  khataClear: ({ name }) => same(`${name} has no dues.`),
  reminderConfirm: ({ name, amount }) => ({
    text: `Send ${name} a WhatsApp reminder for ${formatRupees(amount)}?`,
    speech: `Send ${name} a WhatsApp reminder for ${spoken(amount, "en")}?`,
  }),
  reminderNoPhone: ({ name }) => same(`${name} has no phone number. Add one first.`),
  khataTotal: ({ amount, count }) => ({
    text: `${formatRupees(amount)} is due in total, from ${count} customers.`,
    speech: `${spoken(amount, "en")} is due in total, from ${count} customers.`,
  }),
  salesToday: ({ amount, pct, weekday }) => {
    if (pct === null || Math.abs(pct) < 1) {
      return { text: `Today's sales are ${formatRupees(amount)}.`, speech: `Today's sales are ${spoken(amount, "en")}.` };
    }
    const p = Math.round(Math.abs(pct));
    const cmp = `${p}% ${pct > 0 ? "more" : "less"} than last ${WEEKDAYS.en.text[weekday]}`;
    return { text: `Today's sales are ${formatRupees(amount)}, ${cmp}.`, speech: `Today's sales are ${spoken(amount, "en")}, ${cmp.replace("%", " percent")}.` };
  },
  restock: (f) => {
    if (!f) return same("Opening tomorrow's restock list.");
    if (!f.items.length || !f.orderBy) return same("Nothing to order right now, stock is fine.");
    const when = f.orderBy <= f.today ? "today" : `by ${dayMonth(f.orderBy, "en", false)}`;
    const head = f.festival ? `${f.festival.text} is in ${f.festival.daysLeft} days. ` : "";
    const list = (n: number) => f.items.slice(0, n).map((i) => `${i.qty} ${i.unit === "pcs" ? "" : `${i.unit} `}${i.text}`.replace(/s+/g, " ")).join(", ");
    return {
      text: `${head}Order ${list(3)}. Send the order ${when}.`,
      speech: fitSpeech((n) => `${head}Order ${list(n)}. Send it ${when}.`, f.items.length),
    };
  },
  regulars: () => same("Showing regular customers who stopped coming."),
  briefing: () => same("Opening today's summary."),
  unknown: () => same("Sorry, I didn't understand. Please say it again."),
};

const TEMPLATES: Record<ReplyLanguage, Templates> = { hi, mr, en };

export function replies(language: ReplyLanguage): Templates {
  return TEMPLATES[language];
}

/** Replies that never change (no names / amounts): pre-generated as speech at startup. */
export function fixedSpeech(languages: readonly ReplyLanguage[] = ["hi"]): Array<{ text: string; language: ReplyLanguage }> {
  const out: Array<{ text: string; language: ReplyLanguage }> = [];
  for (const language of languages) {
    const r = TEMPLATES[language];
    for (const reply of [r.paymentNotReceived(), r.paymentPending(), r.paymentFailed(), r.askAmount(), r.askName(), r.newCustomer(), r.unknown(), r.restock(), r.regulars(), r.briefing()]) {
      out.push({ text: reply.speech, language });
    }
  }
  return out;
}
