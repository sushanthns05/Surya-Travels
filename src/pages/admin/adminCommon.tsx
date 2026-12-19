import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getDocs, limit, query, startAfter, type DocumentSnapshot, type Query } from "firebase/firestore";
import { clsx } from "clsx";
import { Button } from "@/components/common/ui";
import { errorMessage } from "@/services/api";

/** Cursor-paginated Firestore query for admin tables. */
export function usePagedQuery<T>(build: () => Query | null, deps: unknown[], pageSize = 25) {
  const [items, setItems] = useState<(T & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const cursor = useRef<DocumentSnapshot | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (reset: boolean) => {
      const q = build();
      if (!q) {
        setItems([]);
        setLoading(false);
        return;
      }
      const id = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        const snap = await getDocs(reset || !cursor.current ? query(q, limit(pageSize)) : query(q, startAfter(cursor.current), limit(pageSize)));
        if (id !== seq.current) return;
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
        cursor.current = snap.docs[snap.docs.length - 1] ?? cursor.current;
        setItems((prev) => (reset ? rows : [...prev, ...rows]));
        setHasMore(snap.size === pageSize);
      } catch (e) {
        if (id === seq.current) setError(errorMessage(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  );

  useEffect(() => {
    cursor.current = null;
    void load(true);
  }, [load]);

  return { items, loading, error, hasMore, loadMore: () => load(false), reload: () => { cursor.current = null; return load(true); }, setItems };
}

export function LoadMore({ hasMore, loading, onClick }: { hasMore: boolean; loading: boolean; onClick: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="flex justify-center border-t border-line p-3">
      <Button variant="outline" size="sm" loading={loading} onClick={onClick}>Load more</Button>
    </div>
  );
}

export function AdminSection({ title, actions, children, className }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx("card", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto">{children}</div>;
}

export function DayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Running days">
      {days.map((d, i) => (
        <button
          key={d}
          type="button"
          aria-pressed={value.includes(i)}
          onClick={() => onChange(value.includes(i) ? value.filter((x) => x !== i) : [...value, i].sort())}
          className={clsx("rounded-md border px-2.5 py-1 text-xs font-semibold", value.includes(i) ? "border-royal-600 bg-royal-50 text-royal-700" : "border-line text-muted")}
        >
          {d}
        </button>
      ))}
      <button type="button" className="px-2 text-xs font-semibold text-royal-700" onClick={() => onChange([0, 1, 2, 3, 4, 5, 6])}>Daily</button>
    </div>
  );
}

export function FieldErrors({ fields }: { fields: Record<string, string> }) {
  const entries = Object.entries(fields);
  if (!entries.length) return null;
  return (
    <ul className="rounded-lg bg-red-50 p-3 text-xs text-red-800" role="alert">
      {entries.map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}
    </ul>
  );
}

export function tsToMillis(v: unknown): number | null {
  if (v && typeof v === "object" && "toMillis" in v) return (v as { toMillis(): number }).toMillis();
  return null;
}
