/**
 * iPhone audio after the app comes back (Minnie 2026-11-30: "บางทีมันไม่ได้ยินเสียง"): iOS suspends
 * the audio context in the background, and after a call it's "interrupted". The tap that wants a
 * sound also resumes it, but resuming takes a moment, so a sound asked for right after a tap waits
 * for it instead of being dropped. Without a fresh tap nothing waits, so sounds never pile up and
 * play late all at once (G7 F-1).
 */
export type AudioLike = { state: string; resume: () => Promise<void> };

/** A sound counts as "from a tap" this long after it. */
export const GESTURE_WINDOW_MS = 1000;
/** Resuming slower than this: the moment has passed, skip the sound. */
export const RESUME_LIMIT_MS = 500;

export async function playOn(
  ac: AudioLike,
  schedule: () => void,
  o: { now: number; lastGesture: number; clock?: () => number },
): Promise<void> {
  if (ac.state === "running") {
    schedule();
    return;
  }
  if (o.now - o.lastGesture > GESTURE_WINDOW_MS) return;
  const clock = o.clock ?? Date.now;
  const started = clock();
  try {
    await ac.resume();
  } catch {
    return;
  }
  if (ac.state === "running" && clock() - started <= RESUME_LIMIT_MS) schedule();
}
