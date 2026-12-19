import type { Booking } from "@/services/bookings";
import { formatDateIST } from "@shared";

export function bookingTitle(b: Pick<Booking, "mode" | "journey">): string {
  const j = b.journey;
  return b.mode === "train"
    ? `${j.trainNumber} ${j.trainName} · ${j.from} → ${j.to} · ${formatDateIST(j.journeyDate)}`
    : `${j.operatorName} · ${j.fromCity} → ${j.toCity} · ${formatDateIST(j.journeyDate)}`;
}

export function routeLabel(b: Pick<Booking, "mode" | "journey">): string {
  const j = b.journey;
  return b.mode === "train" ? `${j.fromName} → ${j.toName}` : `${j.fromCity} → ${j.toCity}`;
}

export const GENDER_LABEL: Record<string, string> = { M: "Male", F: "Female", O: "Other" };

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Neutralise spreadsheet formula injection and quote special characters.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\n");
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
