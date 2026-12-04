/**
 * M11 sender core (pure, no Deno/Node APIs; unit-tested in tests/unit/push-deliver.test.ts).
 * `push_claim` has already marked these reminders sent (one row per device), so this only sends:
 * in small parallel batches, each send bounded by the caller's timeout, so a slow or hanging
 * device never holds up anyone else (G7 R-M11-1). Devices the push service says are gone
 * (404/410) are dropped.
 */
export type DueRow = {
  user_id: string;
  ref: string;
  title: string;
  body: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};
export type Deps = {
  send: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>;
  dropEndpoint: (endpoint: string) => Promise<void>;
};

export const BATCH = 20;

/**
 * One notification slot per block (Block Clock): refs are `<kind>:<day>[:<block>]`, so a block's
 * start, "10 min left" and halfway share a tag and the newest replaces the older one where the
 * platform supports it (Android); "I'm up" and the Night ritual keep their own.
 */
export function tagFor(ref: string): string {
  const [, day, block] = ref.split(":");
  return day && block ? `block:${day}:${block}` : ref;
}

/** Where a tap opens: a time request opens the requests inbox; everything else opens Today. */
export function urlFor(ref: string): string {
  return ref.startsWith("booking:") ? "/more/sharing#requests" : "/today";
}

export async function deliver(rows: readonly DueRow[], deps: Deps) {
  let sent = 0;
  let gone = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const results = await Promise.allSettled(
      batch.map((r) =>
        deps.send(
          { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
          JSON.stringify({ title: r.title, body: r.body, tag: tagFor(r.ref), url: urlFor(r.ref) }),
        ),
      ),
    );
    for (let k = 0; k < results.length; k++) {
      const res = results[k]!;
      if (res.status === "fulfilled") {
        sent++;
        continue;
      }
      const status = (res.reason as { statusCode?: number } | undefined)?.statusCode;
      if (status === 404 || status === 410) {
        gone++;
        await deps.dropEndpoint(batch[k]!.endpoint);
      } else failed++;
    }
  }
  return { sent, gone, failed };
}
