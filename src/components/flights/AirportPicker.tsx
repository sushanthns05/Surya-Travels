import { useEffect, useId, useRef, useState } from "react";
import { clsx } from "clsx";
import { Loader2, PlaneTakeoff } from "lucide-react";
import { findAirports, knownAirport, loadAirports } from "@/services/flights";
import type { Airport } from "@shared/flights";
import { say, tr } from "@/i18n";

const show = (a: Airport | undefined, code: string) => (a ? `${a.city} (${a.iata})` : code);

/** Search box for every airport in the world, by city, name, country or code. */
export function AirportPicker({ label, value, onChange, error, placeholder }: { label: string; value: string; onChange: (iata: string) => void; error?: string; placeholder?: string }) {
  const id = useId();
  const [text, setText] = useState(value ? show(knownAirport(value), value) : "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<Airport[] | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let on = true;
    setText(value ? show(knownAirport(value), value) : "");
    if (value && !knownAirport(value)) void loadAirports([value]).then((a) => on && a[0] && setText(show(a[0], value))).catch(() => undefined);
    return () => { on = false; };
  }, [value]);

  const typed = open ? text.trim() : "";
  useEffect(() => {
    if (!typed || typed === show(knownAirport(value), value)) return setOptions(null);
    let on = true;
    setBusy(true);
    const t = window.setTimeout(() => {
      findAirports(typed).then((a) => { if (on) { setOptions(a); setActive(0); } }).catch(() => on && setOptions([])).finally(() => on && setBusy(false));
    }, 180);
    return () => { on = false; window.clearTimeout(t); setBusy(false); };
  }, [typed, value]);

  const close = () => { setOpen(false); setText(value ? show(knownAirport(value), value) : ""); };
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  });
  const choose = (a: Airport) => { onChange(a.iata); setText(show(a, a.iata)); setOpen(false); };
  const list = open && options !== null;

  return (
    <div ref={box} className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">{busy ? <Loader2 className="size-4 animate-spin" /> : <PlaneTakeoff className="size-4" />}</span>
        <input
          id={id}
          role="combobox"
          aria-expanded={list}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={list && options[active] ? `${id}-${active}` : undefined}
          aria-invalid={!!error || undefined}
          autoComplete="off"
          className={clsx("input h-12 pl-10 text-[0.95rem] font-medium", error && "input-error")}
          placeholder={placeholder ?? tr("City, airport or code")}
          value={text}
          onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
          onChange={(e) => { setText(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, (options?.length ?? 1) - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && list && options[active]) { e.preventDefault(); choose(options[active]); }
            else if (e.key === "Escape" || e.key === "Tab") close();
          }}
        />
      </div>
      {error && <p className="mt-1 text-xs text-red-600" role="alert">{say(error)}</p>}
      {list && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="absolute z-30 mt-1 max-h-72 w-full min-w-64 overflow-auto rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-raised)]">
          {options.length === 0 && <li className="px-3 py-3 text-sm text-muted">{tr("No matches")}</li>}
          {options.map((a, i) => (
            <li key={a.iata} id={`${id}-${i}`} role="option" aria-selected={a.iata === value} onMouseDown={(e) => { e.preventDefault(); choose(a); }} onMouseEnter={() => setActive(i)} className={clsx("flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5", i === active && "bg-royal-50")}>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{a.city}, {a.country}</span>
                <span className="block truncate text-xs text-muted">{a.name}</span>
              </span>
              <span className="rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{a.iata}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
