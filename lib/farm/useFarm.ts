"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BLOCK_KEYS, type BlockKey, untrackedOn } from "@/content/blocks";
import { isCropId, type CropId } from "@/content/crops";
import { isDecorId, type DecorId } from "@/content/decor";
import {
  buildDayFacts,
  farmState,
  type DayMode,
  type FarmState,
  type LogRow,
  type Planting,
} from "@/lib/game";
import { QUIET_RETRY_MS } from "@/lib/supabase/fetchWithTimeout";
import { getSupabase } from "@/lib/supabase/client";
import { notifyWalletChange, onWalletChange } from "@/lib/market/changes";
import { addDays, localDate } from "@/lib/time";
import { loadDayContext } from "@/lib/today/loadContext";
import { currentBlock, currentDayDate, timelineFor } from "@/lib/today/day";
import { FARM_HISTORY_DAYS, skyPhaseFor, type SkyPhase } from "./sky";

type PlotRow = {
  slot: string;
  crop_id: string | null;
  star: number;
  planted_on: string | null;
  harvested_on?: string | null;
};

export type YardItem = { id: string; item: DecorId; spot: number | null };

export type FarmData = {
  farm: FarmState;
  /** Block plots with nothing planted. */
  empty: BlockKey[];
  /** Blocks this person doesn't track (rule B): their plots grow on kept days. */
  untracked: BlockKey[];
  coins: number;
  /** Decor bought, oldest first (SPEC §8.9). */
  decor: DecorId[];
  /** Every decor item with its yard spot (1–8), or null when it's in storage (farm yard). */
  yard: YardItem[];
  sky: SkyPhase;
  today: string;
  /** Farmhouse upgrade level (economy v2); 0 = no house yet. */
  house: number;
  /** Market stall level: the harvest pop's price includes its bonus. */
  stall: number;
  /** What the sparkle chance needs from game_state (null before the sparkle migration). */
  sparkle: SparkleState | null;
};

/** The account-wide parts of the sparkle chance, plus the sparkle dex (crop → sparkles found). */
export type SparkleState = {
  streak: number;
  harvests: number;
  sincePity: number;
  dust: boolean;
  dex: Partial<Record<CropId, number>>;
};

/** What a harvest gave: the stored item, and whether it sparkled (and was a new kind). */
export type HarvestResult = { item: string; sparkle: boolean; firstKind: boolean };

/**
 * The farm (SPEC §8): plantings from `plots`, everything else computed by lib/game from the
 * logs. Planting and harvesting go through server RPCs (the server re-checks ripeness).
 */
const levelOf = (rows: unknown, track: string): number =>
  ((rows as { track: string; level: number }[] | null) ?? []).find((r) => r.track === track)?.level ?? 0;

function sparkleState(game: unknown, dex: unknown): SparkleState | null {
  const g = game as {
    streak?: number;
    harvests?: number;
    sparkle_since?: number;
    sparkle_dust?: boolean;
  } | null;
  if (!g || g.harvests === undefined || dex === null) return null;
  return {
    streak: g.streak ?? 0,
    harvests: g.harvests,
    sincePity: g.sparkle_since ?? 0,
    dust: g.sparkle_dust === true,
    dex: Object.fromEntries(
      ((dex ?? []) as { crop_id: string; count: number }[])
        .filter((d) => isCropId(d.crop_id))
        .map((d) => [d.crop_id, d.count]),
    ),
  };
}

/**
 * `delayMs`: a secondary reader waits this long so the page's own requests go first; `null` waits
 * until the caller says go (Today: once its own data is in, review fix C3).
 */
