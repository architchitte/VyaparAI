import type { CustomerDef } from "./config";
import type { FestivalCalendar } from "./festivals";
import type { Random } from "./random";
import type { IstClock } from "./time";

/** Everything the generators share. */
export type SeedContext = {
  rng: Random;
  clock: IstClock;
  festivals: FestivalCalendar;
  merchantId: string;
  walkInHashes: string[];
};

export type SeededCustomer = CustomerDef & { id: string; payer_id_hash: string; phone: string | null };

export type SeededItem = {
  id: string;
  name: string;
  category: string;
  unit: string;
  sell: number;
  cost: number;
  rate: number;
  deadForDays?: number;
  supplierId: string | null;
};
