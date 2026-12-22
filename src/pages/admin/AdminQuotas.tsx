import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { Alert, Button, PageHeader, Spinner, TextInput } from "@/components/common/ui";
import { adminApi, errorMessage } from "@/services/api";
import { useAuth } from "@/contexts/AuthContext";
import { AdminSection } from "./adminCommon";
import { CHAIR_CLASSES, HELD_QUOTA_HELP, HELD_QUOTA_NAMES, isStaffQuota, TATKAL_CLASSES, TRAIN_CLASSES, type HeldQuota, type HeldQuotaRules, type QuotaSettings, type TrainClass } from "@shared";

const ORDER: HeldQuota[] = ["PT", "LD", "SS", "HP", "DP", "EQ"];
const whole = (v: string, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
const hasQuota = (q: HeldQuota, c: TrainClass) => (q === "SS" ? !CHAIR_CLASSES.includes(c) : q === "PT" ? TATKAL_CLASSES.includes(c) : true);

/** Switch quotas on and off, and set how many berths each one keeps on every train run. */
export function AdminQuotas() {
  const { role } = useAuth();
  const canEdit = role === "super_admin";
  const [s, setS] = useState<QuotaSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    adminApi<QuotaSettings>("getQuotaSettings").then((v) => setS((cur) => cur ?? v)).catch((e) => setMsg({ kind: "error", text: errorMessage(e) }));
  }, []);

  const save = async () => {
    if (!s) return;
    setSaving(true);
    setMsg(null);
    try {
      const r = await adminApi<{ settings: QuotaSettings; runs: number; confirmed: number; failed: number }>("updateQuotaSettings", s);
      setS(r.settings);
      setMsg({
        kind: r.failed ? "error" : "success",
        text: `Quotas saved. Upcoming runs updated: ${r.runs}. Waiting passengers confirmed: ${r.confirmed}.${r.failed ? ` Runs that could not be updated: ${r.failed}. Save again to retry them.` : ""}`,
      });
    } catch (e) {
      setMsg({ kind: "error", text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Quotas" subtitle="Berths kept for certain passengers on every train run. Unsold ones go to General when Tatkal closes." />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!s ? (
        !msg && <Spinner label="Loading" className="py-10" />
      ) : (
        <>
          <Alert kind="info">
            Berths are taken from General and never exceed half of a class. Saving applies to upcoming trains straight away: only free berths are used, never sold ones, and none while passengers are waiting.
          </Alert>
          {ORDER.map((q) => {
            const r = s.quotas[q];
            const set = (p: Partial<HeldQuotaRules>) => setS({ ...s, quotas: { ...s.quotas, [q]: { ...r, ...p } } });
            return (
              <AdminSection key={q} title={HELD_QUOTA_NAMES[q]}>
                <div className="space-y-4 p-4">
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={r.enabled} disabled={!canEdit} onChange={(e) => set({ enabled: e.target.checked })} />
                    <span><b>{HELD_QUOTA_NAMES[q]} is {r.enabled ? "on" : "off"}.</b> {HELD_QUOTA_HELP[q]}{isStaffQuota(q) ? " Book it in Counter booking; the normal fare is charged." : ""}</span>
                  </label>
                  {r.enabled && (
                    <>
                      <div>
                        <p className="mb-2 text-sm font-medium">Berths kept on each run (0 = not offered)</p>
                        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                          {TRAIN_CLASSES.filter((c) => hasQuota(q, c)).map((c) => (
                            <TextInput key={c} label={c} type="number" min={0} max={500} disabled={!canEdit} value={String(r.berths[c] ?? 0)} onChange={(e) => set({ berths: { ...r.berths, [c]: whole(e.target.value, 500) } })} />
                          ))}
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <TextInput label="Max passengers per booking" type="number" min={1} max={6} disabled={!canEdit} value={String(r.maxPassengers)} onChange={(e) => set({ maxPassengers: Math.max(1, whole(e.target.value, 6)) })} />
                        {q === "PT" && (
                          <>
                            <TextInput label="Fare increase, first berth (%)" type="number" min={0} max={500} disabled={!canEdit} value={String(s.premium.startPct)} onChange={(e) => setS({ ...s, premium: { ...s.premium, startPct: whole(e.target.value, 500) } })} />
                            <TextInput label="Highest fare increase (%)" type="number" min={0} max={500} disabled={!canEdit} value={String(s.premium.maxPct)} onChange={(e) => setS({ ...s, premium: { ...s.premium, maxPct: whole(e.target.value, 500) } })} hint="The fare rises towards this as berths sell." />
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </AdminSection>
            );
          })}
          {canEdit ? <Button onClick={save} loading={saving} icon={<Save className="size-4" />}>Save quotas</Button> : <p className="text-sm text-muted">Only a super admin can change these.</p>}
        </>
      )}
    </div>
  );
}
