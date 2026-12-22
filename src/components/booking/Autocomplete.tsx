import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { tr, useLang } from "@/i18n";

export interface Option {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
}

/** Accessible combobox (ARIA 1.2 pattern) with keyboard navigation. */
export function Autocomplete({
  label,
  value,
  onChange,
  search,
  display,
  placeholder,
  icon,
  error,
  id: idProp,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  search: (q: string) => Option[];
  display: (value: string) => string;
  placeholder?: string;
  icon?: ReactNode;
  error?: string;
  id?: string;
}) {
  useLang();
  const auto = useId();
  const id = idProp ?? auto;
  const listId = `${id}-list`;
  const [text, setText] = useState(value ? display(value) : "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value ? display(value) : "");
  }, [value, display]);

  const options = useMemo(() => search(open && text !== display(value) ? text : ""), [search, text, open, value, display]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) {
        setOpen(false);
        setText(value ? display(value) : "");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [value, display]);

  const choose = (o: Option) => {
    onChange(o.value);
    setText(display(o.value));
    setOpen(false);
  };

  return (
    <div ref={wrap} className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{label}</label>
      <div className="relative">
        {icon && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">{icon}</span>}
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${id}-opt-${active}` : undefined}
          aria-invalid={!!error || undefined}
          autoComplete="off"
          className={clsx("input h-12 text-[0.95rem] font-medium", icon && "pl-10", error && "input-error")}
          placeholder={placeholder}
          value={text}
          onFocus={(e) => {
            setOpen(true);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, options.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && open && options[active]) {
              e.preventDefault();
              choose(options[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      {open && (
        <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-72 w-full min-w-64 overflow-auto rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-raised)]">
          {options.length === 0 && <li className="px-3 py-3 text-sm text-muted">{tr("No matches")}</li>}
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={o.value === value}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx("flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5", i === active && "bg-royal-50")}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{o.label}</span>
                {o.sublabel && <span className="block truncate text-xs text-muted">{o.sublabel}</span>}
              </span>
              {o.badge && <span className="rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{o.badge}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
