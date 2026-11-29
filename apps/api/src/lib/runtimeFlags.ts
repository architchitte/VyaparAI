/**
 * Panic switches (POST /dev/mode): flip the MOCK_* flags at runtime, no restart. Every module reads
 * env.MOCK_* at call time, so overriding the values on `env` is enough. Overrides live in memory
 * and last until the API restarts; then .env wins again.
 */
import { env } from "./env";

export const FLAG_KEYS = {
  mockPaytm: "MOCK_PAYTM",
  mockWhatsapp: "MOCK_WHATSAPP",
  mockVoice: "MOCK_VOICE",
  mockLlm: "MOCK_LLM",
} as const;

export type FlagName = keyof typeof FLAG_KEYS;
export type Flags = Record<FlagName, boolean>;

const names = Object.keys(FLAG_KEYS) as FlagName[];
let jobsPaused = false;

/** The .env values at startup. */
const fromEnvFile: Flags = Object.fromEntries(names.map((n) => [n, env[FLAG_KEYS[n]]])) as Flags;

export function areJobsPaused(): boolean {
  return jobsPaused;
}

export function setJobsPaused(paused: boolean): boolean {
  const prev = jobsPaused;
  jobsPaused = paused;
  return prev !== paused;
}

export function currentFlags(): Flags {
  return Object.fromEntries(names.map((n) => [n, env[FLAG_KEYS[n]]])) as Flags;
}

export function modeView() {
  const flags = currentFlags();
  return {
    flags,
    pauseJobs: jobsPaused,
    envFile: fromEnvFile,
    overridden: names.filter((n) => flags[n] !== fromEnvFile[n]),
    note: "Overrides live in memory until the API restarts; then apps/api/.env applies again.",
  };
}

/** Applies the given flags and returns the names that actually changed. */
export function setFlags(patch: Partial<Flags>): FlagName[] {
  const changed: FlagName[] = [];
  for (const n of names) {
    const value = patch[n];
    if (value === undefined || env[FLAG_KEYS[n]] === value) continue;
    env[FLAG_KEYS[n]] = value;
    changed.push(n);
  }
  if (changed.length) {
    console.log(`[mode] ${changed.map((n) => `${FLAG_KEYS[n]}=${env[FLAG_KEYS[n]]}`).join(", ")} (runtime override)`);
  }
  return changed;
}
