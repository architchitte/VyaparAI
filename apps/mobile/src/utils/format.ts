import type { UiLanguage } from "@/context/AppContext";

/** Format an amount in Indian Rupee grouping (e.g. ₹14,050). */
export function formatINR(amount: number, opts?: { signed?: boolean }): string {
  const abs = Math.abs(Math.round(amount * 100) / 100);
  const hasDecimals = Math.abs(abs - Math.round(abs)) > 0.001;
  const formatted = abs.toLocaleString("en-IN", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  });
  if (opts?.signed) {
    return `${amount < 0 ? "-" : "+"}₹${formatted}`;
  }
  return `${amount < 0 ? "-" : ""}₹${formatted}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatShortTime(iso: string, lang: UiLanguage = "en"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function isWithinMinutes(iso: string | null | undefined, minutes: number): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return Date.now() - t <= minutes * 60_000;
}

export function minutesRemaining(untilIso: string | null | undefined): number {
  if (!untilIso) return 0;
  const diff = new Date(untilIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 60_000));
}

export function sameWeekdayLabel(date = new Date(), lang: UiLanguage = "en"): string {
  return date.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-US", { weekday: "long" });
}

export function isTodayIST(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(d) === fmt.format(new Date());
  } catch {
    const istOffsetMs = 5.5 * 60 * 60_000;
    const dIst = new Date(d.getTime() + istOffsetMs);
    const nIst = new Date(Date.now() + istOffsetMs);
    return dIst.toISOString().slice(0, 10) === nIst.toISOString().slice(0, 10);
  }
}
