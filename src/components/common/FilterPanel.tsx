import { useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { clsx } from "clsx";
import { Button } from "./ui";
import { tr, useLang } from "@/i18n";

/** Sidebar on desktop, slide-over sheet on mobile. */
export function FilterPanel({ children, activeCount, onReset }: { children: ReactNode; activeCount: number; onReset: () => void }) {
  useLang();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="lg:hidden">
        <Button variant="outline" onClick={() => setOpen(true)} icon={<SlidersHorizontal className="size-4" />}>
          {tr("Filters{0}", activeCount ? ` (${activeCount})` : "")}
        </Button>
      </div>
      <aside
        className={clsx(
          "lg:block",
          open ? "fixed inset-0 z-50 flex flex-col bg-white lg:static lg:z-auto" : "hidden",
        )}
        aria-label={tr("Filters")}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3 lg:hidden">
          <h2 className="font-semibold">{tr("Filters")}</h2>
          <button onClick={() => setOpen(false)} aria-label={tr("Close filters")} className="rounded p-1 hover:bg-canvas"><X className="size-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 lg:card lg:p-4">
          <div className="mb-3 hidden items-center justify-between lg:flex">
            <h2 className="text-sm font-semibold">{tr("Filters")}</h2>
            {activeCount > 0 && <button onClick={onReset} className="text-xs font-semibold text-royal-700 hover:underline">{tr("Reset")}</button>}
          </div>
          <div className="space-y-5">{children}</div>
        </div>
        <div className="flex gap-2 border-t border-line p-3 lg:hidden">
          <Button variant="outline" block onClick={onReset}>{tr("Reset")}</Button>
          <Button block onClick={() => setOpen(false)}>{tr("Show results")}</Button>
        </div>
      </aside>
    </>
  );
}

export function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
        active ? "border-royal-600 bg-royal-50 text-royal-700" : "border-line bg-white text-ink hover:border-muted/40",
      )}
    >
      {children}
    </button>
  );
}

export function SortBar<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  useLang();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="sort" className="text-sm text-muted">{tr("Sort by")}</label>
      <select id="sort" value={value} onChange={(e) => onChange(e.target.value as T)} className="input h-10 w-auto py-1.5">
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}
