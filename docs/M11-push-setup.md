# M11 push notifications — one-time setup (Minnie, on the Mac)

The code ships with notifications **off** ("coming soon" in More) until these steps are done.
Nothing here goes into git: the keys live in Supabase function secrets and Vercel env.

1. **Make the VAPID keys** (once):
   ```bash
   npx web-push generate-vapid-keys
   ```
2. **Supabase function secrets** (replace the placeholders with your two keys and your email):
   ```bash
   npx supabase secrets set VAPID_PUBLIC_KEY=<public key> VAPID_PRIVATE_KEY=<private key> VAPID_SUBJECT=mailto:<your email>
   ```
3. **Deploy the sender:**
   ```bash
   npx supabase functions deploy push-send
   ```
4. **Vercel env** (Production + Preview): `NEXT_PUBLIC_VAPID_PUBLIC_KEY` = the **public** key, then redeploy.
5. **Every-minute schedule** (Supabase dashboard → SQL editor, once). It stores the project URL and the
   service-role key in Vault and calls the sender each minute:
   ```sql
   create extension if not exists pg_net;
   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
   select vault.create_secret('<service_role key>', 'service_role_key');
   select cron.schedule('push-send', '* * * * *', $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/push-send',
       headers := jsonb_build_object(
         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'),
         'Content-Type', 'application/json'),
       body := '{}'::jsonb)
   $$);
   ```
6. **Try it:** on the iPhone, open 24/7 **from the Home Screen** (iOS 16.4+), More → Preferences → Notifications →
   Turn on, then open Today once (it uploads the day's reminders).

How it works: Today plans the day's reminders in your language and uploads them; every minute the
sender sends what's due and skips what no longer applies (block already started, "I'm up" already
pressed, Night ritual done, a switch turned off, quiet hours). Every push shows a notification.

## Block Clock (2026-11-30): two more steps

First, as for every migration PR: `npx supabase db push --remote` from the PR branch **before** merging (migration `20261201000000`). Until it's there the app falls back to the old reminders, but the new switches can't be saved.

7. **Redeploy the sender** (a block's notifications now share one slot on Android). From the project folder:
   ```bash
   npx supabase functions deploy push-send
   ```
8. **The nightly planner** (`/api/push-plan`, runs at 21:00 Bangkok, `vercel.json`) plans today and tomorrow on the server, so notifications come even on days the app isn't opened. It needs two Vercel env vars, both probably set already:
   - `CRON_SECRET`: Vercel → Settings → Environment Variables. If it isn't there, add any long random string (e.g. from `openssl rand -hex 32`) for Production, then redeploy. Vercel sends it to the cron by itself.
   - `SUPABASE_SERVICE_ROLE_KEY`: set for M12 sharing.

   Check it once after the next 21:00, or right away with Vercel → Settings → Cron Jobs → **Run** next to `/api/push-plan` (running it again is safe: each run replaces that day's plan). On the Hobby plan a cron starts at any minute within its hour, so the 21:00 run may come as late as 21:59. Then open Vercel → Logs, switch to **Request Logs** (Runtime Logs stay empty, because the route logs nothing when it works) and search `/api/push-plan`:
   - **200**: it ran. A "push plan failed for a user" message in the Messages column means one person's plan failed; the others are planned.
   - **401**: `CRON_SECRET` is missing for Production (a Development-only variable doesn't count).
   - **503**: `SUPABASE_SERVICE_ROLE_KEY` is missing.

## After the time-request notifications (migration `20261204000000`)
1. Before merging, from the PR branch: `npx supabase db push --remote`.
2. After merging, redeploy the sender once more (a tap on a time request now opens the requests inbox):
   ```bash
   npx supabase functions deploy push-send
   ```
