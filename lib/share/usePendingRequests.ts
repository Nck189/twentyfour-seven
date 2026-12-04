"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

/** Fired after the owner answers a request, so every count refreshes at once. */
export const REQUESTS_CHANGED = "247-requests-changed";

/**
 * How many time requests wait for an answer (R-M12-11): pending and not yet over. Shown on the
 * More tab, the Sharing group and the app icon (where the browser supports badges). Refreshes on
 * open, on return to the app, on a route change and after an answer; null until known or when the
 * read fails.
 */
export function usePendingRequests(
  /** Refresh when this changes too (AppShell passes the route: a request that came meanwhile shows). */
  refreshKey?: string,
): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const r = await getSupabase()
        .from("booking_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending")
        .gt("end_at", new Date().toISOString());
      if (cancelled || r.error) return;
      const count = r.count ?? 0;
      setN(count);
      // The app icon badge: iPhone (Home Screen app, notifications on) and desktop browsers.
      const nav = navigator as Navigator & {
        setAppBadge?: (n: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined);
      else void nav.clearAppBadge?.().catch(() => undefined);
    };
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const onChanged = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(REQUESTS_CHANGED, onChanged);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(REQUESTS_CHANGED, onChanged);
    };
  }, [refreshKey]);
  return n;
}