export function useFarm({ live = true, delayMs = 0 }: { live?: boolean; delayMs?: number | null } = {}) {
  const client = getSupabase();
  const [data, setData] = useState<FarmData | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [reload, setReload] = useState(0);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retried = false;
    const load = async () => {
      const { ctx, userId: uid } = await loadDayContext(client, -1, 1);
      const now = new Date();
      // The same wake-day as the server's `_wake_day`: an early "I'm up" or a frozen target counts
      // (seasonal planting and regrowth turn on the server's day; G7 SEAS-2).
      const d0 = localDate(now, ctx.timezone);
      const [pressedRow, frozenRow] = await Promise.all([
        client.from("wake_events").select("date").eq("date", d0).maybeSingle(),
        client.from("wake_snapshots").select("target_wake").eq("date", d0).maybeSingle(),
      ]);
      const today = currentDayDate(
        ctx,
        now,
        frozenRow.data?.target_wake ? { [d0]: frozenRow.data.target_wake as string } : undefined,
        pressedRow.data ? new Set([d0]) : undefined,
      );
      let plots = await client.from("plots").select("slot, crop_id, star, planted_on, harvested_on");
      // Before the M6 migration reaches prod there's no harvested_on: read without it (the farm
      // shows; planting answers "Couldn't do that" until the RPCs exist).
      if (plots.error?.code === "42703")
        plots = await client.from("plots").select("slot, crop_id, star, planted_on");
      if (plots.error) throw plots.error;
      const plantings: Planting[] = (plots.data as PlotRow[]).flatMap((p) =>
        (BLOCK_KEYS as readonly string[]).includes(p.slot) && isCropId(p.crop_id) && p.planted_on
          ? [
              {
                slot: p.slot as BlockKey,
                cropId: p.crop_id as CropId,
                star: p.star,
                plantedOn: p.planted_on,
                harvestedOn: p.harvested_on ?? null,
              },
            ]
          : [],
      );
      const oldest = plantings.reduce((m, p) => (p.plantedOn < m ? p.plantedOn : m), today);
      const from = [addDays(oldest, -1), addDays(today, -FARM_HISTORY_DAYS)].sort().at(-1)!;
      const [logs, plans, wakes, nights, ex, game, decorRows, houseRow, dexRows] = await Promise.all([
        client.from("block_logs").select("*").gte("date", from),
        client.from("day_plans").select("date, mode, late_night").gte("date", from),
        client.from("wake_events").select("date, in_window, backfilled").gte("date", from),
        client.from("ticket_grants").select("ref_date").eq("reason", "night").gte("ref_date", from),
        client
          .from("exercise_logs")
          .select("at")
          .gte("at", `${addDays(from, -1)}T00:00:00Z`),
        client
          .from("game_state")
          .select("coins, streak, harvests, sparkle_since, sparkle_dust")
          .maybeSingle()
          .then(async (r) =>
            // Before the sparkle migration there are no sparkle columns: coins only, no sparkle line.
            r.error?.code === "42703" ? await client.from("game_state").select("coins").maybeSingle() : r,
          ),
        client
          .from("decor")
          .select("id, item_id, spot")
          .order("created_at")
          .then(async (r) =>
            // Before the farm yard migration there's no spot column: the farm still loads (G7 G-S3-4).
            r.error?.code === "42703"
              ? await client.from("decor").select("id, item_id").order("created_at")
              : r,
          ),
        // Optional: before the economy migration there's no table; the farm shows without a house.
        client.from("upgrades").select("track, level"),
        // Optional too: no sparkle dex before the sparkle migration.
        client.from("sparkle_dex").select("crop_id, count"),
      ]);
      const err =
        logs.error ?? plans.error ?? wakes.error ?? nights.error ?? ex.error ?? game.error ?? decorRows.error;
      if (err) throw err;
      const days = buildDayFacts({
        from,
        today,
        timezone: ctx.timezone,
        logs: logs.data as LogRow[],
        lateNights: (plans.data as { date: string; late_night: unknown }[])
          .filter((p) => p.late_night)
          .map((p) => p.date),
        modes: Object.fromEntries(
          (plans.data as { date: string; mode: DayMode }[]).map((p) => [p.date, p.mode]),
        ),
        wakes: wakes.data as { date: string; in_window: boolean; backfilled: boolean }[],
        nights: (nights.data as { ref_date: string }[]).map((n) => n.ref_date),
        exercise: (ex.data as { at: string }[]).map((e) => e.at),
        blockSettings: ctx.blocks,
      });
      const block = currentBlock(timelineFor(ctx, today), now)?.key;
      const planted = new Set(plantings.map((p) => p.slot));
      return {
        uid,
        data: {
          farm: farmState(plantings, days, uid),
          empty: BLOCK_KEYS.filter((b) => !planted.has(b)),
          untracked: untrackedOn(ctx.blocks, today),
          sky: skyPhaseFor(block),
          coins: (game.data?.coins as number | undefined) ?? 0,
          decor: ((decorRows.data ?? []) as { item_id: string }[]).map((d) => d.item_id).filter(isDecorId),
          yard: ((decorRows.data ?? []) as { id: string; item_id: string; spot: number | null }[])
            .filter((d) => isDecorId(d.item_id))
            .map((d, i) => ({
              id: d.id,
              item: d.item_id as DecorId,
              spot: d.spot === undefined ? (i < 8 ? i + 1 : null) : d.spot,
            })),
          today,
          house: levelOf(houseRow.data, "house"),
          stall: levelOf(houseRow.data, "stall"),
          sparkle: sparkleState(game.data, dexRows.error ? null : dexRows.data),
        },
      };
    };
    const run = () =>
      load()
        .then((r) => {
          if (cancelled) return;
          setUserId(r.uid);
          setData(r.data);
          setStatus("ready");
        })
        .catch(() => {
          if (cancelled) return;
          // A failed refresh keeps the farm on screen; a failed first load retries once quietly.
          if (!retried) {
            retried = true;
            setTimeout(() => !cancelled && void run(), QUIET_RETRY_MS);
            return;
          }
          setStatus((s) => (s === "ready" ? s : "error"));
        });
    // A secondary reader (Today's warning line) waits a moment, so the page's own requests go first.
    if (delayMs === null) return;
    const start = delayMs > 0 ? setTimeout(() => void run(), delayMs) : null;
    if (!start) void run();
    return () => {
      cancelled = true;
      if (start) clearTimeout(start);
    };
  }, [client, reload, delayMs]);

  // Coins earned elsewhere on this page (a task ticked beside the farm) refresh the balance.
  useEffect(() => onWalletChange(() => setReload((r) => r + 1)), []);

  // Planting/harvest on another device shows here too.
  useEffect(() => {
    if (!userId || !live) return;
    const channel = client
      .channel(`farm-${userId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plots", filter: `user_id=eq.${userId}` },
        () => setReload((r) => r + 1),
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [client, userId, live]);

  const plant = useCallback(
    async (slot: BlockKey, crop: CropId, replace = false) => {
      const { error } = await client.rpc("plant_seed", { p_slot: slot, p_crop: crop, p_replace: replace });
      if (!error) setReload((r) => r + 1);
      // Out of its month on the server's day (e.g. the page stayed open over midnight): say why.
      if (error?.message === "out of season") return "season" as const;
      return !error;
    },
    [client],
  );

  const harvest = useCallback(
    /** What the server stored (quality, weather, sparkle), or null on failure. */
    async (slot: BlockKey): Promise<HarvestResult | null> => {
      const { data, error } = await client.rpc("harvest_plot", { p_slot: slot });
      if (error) return null;
      setReload((r) => r + 1);
      notifyWalletChange();
      const r = data as { item?: string; crop: string; sparkle?: boolean; first_kind?: boolean };
      return {
        item: r.item ?? `crop:${r.crop}`, // before the economy migration: no item in the reply
        sparkle: r.sparkle === true,
        firstKind: r.first_kind === true,
      };
    },
    [client],
  );

  const buyDecor = useCallback(
    async (item: DecorId) => {
      const { error } = await client.rpc("buy_decor", { p_item: item });
      if (!error) {
        setReload((r) => r + 1);
        notifyWalletChange();
      }
      return !error;
    },
    [client],
  );

  // Farm yard: move an item to a spot (swapping with what's there) or put it away (server-side).
  const placeDecor = useCallback(
    async (id: string, spot: number) => {
      const { error } = await client.rpc("place_decor", { p_id: id, p_spot: spot });
      if (!error) setReload((r) => r + 1);
      return !error;
    },
    [client],
  );
  const storeDecor = useCallback(
    async (id: string) => {
      const { error } = await client.rpc("store_decor", { p_id: id });
      if (!error) setReload((r) => r + 1);
      return !error;
    },
    [client],
  );

  return useMemo(
    () => ({
      data,
      status,
      userId,
      plant,
      harvest,
      buyDecor,
      placeDecor,
      storeDecor,
      reload: () => setReload((r) => r + 1),
    }),
    [data, status, userId, plant, harvest, buyDecor, placeDecor, storeDecor],
  );
}
