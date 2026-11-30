"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

/** How long the ring glows (it also stops at the first tap on the thing). */
const GLOW_MS = 8000;
/** One glow timer per element: a second "Show me" restarts it instead of being cut short. */
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/**
 * "Show me" (First steps with Som): a link with `?coach=<step>` lights up the element marked
 * `data-coach="<step>"` on the page it opens, scrolls it into view, and stops at the first tap on
 * it. When the thing isn't on screen yet (e.g. the Night ritual before Down Time), nothing happens:
 * the step's card says when. Renders nothing.
 */
function Ring() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const step = params.get("coach");
  // A fresh number per "Show me" tap, so tapping it again lights the ring again.
  const nonce = params.get("n");
  useEffect(() => {
    if (!step || !/^[a-z0-9]+$/.test(step)) return;
    let el: HTMLElement | null = null;
    let tries = 0;

    // The page may still be loading its data: look for the target for a few seconds.
    const look = setInterval(() => {
      el = document.querySelector<HTMLElement>(`[data-coach="${step}"]`);
      if (!el && ++tries < 20) return;
      clearInterval(look);
      if (!el) return;
      const target = el;
      target.classList.add("coach-ring");
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
      // Done with the hint: Back or a reload doesn't light it again (through the router, so it stays
      // in step with the address bar). The ring keeps glowing until its timer or a tap.
      const rest = new URLSearchParams(window.location.search);
      rest.delete("coach");
      rest.delete("n");
      const q = rest.toString();
      router.replace(`${pathname}${q ? `?${q}` : ""}`, { scroll: false });
      const off = () => target.classList.remove("coach-ring");
      const before = timers.get(target);
      if (before) clearTimeout(before);
      timers.set(target, setTimeout(off, GLOW_MS));
      target.addEventListener("click", off, { once: true });
    }, 250);
    // Only the search stops: removing ?coach= right after lighting must not put the ring out.
    return () => clearInterval(look);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- router/pathname: read once per tap
  }, [step, nonce]);
  return null;
}

export function CoachRing() {
  return (
    <Suspense fallback={null}>
      <Ring />
    </Suspense>
  );
}
