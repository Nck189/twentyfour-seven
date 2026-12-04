"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NowBar } from "./NowBar";
import { CoachRing } from "@/components/tips/CoachRing";
import { useTipsStore } from "@/lib/tips/useTips";
import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { AppMark } from "@/components/art/AppMark";
import { useStatsRevealed } from "@/lib/unlocks/useUnlocks";
import { NAV_ITEMS } from "./nav";
import { usePendingRequests } from "@/lib/share/usePendingRequests";

/** The More tab's count of time requests waiting for an answer (R-M12-11); never black. */
function TabBadge({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1 -right-2 min-w-5 rounded-full bg-accent px-1 text-center text-[11px] leading-5 font-bold text-on-primary"
    >
      {n > 9 ? "9+" : n}
    </span>
  );
}

/**
 * Phone: content + bottom tab bar.
 * iPad/Mac (≥1024px): side rail + main column (timeline) + right panel (farm/backlog).
 */
export function AppShell({ children, side }: { children: ReactNode; side: ReactNode }) {
  const t = useTranslations("tabs");
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  // Feature reveal (SPEC §8.8b): Stats appears once there are a few days to show.
  const statsShown = useStatsRevealed();
  // First-time tips: at most one per screen visit, so a new screen may show the next one.
  const newVisit = useTipsStore((s) => s.newVisit);
  useEffect(() => newVisit(), [pathname, newVisit]);
  const requests = usePendingRequests(pathname) ?? 0;
  const badge = (key: string) => (key === "more" && requests > 0 ? requests : 0);
  const label = (key: (typeof NAV_ITEMS)[number]["key"]) =>
    badge(key) > 0 ? t("moreWithRequests", { n: badge(key) }) : t(key);
  const items = NAV_ITEMS.filter((i) => i.key !== "stats" || statsShown || isActive(i.href));

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[88px_minmax(0,1fr)_minmax(0,1fr)]">
      <nav
        aria-label={t("nav")}
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:items-center lg:gap-2 lg:border-r lg:border-line lg:bg-surface lg:pt-[max(1rem,env(safe-area-inset-top))] lg:pb-4"
      >
        <AppMark className="mb-4 h-11 w-11" />
        {items.map(({ href, key, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={`tap flex min-h-16 w-16 flex-col items-center justify-center gap-1 rounded-xl text-xs leading-relaxed font-bold ${
              isActive(href) ? "bg-primary-soft text-primary" : "text-muted"
            }`}
          >
            <span className="relative">
              <Icon className="h-6 w-6" />
              {badge(key) > 0 && <TabBadge n={badge(key)} />}
            </span>
            <span aria-hidden={badge(key) > 0 || undefined}>{t(key)}</span>
            {badge(key) > 0 && <span className="sr-only">{label(key)}</span>}
          </Link>
        ))}
      </nav>

      <main className="safe-top mx-auto w-full max-w-2xl min-w-0 pb-[calc(76px+var(--now-bar,0px)+env(safe-area-inset-bottom))] lg:max-w-none lg:pb-0">
        <NowBar />
        <CoachRing />
        {children}
      </main>

      <aside className="safe-top hidden min-w-0 border-l border-line bg-surface-2/40 lg:block">{side}</aside>

      <nav
        aria-label={t("nav")}
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur lg:hidden"
      >
        <ul className="mx-auto flex max-w-xl justify-around">
          {items.map(({ href, key, Icon }) => (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={isActive(href) ? "page" : undefined}
                className={`tap flex min-h-[60px] flex-col items-center justify-center gap-1 pt-1 text-xs leading-relaxed font-bold ${
                  isActive(href) ? "text-primary" : "text-muted"
                }`}
              >
                <span className="relative">
                  <Icon className="h-6 w-6" />
                  {badge(key) > 0 && <TabBadge n={badge(key)} />}
                </span>
                <span aria-hidden={badge(key) > 0 || undefined}>{t(key)}</span>
                {badge(key) > 0 && <span className="sr-only">{label(key)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
