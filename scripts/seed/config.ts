/** Static description of the demo shop. Numbers here are what the app screens show. */

export const RANDOM_SEED = "vyaparai";
export const HISTORY_DAYS = 400;

export const MERCHANT = {
  shop_name: "Sharma Kirana Store",
  owner_name: "Ramesh Sharma",
  phone: "919000000000",
  language: "hi",
  city: "Mumbai",
  max_offer_amount: 30,
  /** Cash for buying stock (restock screen). */
  cash_available: 12000,
} as const;

export type SupplierKey = "gupta" | "patang";

export const SUPPLIERS: Record<SupplierKey, { name: string; phone: string; lead_days: number }> = {
  gupta: { name: "Gupta Traders", phone: "919000000101", lead_days: 2 },
  patang: { name: "Shree Patang Bhandar", phone: "919000000102", lead_days: 1 },
};

export type ItemDef = {
  name: string;
  category: string;
  unit: string;
  pack_size: number;
  cost: number;
  sell: number;
  /** null = delivered daily by its own vendor (doodhwala, bakery van): not ordered through restock. */
  supplier: SupplierKey | null;
  /** Average units sold per normal day. */
  rate: number;
  /** Current stock level. */
  stock: number;
  /** No sales in the last N days (dead stock). */
  deadForDays?: number;
  /** Spoken synonyms for entity resolution (Hindi/English/Marathi/Devanagari). */
  aliases?: string[];
};

