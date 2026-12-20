import { useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import clsx from "clsx";
import { getCity, getStation, searchCities, searchStations } from "@shared";

type Kind = "station" | "city";
interface Option { value: string; label: string; hint: string }

function options(kind: Kind, q: string): Option[] {
  if (kind === "station") return searchStations(q, 8).map((s) => ({ value: s.code, label: s.name, hint: `${s.code} · ${s.city}${s.halt ? " · Halt (Local only)" : ""}` }));
  return searchCities(q, 8).map((c) => ({ value: c.id, label: c.name, hint: c.state }));
}

export function stopLabel(kind: Kind, value: string): string {
  if (kind === "station") {
    const s = getStation(value);
    return s ? `${s.name} (${s.code})` : value;
  }
  return getCity(value)?.name ?? value;
}

/** True when every stop is a known station code (railway) or city id (bus). */
export function allKnown(kind: Kind, stops: string[]): boolean {
  return stops.every((v) => (kind === "station" ? !!getStation(v) : !!getCity(v)));
}

/** Moves the item at index `from` to index `to` (both in the original array). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * Drag-and-drop row reordering: spread rowProps(i) onto each row and handleProps(i) onto its grip. Rows only
 * become draggable while the grip is held, so text in the row's inputs can still be selected normally.
 */
export function useRowDrag(onMove: (from: number, to: number) => void) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [armed, setArmed] = useState<number | null>(null);
  const handleProps = (i: number) => ({
    onMouseDown: () => setArmed(i),
    onMouseUp: () => setArmed(null),
    className: "size-4 shrink-0 cursor-grab text-muted",
    "aria-hidden": true as const,
  });
  const rowProps = (i: number) => ({
    draggable: armed === i,
    onDragStart: (e: React.DragEvent) => { setDragging(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); },
    onDragOver: (e: React.DragEvent) => { if (dragging === null) return; e.preventDefault(); setOver(i); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (dragging !== null) onMove(dragging, i); setDragging(null); setOver(null); },
    onDragEnd: () => { setDragging(null); setOver(null); setArmed(null); },
  });
  return { rowProps, handleProps, dragging, over };
}

/**
 * Ordered stop list where every stop is picked from Surya's station (or city) list: type a few letters, then
 * Tab or Enter adds the highlighted match. Free text can't be added.
 */
