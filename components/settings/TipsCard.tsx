"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useTipsStore } from "@/lib/tips/useTips";

/** More → Tips: bring back the first-time tips (seen ones and "Skip all tips" both reset). */
export function TipsCard() {
  const t = useTranslations("tips");
  const showAgain = useTipsStore((s) => s.showAgain);
  // "Turn tips off" lives here now, not on every bubble (it invited skipping, Minnie 2026-11-30).
  const skipAll = useTipsStore((s) => s.skipAll);
  const load = useTipsStore((s) => s.load);
  const loaded = useTipsStore((s) => s.loaded);
  const off = useTipsStore((s) => s.off);
  useEffect(() => {
    void load();
  }, [load]);
  const [done, setDone] = useState<"on" | "off" | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section id="tips" className="mx-4 mb-3 rounded-[var(--radius-lg)] bg-surface p-4 lg:mx-6">
      <h2 className="mb-1 text-lg font-bold">{t("title")}</h2>
      <p className="mb-3 text-sm text-muted">{t("moreHint")}</p>
      <Button
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          // Confirm only once the account has saved it: leaving at once must not lose it.
          setBusy(true);
          try {
            await showAgain();
            setDone("on");
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("showAgain")}
      </Button>
      <Button
        variant="ghost"
        className="ml-2 aria-disabled:opacity-50"
        aria-disabled={!loaded || off}
        onClick={() => {
          if (!loaded || off) return;
          skipAll();
          setDone("off");
        }}
      >
        {t("skipAll")}
      </Button>
      <p role="status" className="mt-2 text-sm font-bold text-primary">
        {done === "on" ? t("shownAgain") : done === "off" || (loaded && off) ? t("turnedOff") : ""}
      </p>
    </section>
  );
}