export const ITEMS: ItemDef[] = [
  // Festival categories
  { name: "Safed Til (1kg)", category: "til", unit: "kg", pack_size: 1, cost: 160, sell: 190, supplier: "gupta", rate: 0.5, stock: 3, aliases: ["til", "sesame", "तिल", "सफेद तिल"] },
  { name: "Gud (Jaggery, 1kg)", category: "gud", unit: "kg", pack_size: 1, cost: 55, sell: 70, supplier: "gupta", rate: 1, stock: 5, aliases: ["gud", "jaggery", "गुड़", "गुड"] },
  { name: "Moongfali (Peanuts, 1kg)", category: "moongfali", unit: "kg", pack_size: 1, cost: 120, sell: 150, supplier: "gupta", rate: 0.8, stock: 2, aliases: ["moongfali", "mungfali", "peanut", "peanuts", "मूंगफली", "शेंगदाणे"] },
  { name: "Manja Kite Thread (roll)", category: "kite_thread", unit: "roll", pack_size: 1, cost: 90, sell: 130, supplier: "patang", rate: 0.15, stock: 4, aliases: ["manja", "kite thread", "thread", "मांजा", "धागा"] },
  { name: "Patang (Kite)", category: "kites", unit: "pcs", pack_size: 1, cost: 6, sell: 10, supplier: "patang", rate: 0.4, stock: 40, aliases: ["patang", "kite", "kites", "पतंग"] },
  { name: "Kaju (Cashew, 250g)", category: "dry_fruits", unit: "pack", pack_size: 1, cost: 230, sell: 280, supplier: "gupta", rate: 0.4, stock: 8, aliases: ["kaju", "cashew", "काजू"] },
  { name: "Badam (Almonds, 250g)", category: "dry_fruits", unit: "pack", pack_size: 1, cost: 210, sell: 260, supplier: "gupta", rate: 0.35, stock: 7, aliases: ["badam", "almond", "almonds", "बादाम"] },
  { name: "Sunflower Oil (1L)", category: "oil", unit: "pouch", pack_size: 1, cost: 135, sell: 155, supplier: "gupta", rate: 3, stock: 24, aliases: ["tel", "oil", "sunflower oil", "cooking oil", "तेल"] },
  { name: "Cheeni (Sugar, 1kg)", category: "sugar", unit: "kg", pack_size: 1, cost: 42, sell: 48, supplier: "gupta", rate: 4, stock: 60, aliases: ["cheeni", "chini", "sugar", "shakkar", "साखर", "चीनी", "शक्कर"] },
  { name: "Mitti ke Diye (12 pcs)", category: "diyas", unit: "pack", pack_size: 12, cost: 30, sell: 50, supplier: "gupta", rate: 0.15, stock: 10, aliases: ["diya", "diye", "diyas", "दीये"] },
  { name: "Nariyal (Coconut)", category: "coconut", unit: "pcs", pack_size: 1, cost: 28, sell: 40, supplier: "gupta", rate: 2, stock: 30, aliases: ["nariyal", "coconut", "नारियल", "नारळ"] },
  { name: "Sabudana (500g)", category: "sabudana", unit: "pack", pack_size: 1, cost: 45, sell: 60, supplier: "gupta", rate: 0.5, stock: 8, aliases: ["sabudana", "sago", "साबूदाना"] },
  { name: "Singhada Atta (500g)", category: "singhada", unit: "pack", pack_size: 1, cost: 70, sell: 90, supplier: "gupta", rate: 0.2, stock: 4, aliases: ["singhada", "singhara", "सिंघाड़ा"] },
  { name: "Gulal Colours (100g)", category: "colours", unit: "pack", pack_size: 1, cost: 15, sell: 30, supplier: "patang", rate: 0.1, stock: 6, aliases: ["gulal", "colour", "color", "colours", "रंग", "गुलाल"] },
  { name: "Soan Papdi (500g)", category: "sweets", unit: "box", pack_size: 1, cost: 95, sell: 130, supplier: "gupta", rate: 0.6, stock: 10, aliases: ["soan papdi", "son papdi", "सोन पापड़ी"] },
  { name: "Kaju Katli (250g)", category: "sweets", unit: "box", pack_size: 1, cost: 220, sell: 280, supplier: "gupta", rate: 0.3, stock: 5, aliases: ["kaju katli", "काजू कतली"] },
  // Daily staples. Stock covers > lead time + 7 days (no regular restock), except Sunflower Oil above
  // (~6 days left), so the restock screen shows the Sankranti order plus one regular low-stock line.
  // Milk, bread and eggs come daily from their own vendors (supplier null).
  { name: "Doodh (Milk, 500ml)", category: "dairy", unit: "packet", pack_size: 1, cost: 30, sell: 33, supplier: null, rate: 28, stock: 40, aliases: ["doodh", "dudh", "milk", "दूध"] },
  { name: "Bread", category: "bakery", unit: "packet", pack_size: 1, cost: 38, sell: 45, supplier: null, rate: 12, stock: 18, aliases: ["bread", "pav", "ब्रेड"] },
  { name: "Ande (Eggs, 6 pcs)", category: "eggs", unit: "tray", pack_size: 6, cost: 38, sell: 45, supplier: null, rate: 8, stock: 20, aliases: ["ande", "anda", "egg", "eggs", "अंडे"] },
  { name: "Chai Patti (250g)", category: "tea", unit: "pack", pack_size: 1, cost: 115, sell: 135, supplier: "gupta", rate: 3, stock: 40, aliases: ["chai", "chay", "chai patti", "tea", "चाय", "चहा"] },
  { name: "Atta (5kg)", category: "atta", unit: "bag", pack_size: 5, cost: 230, sell: 265, supplier: "gupta", rate: 2, stock: 30, aliases: ["atta", "aata", "flour", "wheat", "आटा", "पीठ"] },
  { name: "Chawal (Rice, 1kg)", category: "rice", unit: "kg", pack_size: 1, cost: 62, sell: 75, supplier: "gupta", rate: 3, stock: 45, aliases: ["chawal", "rice", "basmati", "तांदूळ", "चावल"] },
  { name: "Toor Dal (1kg)", category: "dal", unit: "kg", pack_size: 1, cost: 140, sell: 165, supplier: "gupta", rate: 2.5, stock: 35, aliases: ["dal", "daal", "toor dal", "lentils", "दाल", "तूर डाळ"] },
  { name: "Biscuits (Glucose)", category: "biscuits", unit: "packet", pack_size: 1, cost: 8, sell: 10, supplier: "gupta", rate: 15, stock: 180, aliases: ["biscuit", "biscuits", "parle", "glucose", "बिस्किट"] },
  { name: "Nahane ka Sabun (Soap)", category: "soap", unit: "pcs", pack_size: 1, cost: 32, sell: 40, supplier: "gupta", rate: 3, stock: 45, aliases: ["sabun", "soap", "bath soap", "साबुन", "साबण"] },
  { name: "Maggi Noodles (70g)", category: "noodles", unit: "packet", pack_size: 1, cost: 12, sell: 14, supplier: "gupta", rate: 10, stock: 120, aliases: ["maggi", "noodles", "मैगी", "नूडल्स"] },
  { name: "Namak (Salt, 1kg)", category: "salt", unit: "pack", pack_size: 1, cost: 22, sell: 28, supplier: "gupta", rate: 2, stock: 25, aliases: ["namak", "salt", "मीठ", "नमक"] },
  { name: "Haldi Powder (200g)", category: "spices", unit: "pack", pack_size: 1, cost: 48, sell: 60, supplier: "gupta", rate: 1, stock: 15, aliases: ["haldi", "turmeric", "हल्दी", "हळद"] },
  // Dead stock
  { name: "Oats (500g)", category: "breakfast", unit: "pack", pack_size: 1, cost: 150, sell: 185, supplier: "gupta", rate: 0.3, stock: 18, deadForDays: 35, aliases: ["oats", "ओट्स"] },
  { name: "Olive Oil (1L)", category: "oil", unit: "bottle", pack_size: 1, cost: 720, sell: 850, supplier: "gupta", rate: 0.15, stock: 9, deadForDays: 35, aliases: ["olive oil", "zaitoon tel", "जैतून तेल"] },
];

