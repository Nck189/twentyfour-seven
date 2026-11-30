import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadFunnel, loadInviteAdmin, loadRetention } from "@/lib/stats/retentionServer";
import { FunnelError, FunnelTable } from "./FunnelTable";
import { InviteAdmin } from "./InviteAdmin";
import { RetentionTable } from "./RetentionTable";

/** G3: retention dashboard for Minnie (ADMIN_EMAILS only; everyone else gets a 404). */
export const metadata = { robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Retention />
    </Suspense>
  );
}

async function Retention() {
  await connection();
  const [r, inv, funnel] = await Promise.all([
    loadRetention(new Date()),
    loadInviteAdmin(),
    loadFunnel(new Date()),
  ]);
  if (!r) notFound();
  return (
    <>
      <RetentionTable cohorts={r.cohorts} users={r.users} />
      {funnel === "error" ? <FunnelError /> : funnel && <FunnelTable f={funnel} days={14} />}
      {inv && <InviteAdmin on={inv.on} unlimited={inv.unlimited} />}
    </>
  );
}
