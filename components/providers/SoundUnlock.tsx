"use client";

import { useEffect } from "react";
import { unlockAudio } from "@/lib/sound/sfx";

/**
 * iOS: audio may only start after a user gesture, and the system suspends it again whenever the
 * app goes to the background (or a call interrupts it). So every tap resumes it, not just the
 * first one, and coming back to the app tries too (Minnie 2026-11-30: sounds were sometimes
 * silent on her iPhone).
 */
export function SoundUnlock() {
  useEffect(() => {
    const tap = () => unlockAudio(true);
    const back = () => {
      if (document.visibilityState === "visible") unlockAudio(false);
    };
    // Only a page restored from the back/forward cache: the first load needs no audio yet.
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) back();
    };
    window.addEventListener("pointerdown", tap, { capture: true, passive: true });
    window.addEventListener("keydown", tap, { capture: true, passive: true });
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener("pointerdown", tap, { capture: true });
      window.removeEventListener("keydown", tap, { capture: true });
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", restored);
    };
  }, []);
  return null;
}