export type Persona = "daily" | "frequent" | "weekly" | "occasional";

export type CustomerDef = {
  name: string;
  upi: string;
  persona: Persona;
  /** Usual days between visits (daily = 1). */
  gap: number;
  bill: [number, number];
  optedIn: boolean;
  /** Stopped visiting: visits run from startDaysAgo to lastDaysAgo, then nothing. */
  lapsed?: { lastDaysAgo: number; startDaysAgo: number };
  /** One of today's 4 most recent payments. */
  recent?: { amount: number; minutesAgo: number };
  /** Open udhaar: unpaid credits (daysAgo → amount); the first is the oldest. */
  dues?: Array<[daysAgo: number, amount: number]>;
  /** Paid off their khata in the current month (₹). */
  settledThisMonth?: number;
};

/**
 * Scenario customers come first: DEMO_PHONES are assigned in this order.
 * Customer names must not use Ramesh / Sharma / Gupta (owner, shop, supplier).
 */
export const CUSTOMERS: CustomerDef[] = [
  // Regulars Radar: lapsed regulars
  { name: "Mehta ji", upi: "mehta.ji@ptyes", persona: "frequent", gap: 3, bill: [115, 165], optedIn: true, lapsed: { lastDaysAgo: 12, startDaysAgo: 260 } },
  // Udhaar with open balances (these match the app design)
  { name: "Deepak Tiwari", upi: "deepak.tiwari@ptaxis", persona: "frequent", gap: 3, bill: [150, 450], optedIn: true, dues: [[21, 800], [14, 650], [6, 650]] },
  { name: "Sunita Devi", upi: "sunita.devi@ptsbi", persona: "weekly", gap: 7, bill: [300, 700], optedIn: true, dues: [[18, 500], [8, 700]] },
  { name: "Mohanlal Yadav", upi: "mohanlal.y@ptyes", persona: "frequent", gap: 2, bill: [120, 380], optedIn: true, dues: [[16, 1450], [10, 1200], [3, 800]] },
  { name: "Suresh Patil", upi: "suresh.patil@pthdfc", persona: "weekly", gap: 7, bill: [250, 600], optedIn: true, dues: [[9, 450]] },
  { name: "Kavita Joshi", upi: "kavita.joshi@ptaxis", persona: "weekly", gap: 7, bill: [300, 650], optedIn: true, dues: [[5, 890]] },
  { name: "Anjali Deshmukh", upi: "anjali.d@ptsbi", persona: "frequent", gap: 2, bill: [90, 220], optedIn: true, lapsed: { lastDaysAgo: 10, startDaysAgo: 210 } },
  { name: "Farhan Shaikh", upi: "farhan.shaikh@pthdfc", persona: "frequent", gap: 4, bill: [180, 420], optedIn: true, lapsed: { lastDaysAgo: 15, startDaysAgo: 300 } },
  { name: "Lakshmi Iyer", upi: "lakshmi.iyer@ptyes", persona: "frequent", gap: 5, bill: [250, 520], optedIn: true, lapsed: { lastDaysAgo: 18, startDaysAgo: 240 } },
  { name: "Rohit Pawar", upi: "rohit.pawar@ptaxis", persona: "frequent", gap: 3, bill: [100, 260], optedIn: true, lapsed: { lastDaysAgo: 20, startDaysAgo: 280 } },
  // Today's 4 most recent payments ("Paisa aaya kya?")
  { name: "Priya Nair", upi: "priya.nair@ptsbi", persona: "daily", gap: 1, bill: [80, 260], optedIn: true, recent: { amount: 340, minutesAgo: 2 } },
  { name: "Amit Verma", upi: "amit.verma@pthdfc", persona: "daily", gap: 1, bill: [100, 300], optedIn: true, recent: { amount: 685, minutesAgo: 9 } },
  { name: "Neha Kulkarni", upi: "neha.kulkarni@ptyes", persona: "frequent", gap: 3, bill: [120, 320], optedIn: true, recent: { amount: 190, minutesAgo: 18 } },
  { name: "Vikram Singh", upi: "vikram.singh@ptaxis", persona: "daily", gap: 1, bill: [60, 180], optedIn: true, recent: { amount: 120, minutesAgo: 32 } },
  // More open balances (total of all balances = ₹14,050). Kept newer than Kavita (5 d) so
  // the 5 design customers sort first by oldest due: Deepak, Sunita, Mohanlal, Suresh, Kavita.
  { name: "Manoj Chauhan", upi: "manoj.chauhan@ptsbi", persona: "frequent", gap: 4, bill: [200, 450], optedIn: true, dues: [[4, 750], [1, 600]] },
  { name: "Pooja Mishra", upi: "pooja.mishra@pthdfc", persona: "frequent", gap: 3, bill: [150, 380], optedIn: true, dues: [[3, 1280]] },
  { name: "Sanjay Kadam", upi: "sanjay.kadam@ptyes", persona: "weekly", gap: 7, bill: [350, 750], optedIn: true, dues: [[3, 650], [1, 500]] },
  { name: "Rekha Pillai", upi: "rekha.pillai@ptaxis", persona: "weekly", gap: 7, bill: [300, 600], optedIn: true, dues: [[2, 740], [1, 500]] },
  { name: "Imran Qureshi", upi: "imran.q@ptsbi", persona: "occasional", gap: 25, bill: [400, 900], optedIn: true, dues: [[1, 940]] },
  // Paid off their khata this month (Recovered this month = ₹6,800)
  { name: "Nitin Bhosale", upi: "nitin.bhosale@pthdfc", persona: "frequent", gap: 2, bill: [100, 300], optedIn: true, settledThisMonth: 1500 },
  { name: "Geeta Rawat", upi: "geeta.rawat@ptyes", persona: "weekly", gap: 7, bill: [300, 650], optedIn: true, settledThisMonth: 1200 },
  { name: "Harish Menon", upi: "harish.menon@ptaxis", persona: "frequent", gap: 4, bill: [200, 480], optedIn: true, settledThisMonth: 1800 },
  { name: "Swati Jadhav", upi: "swati.jadhav@ptsbi", persona: "weekly", gap: 7, bill: [250, 550], optedIn: true, settledThisMonth: 900 },
  { name: "Kiran Salunkhe", upi: "kiran.salunkhe@pthdfc", persona: "occasional", gap: 20, bill: [400, 900], optedIn: true, settledThisMonth: 1400 },
  // Other regulars
  { name: "Aarti Sawant", upi: "aarti.sawant@ptyes", persona: "daily", gap: 1, bill: [70, 220], optedIn: true },
  { name: "Prakash Shinde", upi: "prakash.shinde@ptaxis", persona: "daily", gap: 1, bill: [50, 160], optedIn: true },
  { name: "Meena Agarwal", upi: "meena.agarwal@ptsbi", persona: "frequent", gap: 3, bill: [150, 400], optedIn: true },
  { name: "Tarun Bhatt", upi: "tarun.bhatt@pthdfc", persona: "frequent", gap: 2, bill: [80, 240], optedIn: true },
  { name: "Shabana Khan", upi: "shabana.khan@ptyes", persona: "frequent", gap: 4, bill: [200, 450], optedIn: false },
  { name: "Ganesh Naik", upi: "ganesh.naik@ptaxis", persona: "weekly", gap: 7, bill: [400, 800], optedIn: false },
  { name: "Rina D'Souza", upi: "rina.dsouza@ptsbi", persona: "weekly", gap: 7, bill: [300, 700], optedIn: false },
  { name: "Ashok Pandey", upi: "ashok.pandey@pthdfc", persona: "weekly", gap: 7, bill: [350, 650], optedIn: false },
  { name: "Nisha Thakur", upi: "nisha.thakur@ptyes", persona: "occasional", gap: 22, bill: [300, 800], optedIn: false },
  { name: "Vinod Kamble", upi: "vinod.kamble@ptaxis", persona: "occasional", gap: 30, bill: [500, 1200], optedIn: false },
  { name: "Farida Ansari", upi: "farida.ansari@ptsbi", persona: "occasional", gap: 18, bill: [250, 600], optedIn: false },
  { name: "Sachin Gaikwad", upi: "sachin.gaikwad@pthdfc", persona: "occasional", gap: 26, bill: [400, 900], optedIn: false },
  { name: "Usha Nambiar", upi: "usha.nambiar@ptyes", persona: "occasional", gap: 35, bill: [300, 700], optedIn: false },
  { name: "Dinesh Chavan", upi: "dinesh.chavan@ptaxis", persona: "occasional", gap: 21, bill: [350, 750], optedIn: false },
  { name: "Komal Rane", upi: "komal.rane@ptsbi", persona: "occasional", gap: 28, bill: [200, 500], optedIn: false },
  { name: "Javed Sayyed", upi: "javed.sayyed@pthdfc", persona: "occasional", gap: 24, bill: [400, 1000], optedIn: false },
];

/** Targets the verification step checks. */
export const EXPECTED = {
  todaySales: 8450,
  /** Home card: today vs same weekday last week, up to the same time of day. */
  changeVsLastWeekPct: 12,
  totalBalance: 14050,
  recoveredThisMonth: 6800,
} as const;
