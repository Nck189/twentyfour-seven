"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BlockKey } from "@/content/blocks";
import { logEvent } from "@/lib/db/events";
import { saveDirty } from "@/lib/plan/patch";
import type { BlockSetting, ChecklistItem } from "@/content/blocks";
import { getSupabase } from "@/lib/supabase/client";
import { addDays, DEFAULT_TZ, zonedInstant } from "@/lib/time";
import { hostFor, parseHHMM } from "@/lib/engine";
import type { FixedEvent } from "@/content/defaults";

import {
  currentDayDate,
  emptyBlocks,
  isPastBlock,
  pickWakeCard,
  planFor,
  timelineFor,
  type DayContext,
  type DayPlanRow,
  type TimelineBlock,
} from "./day";
import { inFirstDays, isFirstDay, missedFirstWake } from "./firstDay";
import { sameDayContext, shouldRefreshOnForeground } from "./foreground";
import { loadDayContext } from "./loadContext";
import { QUIET_RETRY_MS } from "@/lib/supabase/fetchWithTimeout";
import {
  execReq,
  readPending,
  replayDecision,
  writePending,
  type PendingOp,
  type SaveReq,
} from "./pendingSaves";

const pendingStore = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export type BlockLog = {
  id?: string;
  date: string;
  block: BlockKey;
  planned_start: string | null;
  started_at: string | null;
  first10_at: string | null;
  closed_at: string | null;
  items_done: string[];
  items_planned: number;
  mood: number | null;
  energy: number | null;
  location: "home" | "out" | null;
  backfilled: boolean;
  miss_reason: string | null;
  /** Set aside for the day (no time for it, or planned): never judged as missed. */
  planned_deviation?: boolean;
  updated_at?: string;
};

export type WakeEvent = {
  date: string;
  target_wake: string;
  pressed_at: string;
  in_window: boolean;
  backfilled: boolean;
};

type Loaded = { ctx: DayContext; userId: string; createdAt: Date | null };

const emptyLog = (date: string, block: BlockKey): BlockLog => ({
  date,
  block,
  planned_start: null,
  started_at: null,
  first10_at: null,
  closed_at: null,
  items_done: [],
  items_planned: 0,
  mood: null,
  energy: null,
  location: null,
  backfilled: false,
  miss_reason: null,
});

/**
 * Loads everything the Today screen needs and exposes check-in actions.
 * Writes are optimistic: the UI updates at once and rolls back with an error if the save fails.
 */
