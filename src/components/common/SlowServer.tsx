import { useEffect, useState } from "react";
import { ServerCog } from "lucide-react";
import { Button } from "@/components/common/ui";
import { tr, useLang } from "@/i18n";

/** Shown inside a page that is loading: says so when the server takes long to answer, and lets the customer ask again. */
export function SlowServer({ onRetry, afterMs = 5000 }: { onRetry: () => void; afterMs?: number }) {
  useLang();
  const [tries, setTries] = useState(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), afterMs);
    return () => clearTimeout(t);
  }, [tries, afterMs]);
  if (!slow) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-white p-3 text-sm">
      <ServerCog className="size-5 shrink-0 text-royal-700" aria-hidden />
      <p className="min-w-0 flex-1 font-medium">{tr("Waking up the server, please wait")}</p>
      <Button size="sm" variant="outline" onClick={() => { setSlow(false); setTries((n) => n + 1); onRetry(); }}>{tr("Try again")}</Button>
    </div>
  );
}
