import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Alert, Button } from "@/components/common/ui";
import { tr, useLang } from "@/i18n";
import { publicApi } from "@/services/api";
import { pushState, turnPushOff, turnPushOn, type PushState } from "@/services/push";

/**
 * Alerts on this phone or browser. `offer` shows it only where it is still off, for a ticket whose status can change;
 * the account page always shows it, so it can be switched off again.
 */
export function PushAlerts({ offer = false, className }: { offer?: boolean; className?: string }) {
  useLang();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    void Promise.all([pushState(), publicApi<{ booking?: { pushAlerts?: boolean } }>("getConfig")])
      .then(([s, c]) => !left && setState(c.booking?.pushAlerts ? s : "unsupported"))
      .catch(() => !left && setState("unsupported"));
    return () => { left = true; };
  }, []);
  if (!state || (offer ? state !== "off" : state === "unsupported")) return null;
  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (on) setState(await turnPushOn());
      else {
        await turnPushOff();
        setState("off");
      }
    } catch {
      setError(tr("Alerts could not be switched on. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`card p-4 text-sm ${className ?? ""}`} aria-label={tr("Alerts on this device")}>
      <div className="flex flex-wrap items-center gap-3">
        <BellRing className="size-5 text-royal-700" aria-hidden />
        <div className="min-w-52 flex-1">
          <h2 className="font-semibold">{state === "on" ? tr("Alerts are on for this device") : tr("Get alerts on this device")}</h2>
          <p className="text-muted">{state === "blocked" ? tr("Alerts are blocked. Allow notifications for Surya Travels in your browser or phone settings.") : tr("Waitlist changes, chart prepared, delays and cancellations. Emails continue as before.")}</p>
        </div>
        {state !== "blocked" && <Button size="sm" variant={state === "on" ? "outline" : "primary"} loading={busy} onClick={() => void change(state !== "on")}>{state === "on" ? tr("Turn off") : tr("Turn on alerts")}</Button>}
      </div>
      {error && <Alert kind="error" className="mt-3">{error}</Alert>}
    </section>
  );
}
