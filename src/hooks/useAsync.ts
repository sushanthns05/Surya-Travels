import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/services/api";

/** Runs an async loader when deps change; exposes data / error / loading and a reload(). */
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const run = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const v = await loader();
      if (id === seq.current) setData(v);
    } catch (e) {
      if (id === seq.current) setError(errorMessage(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void run();
  }, [run]);
  /** Reloads in the background without showing a loading state; keeps the current data if it fails. */
  const refresh = useCallback(async () => {
    const id = seq.current;
    try {
      const v = await loader();
      if (id === seq.current) setData(v);
    } catch {
      /* keep showing the last good data */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload: run, refresh, setData };
}

/** Calls `refresh` every `ms` while the tab is visible, and right away when the user comes back to it. */
export function useLiveRefresh(refresh: () => Promise<unknown>, ms = 30_000, enabled = true): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    setAt(Date.now());
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void refresh().then(() => setAt(Date.now()));
    };
    const t = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, ms, enabled]);
  return at;
}
