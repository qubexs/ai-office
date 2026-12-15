import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { Report } from "./App";

/** Loads data and refreshes it every 5 seconds. */
export function useData<T>(path: string, report: Report) {
  const [state, setState] = useState<{ path: string; data: T }>();
  const load = useCallback(() => api<T>(path).then((data) => setState({ path, data }), report), [path, report]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);
  // Never show the previous path's data under a new heading.
  return [state?.path === path ? state.data : undefined, load] as const;
}
export const useList = <T,>(path: string, report: Report) => useData<T[]>(path, report);