export function useToday(now: Date) {
  const client = getSupabase();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [logs, setLogs] = useState<Record<string, BlockLog>>({});
  const [wakes, setWakes] = useState<Record<string, WakeEvent>>({});
  const [frozen, setFrozen] = useState<Record<string, string>>({});
  const [nightDone, setNightDone] = useState<string[]>([]);
  const [nightDoneAtLoad, setNightDoneAtLoad] = useState<string[]>([]);
  // Night tickets held (the ritual done in time): what the farm reads, unlike `nightDone` (G7 A S3-1).
  const [nightTickets, setNightTickets] = useState<string[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [saveError, setSaveError] = useState(0);
  const [reload, setReload] = useState(0);
  const autoRetried = useRef(false);
  const loadedOnce = useRef(false);

  const logsRef = useRef<Record<string, BlockLog>>({});
  const serverRef = useRef<Record<string, BlockLog>>({});
  const seqRef = useRef<Record<string, number>>({});
  /** A save as plain data, so a failed one can be kept on the device (M14 offline queue). */
  type Op = PendingOp<BlockLog>;
  const queueRef = useRef<Op[]>([]);
  const userIdRef = useRef<string | null>(null);
  const restoredRef = useRef(false);
  /** A replay is running: new taps wait behind it (R-M14-11), and these are its unsent saves. */
  const replayingRef = useRef(false);
  const replayRestRef = useRef<Op[]>([]);
  const [replay, setReplay] = useState(0);
  /** Keep the failed saves on the device until they're sent (survives closing the app). */
  const persist = useCallback(() => {
    if (userIdRef.current)
      writePending(pendingStore(), userIdRef.current, [...replayRestRef.current, ...queueRef.current]);
  }, []);
  /** Saves currently in flight per block: a refetch must not overwrite those blocks. */
  const inflightRef = useRef<Record<string, number>>({});

  // --- Load -----------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { ctx, userId, today, createdAt } = await loadDayContext(client);
        const [blockLogs, wakeRows, nightRows, snapRows] = await Promise.all([
          client.from("block_logs").select("*").gte("date", addDays(today, -1)).lte("date", today),
          client
            .from("wake_events")
            .select("date, target_wake, pressed_at, in_window, backfilled")
            .gte("date", addDays(today, -1)),
          client
            .from("ticket_grants")
            .select("ref_date")
            .eq("reason", "night")
            .gte("ref_date", addDays(today, -1)),
          // A target the server froze after a late edit is the one "I'm up" is judged by (R2-4).
          client.from("wake_snapshots").select("date, target_wake").gte("date", addDays(today, -1)),
        ]);
        if (cancelled) return;
        // Keep the same object when nothing changed, so actions and the timeline aren't rebuilt.
        setLoaded((prev) =>
          prev &&
          prev.userId === userId &&
          sameDayContext(prev.ctx, ctx) &&
          prev.createdAt?.getTime() === createdAt?.getTime()
            ? prev
            : { ctx, userId, createdAt },
        );
        userIdRef.current = userId;
        // First load: saves that failed before the app was closed come back on screen and are sent.
        if (!restoredRef.current) {
          restoredRef.current = true;
          const pending = readPending(pendingStore(), userId, new Date()) as Op[];
          if (pending.length) {
            queueRef.current = [...pending, ...queueRef.current];
            for (const o of pending) logsRef.current = { ...logsRef.current, [o.key]: o.next };
            setSaveError(queueRef.current.length);
            setReplay((n) => n + 1);
          }
        }
        const loadedLogs = Object.fromEntries(
          ((blockLogs.data ?? []) as BlockLog[]).map((l) => [`${l.date}:${l.block}`, l]),
        );
        // A refetch (e.g. app back in the foreground) keeps blocks with pending local changes.
        const busy = (k: string) =>
          (inflightRef.current[k] ?? 0) > 0 || queueRef.current.some((o) => o.key === k);
        const merged: Record<string, BlockLog> = { ...loadedLogs };
        for (const [k, v] of Object.entries(logsRef.current)) if (busy(k)) merged[k] = v;
        // A block with restored saves still gets the server's copy as the baseline a failed replay
        // rolls back to; otherwise it would be blanked and a new Start would overwrite the real
        // start (G7 R-M14-2).
        for (const [k, v] of Object.entries(loadedLogs))
          if (!busy(k) || !(k in serverRef.current)) serverRef.current[k] = v;
        logsRef.current = merged;
        setLogs(merged);
        setWakes(Object.fromEntries(((wakeRows.data ?? []) as WakeEvent[]).map((w) => [w.date, w])));
        setFrozen(
          Object.fromEntries(
            ((snapRows.data ?? []) as { date: string; target_wake: string }[]).map((r) => [
              r.date,
              r.target_wake,
            ]),
          ),
        );
        const doneDates = ((nightRows.data ?? []) as { ref_date: string }[]).map((r) => r.ref_date);
        setNightDone(doneDates);
        setNightDoneAtLoad(doneDates);
        setNightTickets(doneDates);
        loadedOnce.current = true;
        setStatus("ready");
      } catch {
        // A failed refetch (e.g. after a day-plan change elsewhere) keeps what's on screen; only a
        // failed first load shows the error card (an open Night ritual stays open).
        // A failed first load retries once quietly (like Plan and the backlog) before the card.
        if (cancelled) return;
        if (!loadedOnce.current && !autoRetried.current) {
          autoRetried.current = true;
          setTimeout(() => setReload((r) => r + 1), QUIET_RETRY_MS);
          return;
        }
        setStatus((st) => (st === "ready" ? st : "error"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, reload]);

  // Coming back to the app (iOS home-screen apps stay open for days): refresh silently,
  // but only after a real absence; a quick app switch must not re-render mid-tap (CJ-15).
  useEffect(() => {
    let hiddenAt: number | null = null;
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (shouldRefreshOnForeground(hiddenAt, Date.now())) setReload((r) => r + 1);
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // --- Live sync between devices (CJ-15) -------------------------------------------------
  const userId = loaded?.userId;
  useEffect(() => {
    if (!userId) return;
    const channel = client
      .channel(`today-${userId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "block_logs", filter: `user_id=eq.${userId}` },
        (p) => {
          const row = p.new as BlockLog;
          if (!row?.block) return;
          const key = `${row.date}:${row.block}`;
          // Realtime events can arrive late: never let an older row replace a newer one.
          const known = serverRef.current[key]?.updated_at;
          if (known && row.updated_at && row.updated_at < known) return;
          serverRef.current[key] = row;
          // Don't overwrite a local change that's in flight or waiting to be retried.
          if (!queueRef.current.some((o) => o.key === key) && !(inflightRef.current[key] > 0)) {
            logsRef.current = { ...logsRef.current, [key]: row };
            setLogs(logsRef.current);
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "day_plans", filter: `user_id=eq.${userId}` },
        // A day plan changed elsewhere (Plan, another device): refetch; unchanged data keeps the
        // same objects, and blocks with saves in flight keep their local state.
        () => setReload((r) => r + 1),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "wake_events", filter: `user_id=eq.${userId}` },
        (p) => {
          const row = p.new as WakeEvent;
          if (row?.date) setWakes((prev) => ({ ...prev, [row.date]: row }));
        },
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [client, userId]);

  // --- Derived ----------------------------------------------------------------------------
  // The pressed wake target first, then the server's frozen one (same order as `_wake_day`).
  const pinned = useMemo(
    () => ({ ...frozen, ...Object.fromEntries(Object.values(wakes).map((w) => [w.date, w.target_wake])) }),
    [wakes, frozen],
  );
  const pressed = useMemo(() => new Set(Object.values(wakes).map((w) => w.date)), [wakes]);
  const dayDate = useMemo(
    () => (loaded ? currentDayDate(loaded.ctx, now, pinned, pressed) : null),
    [loaded, now, pinned, pressed],
  );
  const timeline = useMemo(
    () => (loaded && dayDate ? timelineFor(loaded.ctx, dayDate) : null),
    [loaded, dayDate],
  );
  /** Tomorrow as planned now (its notifications are re-planned when tonight's plan changes). */
  const tomorrow = useMemo(
    () => (loaded && dayDate ? timelineFor(loaded.ctx, addDays(dayDate, 1)) : null),
    [loaded, dayDate],
  );
  /**
   * Which "I'm up" to show. Same rule as the server: the press belongs to the calendar date.
   * From 3 h before today's target the card is today's (button or result); before that it
   * shows the last result (e.g. yesterday's) and no button.
   */
  const wakeCard = useMemo(
    () => (loaded && dayDate ? pickWakeCard(loaded.ctx, now, dayDate, wakes, frozen) : null),
    [loaded, dayDate, now, wakes, frozen],
  );

  const logFor = useCallback(
    (b: TimelineBlock) => logs[`${b.logDate}:${b.key}`] ?? emptyLog(b.logDate, b.key),
    [logs],
  );

  // --- Optimistic writes with a retry queue ----------------------------------------------
  // logsRef: what the UI shows (updated immediately so quick taps build on each other).
  // serverRef: the last state the server confirmed (what a failed write rolls back to).
  // queueRef: every failed write, replayed in order by "Try again" (nothing is silently lost).
  const show = useCallback((key: string, row: BlockLog | undefined) => {
    const copy = { ...logsRef.current };
    if (row) copy[key] = row;
    else delete copy[key];
    logsRef.current = copy;
    setLogs(copy);
  }, []);

  const runOp = useCallback(
    async (op: Op) => {
      const seq = (seqRef.current[op.key] ?? 0) + 1;
      seqRef.current[op.key] = seq;
      inflightRef.current[op.key] = (inflightRef.current[op.key] ?? 0) + 1;
      let res: { data: unknown; error: unknown };
      try {
        res = await execReq(client, op.req);
      } finally {
        inflightRef.current[op.key] -= 1;
      }
      const { data, error } = res;
      if (error) throw error;
      if (data && typeof data === "object" && "block" in (data as object)) {
        const saved = data as BlockLog;
        serverRef.current[op.key] = saved;
        // Only the newest request may overwrite what's on screen (responses can arrive out of order).
        if (seqRef.current[op.key] === seq) {
          logsRef.current = { ...logsRef.current, [op.key]: saved };
          setLogs(logsRef.current);
        }
      }
      void logEvent(op.event[0], op.event[1]);
    },
    [client],
  );

  const failQueue = useCallback(
    (ops: Op[]) => {
      queueRef.current = [...queueRef.current, ...ops];
      persist();
      // Roll every affected block back to what the server last confirmed.
      for (const key of new Set(queueRef.current.map((o) => o.key))) show(key, serverRef.current[key]);
      setSaveError(queueRef.current.length);
    },
    [persist, show],
  );

  const mutate = useCallback(
    async (key: string, next: BlockLog, req: SaveReq, event: Op["event"]) => {
      const op: Op = { key, next, req, event, at: new Date().toISOString() };
      show(key, next);
      if (replayingRef.current) {
        // Older saves are being sent: this one goes out after them, in order (R-M14-11).
        queueRef.current = [...queueRef.current, op];
        persist();
        return;
      }
      if (queueRef.current.length) {
        // Earlier writes are still pending: keep order, wait for "Try again".
        failQueue([op]);
        return;
      }
      try {
        await runOp(op);
      } catch {
        failQueue([op]);
      }
    },
    [failQueue, persist, runOp, show],
  );

  const retrySave = useCallback(async () => {
    if (replayingRef.current) return;
    replayingRef.current = true;
    setSaveError(0);
    // Saves the server refused for now: kept for the next try, with the same block's later saves
    // held behind them (order per block), while other blocks carry on (G7 R-M14-1).
    const kept: Op[] = [];
    const held = new Set<string>();
    let rest = queueRef.current;
    queueRef.current = [];
    // The device copy always has what's still unsent, so a kill mid-replay doesn't resend (R-M14-11).
    const sync = () => {
      replayRestRef.current = [...kept, ...rest];
      persist();
    };
    sync();
    try {
      for (;;) {
        // Taps made during the replay go out after the older saves.
        if (!rest.length && queueRef.current.length) {
          rest = queueRef.current;
          queueRef.current = [];
        }
        if (!rest.length) break;
        const [op, ...after] = rest;
        if (held.has(op.key)) {
          kept.push(op);
          rest = after;
          continue;
        }
        show(op.key, op.next);
        try {
          await runOp(op);
        } catch (e) {
          const d = replayDecision(e, op.tries ?? 0);
          // No answer (offline): stop here; everything left waits for the next try.
          if (d === "stop") break;
          if (d === "keep") {
            kept.push({ ...op, tries: (op.tries ?? 0) + 1 });
            held.add(op.key);
          } else {
            // Final (or refused too often): let it go and show what the server has.
            show(op.key, serverRef.current[op.key]);
          }
        }
        rest = after;
        sync();
      }
    } finally {
      replayingRef.current = false;
      replayRestRef.current = [];
    }
    queueRef.current = [...kept, ...rest, ...queueRef.current];
    persist();
    if (queueRef.current.length) {
      for (const key of new Set(queueRef.current.map((o) => o.key))) show(key, serverRef.current[key]);
      setSaveError(queueRef.current.length);
    }
  }, [persist, runOp, show]);

  // Saves restored from the device are sent as soon as there's a connection.
  useEffect(() => {
    if (replay && queueRef.current.length && (typeof navigator === "undefined" || navigator.onLine))
      void retrySave();
  }, [replay, retrySave]);

  // Back online: replay failed saves by itself (the "Try again" button stays as a fallback).
  useEffect(() => {
    const onOnline = () => {
      if (queueRef.current.length) void retrySave();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [retrySave]);

  const upsertLog = useCallback(
    (b: TimelineBlock, patch: Partial<BlockLog>, event: string, nowAt: Date) => {
      if (!loaded) return Promise.resolve();
      const key = `${b.logDate}:${b.key}`;
      const current = logsRef.current[key] ?? emptyLog(b.logDate, b.key);
      const past = isPastBlock(b, nowAt);
      // Starting implicitly: live = now; a past block is backfilled at its planned start.
      const startedAt = current.started_at ?? (past ? b.start.toISOString() : nowAt.toISOString());
      const next: BlockLog = {
        ...current,
        planned_start: current.planned_start ?? b.start.toISOString(),
        items_planned: Math.max(current.items_planned, b.checklist.length),
        started_at: startedAt,
        ...patch,
        // "Backfilled" is about the start: closing or rating a live-started block late keeps it
        // live (G7 R1-fixes F1). Only a block first started now, after it ended, is a backfill.
        backfilled: current.backfilled || (past && !current.started_at),
      };
      // Field-level: send only identity + what this action changes, so another device's edits survive.
      const row: Record<string, unknown> = {
        user_id: loaded.userId,
        date: next.date,
        block: next.block,
        planned_start: next.planned_start,
        items_planned: next.items_planned,
        ...patch,
      };
      if (!current.started_at) row.started_at = startedAt;
      if (past && !current.started_at) row.backfilled = true;
      // Doing a block set aside for today after all ("Not today", rule C): it counts again.
      if (!current.started_at && !past && current.planned_deviation) {
        next.planned_deviation = false;
        row.planned_deviation = false;
      }
      return mutate(key, next, { t: "upsert", row }, [
        event,
        { date: next.date, block: next.block, backfilled: next.backfilled },
      ]);
    },
    [loaded, mutate],
  );

  // --- Actions ----------------------------------------------------------------------------
  const actions = useMemo(
    () => ({
      start: (b: TimelineBlock, at: Date) => upsertLog(b, {}, "block_started", at),
      toggleFirst10: (b: TimelineBlock, at: Date) => {
        const cur = logFor(b);
        const past = isPastBlock(b, at);
        return upsertLog(
          b,
          { first10_at: cur.first10_at ? null : past ? b.start.toISOString() : at.toISOString() },
          cur.first10_at ? "first10_undone" : "first10_done",
          at,
        );
      },
      toggleItem: (b: TimelineBlock, itemId: string, at: Date) => {
        if (!loaded) return Promise.resolve();
        const key = `${b.logDate}:${b.key}`;
        const cur = logFor(b);
        const done = !cur.items_done.includes(itemId);
        const past = isPastBlock(b, at);
        const next: BlockLog = {
          ...cur,
          planned_start: cur.planned_start ?? b.start.toISOString(),
          started_at: cur.started_at ?? (past ? b.start.toISOString() : at.toISOString()),
          items_planned: Math.max(cur.items_planned, b.checklist.length),
          items_done: done ? [...cur.items_done, itemId] : cur.items_done.filter((x) => x !== itemId),
          backfilled: cur.backfilled || (past && !cur.started_at),
        };
        // Create the backfilled log first (planned start), then toggle atomically.
        const req: SaveReq = {
          t: "item",
          pre:
            past && !cur.started_at
              ? {
                  user_id: loaded.userId,
                  date: b.logDate,
                  block: b.key,
                  planned_start: next.planned_start,
                  started_at: next.started_at,
                  items_planned: next.items_planned,
                  backfilled: true,
                }
              : null,
          args: {
            p_date: b.logDate,
            p_block: b.key,
            p_item: itemId,
            p_done: done,
            p_planned_start: next.planned_start,
            p_items_planned: next.items_planned,
          },
        };
        return mutate(key, next, req, [
          done ? "item_done" : "item_undone",
          { date: b.logDate, block: b.key, item: itemId },
        ]);
      },
      close: (b: TimelineBlock, at: Date) =>
        upsertLog(
          b,
          { closed_at: isPastBlock(b, at) ? b.end.toISOString() : at.toISOString() },
          "block_closed",
          at,
        ),
      rate: (b: TimelineBlock, at: Date, mood: number | null, energy: number | null) =>
        upsertLog(b, { mood, energy }, "block_rated", at),
      reopen: (b: TimelineBlock, at: Date) => upsertLog(b, { closed_at: null }, "block_reopened", at),
      /** Night ritual "close today": a block that didn't happen gets a reason (never marked started). */
      markMissed: (b: TimelineBlock, reason: string) => {
        if (!loaded) return Promise.resolve();
        const key = `${b.logDate}:${b.key}`;
        const cur = logsRef.current[key] ?? emptyLog(b.logDate, b.key);
        const next: BlockLog = {
          ...cur,
          planned_start: cur.planned_start ?? b.start.toISOString(),
          items_planned: Math.max(cur.items_planned, b.checklist.length),
          miss_reason: reason,
          closed_at: cur.closed_at ?? b.end.toISOString(),
          backfilled: true,
        };
        return mutate(
          key,
          next,
          {
            t: "upsert",
            row: {
              user_id: loaded.userId,
              date: b.logDate,
              block: b.key,
              planned_start: next.planned_start,
              items_planned: next.items_planned,
              miss_reason: reason,
              closed_at: next.closed_at,
              backfilled: true,
            },
          },
          ["block_missed", { date: b.logDate, block: b.key, reason }],
        );
      },
      completeNightRitual: async () => {
        if (!dayDate) return { ticket_granted: false };
        const { data, error } = await client.rpc("complete_night_ritual", { p_date: dayDate });
        if (error) throw error;
        setNightDone((prev) => [...prev, dayDate]);
        const r = data as { ticket_granted: boolean; in_time?: boolean };
        if (r.ticket_granted) setNightTickets((prev) => [...prev, dayDate]);
        return r;
      },
      /**
       * Goodnight = going to bed (lib/today/bedtime goodnightSleep decides whether, G7 R-M10-R3-1):
       * starts Sleep now if it isn't, and ticks its first-10 when asked.
       */
      goToBed: (b: TimelineBlock, at: Date, first10: boolean) => {
        const cur = logFor(b);
        const patch = first10 && !cur.first10_at ? { first10_at: at.toISOString() } : {};
        return upsertLog(b, patch, cur.started_at ? "first10_done" : "block_started", at);
      },
      /**
       * A block set aside as planned, not missed: one with no time today (playtest R1 P1), or
       * "Not today" before it starts (rule C).
       */
      setAside: (b: TimelineBlock, reason: "no_time" | "skipped" = "no_time") => {
        if (!loaded) return Promise.resolve();
        const key = `${b.logDate}:${b.key}`;
        const cur = logsRef.current[key] ?? emptyLog(b.logDate, b.key);
        const next: BlockLog = {
          ...cur,
          planned_start: cur.planned_start ?? b.start.toISOString(),
          planned_deviation: true,
        };
        return mutate(
          key,
          next,
          {
            t: "upsert",
            row: {
              user_id: loaded.userId,
              date: b.logDate,
              block: b.key,
              planned_start: next.planned_start,
              planned_deviation: true,
            },
          },
          ["block_set_aside", { date: b.logDate, block: b.key, reason }],
        );
      },
      /**
       * G4 (Minnie OK 2026-11-27): an appointment added from Today's morning check, saved like
       * Plan's (one event at a time, merged on the server), in the block its start falls in.
       */
      addAppointment: async (date: string, title: string, start: string, end: string) => {
        // Never say "Added" for nothing (G7 G S3).
        if (!loaded) throw new Error("not loaded");
        let host: BlockKey = "work";
        try {
          host = hostFor(
            planFor(loaded.ctx, date),
            zonedInstant(date, parseHHMM(start), loaded.ctx.timezone),
          );
        } catch {
          // No kind of day: keep Work.
        }
        const ev: FixedEvent = { id: crypto.randomUUID(), key: "appointment", title, start, end, host };
        const row = loaded.ctx.dayPlans[date];
        const ok = await saveDirty(
          client,
          loaded.userId,
          date,
          { set: {}, addEvents: [ev] },
          row && {
            ...row,
            overrides: { ...row.overrides, fixed_events: [...(row.overrides.fixed_events ?? []), ev] },
          },
        );
        if (!ok) throw new Error("appointment not saved");
        void logEvent("appointment_added", { date, host, from: "today" });
        setReload((r) => r + 1);
      },
      /** Undo "Not today" (rule C): the block counts again. */
      unsetAside: (b: TimelineBlock) => {
        if (!loaded) return Promise.resolve();
        const key = `${b.logDate}:${b.key}`;
        const cur = logsRef.current[key] ?? emptyLog(b.logDate, b.key);
        const next: BlockLog = { ...cur, planned_deviation: false };
        return mutate(
          key,
          next,
          {
            t: "upsert",
            row: {
              user_id: loaded.userId,
              date: b.logDate,
              block: b.key,
              planned_start: next.planned_start,
              planned_deviation: false,
            },
          },
          ["block_set_aside_undone", { date: b.logDate, block: b.key }],
        );
      },
      setLocation: (b: TimelineBlock, location: "home" | "out", at: Date) =>
        upsertLog(b, { location }, "location_set", at),
      pressWake: async () => {
        const { data, error } = await client.rpc("press_wake");
        if (error) throw error;
        const w = data as WakeEvent;
        setWakes((prev) => ({ ...prev, [w.date]: w }));
        return data as WakeEvent;
      },
      /**
       * Stretches a block today by `minutes` (rule C): a per-day duration override, like Plan's.
       * The engine shortens what comes after (Free first, SPEC §3), so the day still ends at the
       * next wake.
       */
      extendBlock: async (b: TimelineBlock, minutes: number) => {
        if (!loaded) return;
        const row = loaded.ctx.dayPlans[b.logDate];
        const blocks = row?.overrides.blocks ?? {};
        const block = { ...blocks[b.key], duration_min: b.desiredMin + minutes };
        // Preview first: Free absorbs the day's slack, and a fixed event can pin a block, so a
        // stretch may change nothing (G7 C S2-2). Say so instead of a silent "saved".
        const nextRow = {
          ...(row ?? {
            date: b.logDate,
            template_id: null,
            attending: null,
            bedtime_override: null,
            late_night: null,
            mode: "normal" as const,
          }),
          overrides: { ...row?.overrides, blocks: { ...blocks, [b.key]: block } },
        };
        const day = dayDate ?? b.logDate;
        const after = timelineFor(
          { ...loaded.ctx, dayPlans: { ...loaded.ctx.dayPlans, [b.logDate]: nextRow } },
          day,
        ).blocks.find((x) => x.key === b.key && x.logDate === b.logDate);
        if (!after || after.end.getTime() <= b.end.getTime()) throw new Error("no_room");
        const ok = await saveDirty(
          client,
          loaded.userId,
          b.logDate,
          { set: {}, blocks: { [b.key]: block } },
          row && { ...row, overrides: { ...row.overrides, blocks: { ...blocks, [b.key]: block } } },
        );
        if (!ok) throw new Error("block not extended");
        void logEvent("block_extended", { date: b.logDate, block: b.key, minutes });
        setReload((r) => r + 1);
      },
      /** Picks today's first-10 for a block (a per-day override; the default stays as set). */
      setFirst10: async (b: TimelineBlock, value: string | null) => {
        if (!loaded) return;
        const row = loaded.ctx.dayPlans[b.logDate];
        const blocks = row?.overrides.blocks ?? {};
        const block = { ...blocks[b.key], first10: value };
        // Only this block's override: other blocks, the mode, the bedtime stay as saved (R-M3-4).
        const ok = await saveDirty(
          client,
          loaded.userId,
          b.logDate,
          { set: {}, blocks: { [b.key]: block } },
          row && { ...row, overrides: { ...row.overrides, blocks: { ...blocks, [b.key]: block } } },
        );
        if (!ok) throw new Error("first-10 not saved");
        void logEvent("first10_changed", { date: b.logDate, block: b.key });
        setReload((r) => r + 1);
      },
      /**
       * A block's first step or checklist set from Today when it has none (review fix C2): saved
       * as the block's default, like Plan's "save as my default", so every day has it and the
       * setup reward is paid (claim_setup_rewards checks settings).
       */
      setBlockDefault: async (b: TimelineBlock, patch: { first10?: string; addItem?: ChecklistItem }) => {
        if (!loaded) return;
        // The latest saved blocks, not this screen's copy: a Plan edit since then isn't undone (R-C-5).
        const fresh = await client.from("settings").select("blocks").eq("user_id", loaded.userId).single();
        if (fresh.error) throw fresh.error;
        const current = (fresh.data.blocks as BlockSetting[] | null) ?? loaded.ctx.blocks;
        // A new checklist item goes after the saved ones (G7 N-4), never in place of them.
        const blocks = current.map((s) =>
          s.key !== b.key
            ? s
            : {
                ...s,
                ...(patch.first10 !== undefined ? { first10: patch.first10 } : {}),
                ...(patch.addItem ? { checklist: [...(s.checklist ?? []), patch.addItem] } : {}),
              },
        );
        const { error } = await client.from("settings").update({ blocks }).eq("user_id", loaded.userId);
        if (error) throw error;
        void logEvent("block_default_saved", { block: b.key, from: "today" });
        setReload((r) => r + 1);
      },
      setMode: async (mode: DayPlanRow["mode"]) => {
        if (!loaded || !dayDate) return;
        const { error } = await client
          .from("day_plans")
          .upsert({ user_id: loaded.userId, date: dayDate, mode }, { onConflict: "user_id,date" });
        if (error) throw error;
        void logEvent("mode_set", { date: dayDate, mode });
        setReload((r) => r + 1);
      },
    }),
    [client, dayDate, loaded, logFor, mutate, upsertLog],
  );

  // Blocks squeezed to 0 min today are set aside once (they can't be done, so they aren't missed).
  const setAsideSent = useRef(new Set<string>());
  useEffect(() => {
    if (!timeline) return;
    for (const b of emptyBlocks(timeline)) {
      const key = `${b.logDate}:${b.key}`;
      if (logsRef.current[key] || setAsideSent.current.has(key)) continue;
      setAsideSent.current.add(key);
      void actions.setAside(b);
    }
  }, [timeline, actions]);

  return {
    status,
    userId: loaded?.userId ?? null,
    /** The user's block settings (own first-10 choices live here). */
    blockSettings: loaded?.ctx.blocks ?? [],
    timeline,
    tomorrow,
    dayDate,
    timezone: loaded?.ctx.timezone ?? DEFAULT_TZ,
    logFor,
    wakeCard,
    /** The account's first wake-day: Today keeps to one thing to do (review fix C1). */
    firstDay: !!(loaded?.createdAt && dayDate && isFirstDay(loaded.ctx, loaded.createdAt, dayDate)),
    /** The account's first three days: blocks say what they are (review fix C5). */
    earlyDays: !!(loaded?.createdAt && dayDate && inFirstDays(loaded.ctx, loaded.createdAt, dayDate)),
    /** Today's "I'm up" closed before the account existed: offer tomorrow's (C1). */
    wakeMissed: !!(
      loaded?.createdAt &&
      wakeCard?.canPress &&
      !wakeCard.event &&
      missedFirstWake(loaded.createdAt, wakeCard.target)
    ),
    /** Tomorrow's wake target, for the "tap 'I'm up' tomorrow" line. */
    tomorrowWake: loaded && wakeCard ? planFor(loaded.ctx, addDays(wakeCard.date, 1)).wake : null,
    nightDone: dayDate ? nightDone.includes(dayDate) : false,
    /** As loaded (not flipped by finishing the ritual), so an open ritual sheet stays open. */
    nightDoneAtLoad: dayDate ? nightDoneAtLoad.includes(dayDate) : false,
    /** Today's Night ticket is held (the ritual counted for the farm and the streak). */
    nightTicket: dayDate ? nightTickets.includes(dayDate) : false,
    /** Last night's ritual counted (G4: no morning check needed when tomorrow was planned). */
    nightTicketYesterday: dayDate ? nightTickets.includes(addDays(dayDate, -1)) : false,
    actions,
    saveError,
    retrySave,
    reload: () => setReload((r) => r + 1),
  };
}
