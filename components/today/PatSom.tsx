"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { SomArt } from "@/components/art/Som";
import { SparkleIcon } from "@/components/art/farm/SparkleArt";
import { getSupabase } from "@/lib/supabase/client";
import { notifyWalletChange } from "@/lib/market/changes";
import { sfx } from "@/lib/sound/sfx";

type Gift = { gift: "dust" | "coins"; coins: number };

/**
 * The morning pat (Minnie OK 2026-11-27, from Country Life's daily pet): once a wake-day, after a
 * live "I'm up", one tap and Som brings a small gift. The server decides it (`pat_som`): 30%
 * sparkle dust (+2% on the next harvest), else 5 coins. Hidden once patted today, and when the
 * server has no pat yet (before the sparkle migration).
 */
export function PatSom({ today }: { today: string }) {
  const t = useTranslations("farm.sparkle");
  const client = getSupabase();
  const [state, setState] = useState<"hidden" | "ready" | "busy" | "error">("hidden");
  const [gift, setGift] = useState<Gift | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client
      .from("game_state")
      .select("pat_on")
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data) return; // no column yet (42703) or offline: no card
        setState((data as { pat_on: string | null }).pat_on === today ? "hidden" : "ready");
      });
    return () => {
      cancelled = true;
    };
  }, [client, today]);

  if (gift) {
    return (
      <p
        role="status"
        className="mx-4 mb-3 flex items-center gap-3 rounded-[var(--radius-lg)] bg-surface p-3 text-sm font-bold lg:mx-6"
      >
        {gift.gift === "dust" ? (
          <SparkleIcon className="h-10 w-10 shrink-0" />
        ) : (
          <SomArt pose="happy" className="h-10 w-10 shrink-0" />
        )}
        <span>{gift.gift === "dust" ? t("patDust") : t("patCoins", { n: gift.coins })}</span>
      </p>
    );
  }
  if (state === "hidden") return null;

  const pat = async () => {
    setState("busy");
    const { data, error } = await client.rpc("pat_som");
    if (error) {
      setState("error");
      return;
    }
    const r = data as { already?: boolean; gift?: "dust" | "coins"; coins?: number };
    if (r.already || !r.gift) {
      setState("hidden");
      return;
    }
    if (r.gift === "dust") sfx.sparkle();
    else sfx.coin();
    if (r.gift === "coins") notifyWalletChange();
    setGift({ gift: r.gift, coins: r.coins ?? 0 });
  };

  return (
    <section className="mx-4 mb-3 flex items-center gap-3 rounded-[var(--radius-lg)] bg-surface p-3 lg:mx-6">
      <SomArt pose="stretch" className="h-12 w-12 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-xs text-muted">{t("patHint")}</p>
        <button
          type="button"
          aria-label={t("patLabel")}
          disabled={state === "busy"}
          onClick={() => void pat()}
          className="tap min-h-11 rounded-full bg-primary-soft px-4 text-left text-sm font-bold disabled:opacity-60"
        >
          {t("pat")}
        </button>
      </div>
      {state === "error" && (
        <span role="alert" className="text-xs font-bold text-accent">
          {t("patError")}
        </span>
      )}
    </section>
  );
}
