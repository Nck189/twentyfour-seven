/**
 * Sparkle crops (Minnie OK 2026-11-27): a small icon for labels, and an overlay drawn in the same
 * 48 × 48 box as CropArt so a sparkle crop is the crop plus a few twinkles and a soft glow.
 * Flat, no outlines: a darker same-hue shadow sparkle under each, light from the top-left.
 */
import { Art, Sparkle } from "./parts";

/** The sparkle icon (two twinkles), for text lines and badges. */
export function SparkleIcon({ className, label }: { className?: string; label?: string }) {
  return (
    <Art className={className} label={label}>
      <Sparkle cx={21} cy={27} r={18} fill="var(--art-yellow-dark)" />
      <Sparkle cx={20} cy={26} r={17} fill="var(--art-yellow)" />
      <Sparkle cx={37} cy={11} r={8} fill="var(--art-yellow-light)" />
      <ellipse cx={16} cy={21} rx={2.4} ry={1.6} fill="var(--art-white)" opacity={0.8} />
    </Art>
  );
}

const TWINKLES: [number, number, number][] = [
  [9, 10, 4.2],
  [40, 20, 3.2],
  [6, 34, 2.6],
  [38, 39, 3.6],
];

/** Twinkles and a soft glow around a crop. Put it after <CropArt> inside the same box. */
export function SparkleOverlay({ className }: { className?: string }) {
  return (
    <Art className={className}>
      <circle cx={24} cy={26} r={19} fill="var(--art-yellow-light)" opacity={0.28} />
      {TWINKLES.map(([x, y, r]) => (
        <g key={`${x}-${y}`}>
          <Sparkle cx={x + 0.5} cy={y + 0.5} r={r} fill="var(--art-yellow-dark)" />
          <Sparkle cx={x} cy={y} r={r * 0.92} fill="var(--art-yellow)" />
        </g>
      ))}
    </Art>
  );
}
