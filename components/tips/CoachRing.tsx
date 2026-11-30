"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

/** How long the ring glows (it also stops at the first tap on the thing). */
const GLOW_MS = 8000;

/**
 * "Show me" (First steps with Som): a link with `?coach=<step>` lights up the element marked
 * `data-coach="<step>"` on the page it opens, scrolls it into view, and stops at the first tap on
 * it. When the thing isn't on screen yet (e.g. the Night ritual before Down Time), nothing happens:
 * the step's card says when. Renders nothing.
 */
function Ring() {
  const step = useSearchParams().get("coach");
  useEffect(() => {
    if (!step || !/^[a-z0-9]+$/.test(step)) return;
    let el: HTMLElement | null = null;
    let tries = 0;
    let stop: (() => void) | null = null;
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
      // Done with the hint: Back or a reload doesn't light it again, and the next Show me does.
      const url = new URL(window.location.href);
      url.searchParams.delete("coach");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      const off = () => target.classList.remove("coach-ring");
      const timer = setTimeout(off, GLOW_MS);
      target.addEventListener("click", off, { once: true });
      stop = () => {
        clearTimeout(timer);
        target.removeEventListener("click", off);
        off();
      };
    }, 250);
    return () => {
      clearInterval(look);
      stop?.();
    };
  }, [step]);
  return null;
}

export function CoachRing() {
  return (
    <Suspense fallback={null}>
      <Ring />
    </Suspense>
  );
}