export function StopsPicker({ kind, value, onChange, label }: { kind: Kind; value: string[]; onChange: (v: string[]) => void; label: string }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const matches = useMemo(() => (q.trim() ? options(kind, q).filter((o) => !value.includes(o.value)) : []), [kind, q, value]);

  /** Where the next picked stop goes: null = at the end. */
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const { rowProps, handleProps, dragging, over } = useRowDrag((from, to) => onChange(moveItem(value, from, to)));

  const add = (o: Option) => {
    const at = insertAt ?? value.length;
    onChange([...value.slice(0, at), o.value, ...value.slice(at)]);
    setInsertAt(null);
    setQ("");
    setHi(0);
    inputRef.current?.focus();
  };
  const move = (i: number, d: -1 | 1) => onChange(moveItem(value, i, i + d));
  const insertAfter = (i: number) => {
    setInsertAt(i + 1);
    inputRef.current?.focus();
  };

  return (
    <div>
      <span className="label">{label}</span>
      {value.length > 0 && (
        <ol className="mb-2 divide-y divide-line rounded-lg border border-line">
          {value.map((v, i) => (
            <li
              key={v}
              {...rowProps(i)}
              className={clsx("flex items-center gap-2 px-3 py-1.5 text-sm", dragging === i && "opacity-40", over === i && dragging !== i && "bg-royal-50", insertAt === i + 1 && "border-b-2 border-b-royal-500")}
            >
              <GripVertical {...handleProps(i)} />
              <span className="w-6 text-xs text-muted">{i + 1}.</span>
              <span className={clsx("flex-1", !(kind === "station" ? getStation(v) : getCity(v)) && "text-red-600")}>
                {stopLabel(kind, v)}
                {i === 0 && <span className="ml-2 text-xs text-muted">source</span>}
                {i === value.length - 1 && value.length > 1 && <span className="ml-2 text-xs text-muted">destination</span>}
              </span>
              <button type="button" aria-label={`Move ${stopLabel(kind, v)} up`} disabled={i === 0} onClick={() => move(i, -1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowUp className="size-4" /></button>
              <button type="button" aria-label={`Move ${stopLabel(kind, v)} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowDown className="size-4" /></button>
              <button type="button" aria-label={`Insert a stop after ${stopLabel(kind, v)}`} title="Insert a stop after this one" disabled={i === value.length - 1} onClick={() => insertAfter(i)} className="text-muted hover:text-royal-600 disabled:opacity-30"><Plus className="size-4" /></button>
              <button type="button" aria-label={`Remove ${stopLabel(kind, v)}`} onClick={() => onChange(value.filter((x) => x !== v))} className="text-muted hover:text-red-600"><X className="size-4" /></button>
            </li>
          ))}
        </ol>
      )}
      <div className="relative">
        <input
          ref={inputRef}
          className="input"
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          placeholder={
            insertAt !== null
              ? `Stop to insert at position ${insertAt + 1}: type a name, then Tab`
              : kind === "station" ? "Add a station: type a name or code, then Tab" : "Add a city: type a name, then Tab"
          }
          value={q}
          onChange={(e) => { setQ(e.target.value); setHi(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
            else if ((e.key === "Tab" || e.key === "Enter") && matches.length > 0 && q.trim()) { e.preventDefault(); add(matches[hi] ?? matches[0]!); }
            else if (e.key === "Enter") e.preventDefault();
            else if (e.key === "Escape" && insertAt !== null) setInsertAt(null);
            else if (e.key === "Backspace" && !q && value.length && insertAt === null) onChange(value.slice(0, -1));
          }}
        />
        {open && matches.length > 0 && (
          <ul id={listId} role="listbox" className="absolute z-50 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
            {matches.map((o, i) => (
              <li
                key={o.value}
                role="option"
                aria-selected={i === hi}
                onMouseDown={(e) => { e.preventDefault(); add(o); }}
                onMouseEnter={() => setHi(i)}
                className={clsx("flex cursor-pointer justify-between gap-3 px-3 py-2 text-sm", i === hi && "bg-royal-50")}
              >
                <span className="font-medium">{o.label}</span>
                <span className="text-xs text-muted">{o.hint}</span>
              </li>
            ))}
          </ul>
        )}
        {open && q.trim() && matches.length === 0 && (
          <p className="mt-1 text-xs text-muted">No {kind === "station" ? "station" : "city"} matches "{q}".</p>
        )}
      </div>
      {insertAt !== null && (
        <p className="mt-1 text-xs text-royal-700">
          The next station you pick goes in at position {insertAt + 1}.{" "}
          <button type="button" className="underline" onClick={() => setInsertAt(null)}>Add at the end instead</button>
        </p>
      )}
      <p className="mt-1 text-xs text-muted">Source first, destination last. Drag a row, or use the arrows, to reorder; + inserts a stop after that row.</p>
    </div>
  );
}

/** Single station field: type a name or code, Tab/Enter picks the highlighted station. Only known stations stick. */
export function StationInput({ value, onChange, ariaLabel }: { value: string; onChange: (code: string) => void; ariaLabel: string }) {
  const [q, setQ] = useState<string | null>(null);
  const [hi, setHi] = useState(0);
  const listId = useId();
  const text = q ?? (getStation(value) ? `${getStation(value)!.name} (${value})` : value);
  const matches = q && q.trim() ? searchStations(q, 8) : [];
  const pick = (code: string) => { onChange(code); setQ(null); setHi(0); };
  return (
    <div className="relative">
      <input
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        className={clsx("input h-9 w-56", value && !getStation(value) && "border-red-400")}
        value={text}
        placeholder="Station name or code"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { setQ(e.target.value); setHi(0); }}
        onBlur={() => setTimeout(() => setQ(null), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if ((e.key === "Tab" || e.key === "Enter") && matches.length) { if (e.key === "Enter") e.preventDefault(); pick((matches[hi] ?? matches[0]!).code); }
        }}
      />
      {matches.length > 0 && (
        <ul id={listId} role="listbox" className="absolute z-50 mt-1 max-h-60 w-72 overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {matches.map((s, i) => (
            <li key={s.code} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); pick(s.code); }} onMouseEnter={() => setHi(i)} className={clsx("flex cursor-pointer justify-between gap-2 px-3 py-1.5 text-sm", i === hi && "bg-royal-50")}>
              <span className="font-medium">{s.name}</span><span className="text-xs text-muted">{s.code} · {s.city}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
