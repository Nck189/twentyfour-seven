/** Every user table included in "Export all data" (SPEC §10 v1). */
export const EXPORT_TABLES = [
  "profiles",
  "settings",
  "templates",
  "day_plans",
  "block_logs",
  "backlog_items",
  "exercise_logs",
  "wake_events",
  "game_state",
  "plots",
  "inventory",
  "seed_dex",
  "animals",
  "decor",
  "gacha_pulls",
  "events",
  "ticket_grants",
  "coin_grants",
  "unlock_grants",
  "wake_snapshots",
  "day_results",
  "weekly_reviews",
  "upgrades",
  "order_deliveries",
  "ticket_exchanges",
  "rewards",
  "reward_redemptions",
  "story_seen",
  "season_clock",
  "seasonal_orders",
  "sparkle_dex",
  "sparkle_orders",
  "sparkle_test_rolls",
  "wishes",
  "cafe_orders",
  "coffee_answers",
  "push_subscriptions",
  "push_schedule",
  "share_links",
  "booking_requests",
  "machines",
  "production_jobs",
  "invite_links",
  "invites",
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export type ExportBundle = {
  app: "24/7";
  version: 1;
  exported_at: string;
  tables: Record<ExportTable, Record<string, unknown>[]>;
};

/** Unique ordering per table so paged export reads are stable. */
export const EXPORT_ORDER: Record<ExportTable, string[]> = {
  profiles: ["user_id"],
  settings: ["user_id"],
  templates: ["id"],
  day_plans: ["id"],
  block_logs: ["id"],
  backlog_items: ["id"],
  exercise_logs: ["id"],
  wake_events: ["id"],
  game_state: ["user_id"],
  plots: ["id"],
  inventory: ["item_id"],
  seed_dex: ["crop_id"],
  animals: ["id"],
  decor: ["id"],
  gacha_pulls: ["id"],
  events: ["id"],
  ticket_grants: ["reason", "ref_date"],
  coin_grants: ["reason", "ref"],
  unlock_grants: ["unlock_id"],
  wake_snapshots: ["date"],
  day_results: ["date"],
  weekly_reviews: ["week_start"],
  upgrades: ["track"],
  order_deliveries: ["date", "slot"],
  ticket_exchanges: ["id"],
  rewards: ["id"],
  reward_redemptions: ["id"],
  story_seen: ["beat"],
  season_clock: ["user_id"],
  seasonal_orders: ["crop_id", "year"],
  sparkle_dex: ["crop_id"],
  sparkle_orders: ["date"],
  sparkle_test_rolls: ["user_id"],
  wishes: ["year"],
  cafe_orders: ["id"],
  coffee_answers: ["day"],
  push_subscriptions: ["id"],
  push_schedule: ["ref"],
  share_links: ["user_id"],
  booking_requests: ["id"],
  machines: ["machine_id"],
  production_jobs: ["id"],
  invite_links: ["user_id"],
  invites: ["user_id"],
};

/**
 * Global tables (one row for the whole app, never a person's data): not exported, and no user can
 * read or write them. `app_config` holds the invite-only switch (docs/FRIENDS-DESIGN.md).
 */
export const GLOBAL_TABLES = ["app_config"] as const;
