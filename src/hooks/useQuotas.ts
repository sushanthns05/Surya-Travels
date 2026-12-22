import { useEffect, useState } from "react";
import { publicApi } from "@/services/api";
import { PUBLIC_HELD_QUOTAS, QUOTA_NAMES, type PublicHeldQuota, type Quota } from "@shared";

export interface QuotaOption {
  code: Quota;
  name: string;
}
const option = (code: Quota): QuotaOption => ({ code, name: QUOTA_NAMES[code] });

let offered: Promise<PublicHeldQuota[]> | null = null;

/** The quotas customers can choose: General, Tatkal and those switched on in Admin → Quotas. */
export function useQuotaOptions(): QuotaOption[] {
  const [extra, setExtra] = useState<PublicHeldQuota[]>([]);
  useEffect(() => {
    let live = true;
    offered ??= publicApi<{ quotas?: { code: PublicHeldQuota }[] }>("getConfig").then((c) => (c.quotas ?? []).map((q) => q.code));
    offered.then((q) => live && setExtra(q)).catch(() => { offered = null; });
    return () => { live = false; };
  }, []);
  return [option("GN"), option("TQ"), ...extra.map(option)];
}

/** A quota from the page address; anything unknown (or issued by staff only) is General. */
export const quotaFromUrl = (v: string | null): Quota => (v === "TQ" || (PUBLIC_HELD_QUOTAS as readonly string[]).includes(v ?? "") ? (v as Quota) : "GN");
