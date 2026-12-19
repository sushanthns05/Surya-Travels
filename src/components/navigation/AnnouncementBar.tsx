import { useState } from "react";
import { X } from "lucide-react";
import { clsx } from "clsx";
import { useAsync } from "@/hooks/useAsync";
import { getAnnouncements } from "@/services/content";

export function AnnouncementBar() {
  const { data } = useAsync(getAnnouncements, []);
  const [dismissed, setDismissed] = useState<string[]>(() => JSON.parse(sessionStorage.getItem("st.dismissed") ?? "[]"));
  const items = (data ?? []).filter((a) => !dismissed.includes(a.id));
  if (!items.length) return null;
  const a = items[0];
  const dismiss = () => {
    const next = [...dismissed, a.id];
    setDismissed(next);
    sessionStorage.setItem("st.dismissed", JSON.stringify(next));
  };
  return (
    <div className={clsx("no-print text-sm", a.kind === "warning" ? "bg-sun-50 text-amber-900" : a.kind === "promo" ? "bg-royal-50 text-navy-900" : "bg-navy-50 text-navy-900")} role="region" aria-label="Announcement">
      <div className="container-page flex items-start gap-3 py-2">
        <p className="flex-1">
          <span className="font-semibold">{a.title}.</span> {a.body}
        </p>
        <button onClick={dismiss} className="rounded p-0.5 hover:bg-black/5" aria-label="Dismiss announcement">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
