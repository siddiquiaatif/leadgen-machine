/**
 * Evidence Core geometry — concentric subsystem rings with a central gauge.
 *
 * The gauge answers one question: what share of graded addresses stand on
 * evidence from a real send, rather than on a DNS guess. That number is the
 * whole point of the deliverability subsystem, and it is currently zero here —
 * so this module is careful to distinguish "zero percent of a real denominator"
 * from "there is no denominator yet", because only the second is the truth.
 */
import { r2, seededRandom } from "./seed";

export type RingStatus = "live" | "degraded" | "offline" | "unknown";

export interface SubsystemInput {
  key: string;
  label: string;
  status: RingStatus;
  /** Caption printed beside the ring. Should name the literal fix when broken. */
  detail: string;
  /**
   * Volume this subsystem has handled. Null when nothing is recorded, which
   * draws an empty track rather than a track with zero dots — an empty track
   * says "no traffic", zero dots on a solid track says "traffic that vanished".
   */
  volume: number | null;
  /** True when this ring must be the loudest thing in the core. */
  emphasis?: boolean;
}

export interface CoreDot {
  x: number;
  y: number;
  /** Angle in degrees, kept for stagger delays in the renderer. */
  angle: number;
}

export interface CoreRing extends SubsystemInput {
  radius: number;
  /** Circumference, so the renderer can dash the track without recomputing. */
  circumference: number;
  /** Sampled dots along the ring, proportional to volume. */
  dots: CoreDot[];
  /** True when the stroke must be dashed and its animation paused. */
  dashed: boolean;
  /** Ring index from the centre outward, used for the r1/r2/r3 spin classes. */
  tier: number;
  /** Which ambient rotation class applies — alternating direction by tier. */
  spinClass: "ring-r1" | "ring-r2" | "ring-r3";
}

export interface GaugeGeometry {
  /** 0..100, or null when the denominator does not exist yet. */
  value: number | null;
  /** Numerator: addresses standing on real-send evidence. */
  numerator: number;
  /** Denominator: all graded addresses. Null when nothing is graded. */
  denominator: number | null;
  radius: number;
  circumference: number;
  /** `strokeDasharray` for the filled arc: (value/100) x circumference. */
  dashArray: string;
  /** Rotation so the arc starts at twelve o'clock. */
  rotation: number;
  /** Text to print in the middle — never "0%" when the truth is "no data". */
  display: string;
  /** Caption under the value, stating exactly what the ratio is. */
  caption: string;
}

export interface EvidenceCoreGeometry {
  rings: CoreRing[];
  gauge: GaugeGeometry;
  size: number;
  centre: number;
  /** True when no subsystem reports a known status. */
  empty: boolean;
}

const SPIN_CLASSES = ["ring-r1", "ring-r2", "ring-r3"] as const;

/**
 * Dots are a sample, not a census: past this many the ring turns into a solid
 * band and stops communicating relative volume, so the cap is a legibility
 * limit rather than a performance one.
 */
const MAX_DOTS = 18;
const MIN_DOTS = 3;

/**
 * How many dots represent a volume.
 *
 * Log-scaled because raw volumes here span three orders of magnitude, and a
 * linear map would render every small subsystem as a single dot.
 */
export function dotCount(volume: number | null, max = MAX_DOTS): number {
  if (volume === null || volume <= 0) return 0;
  const scaled = Math.round(Math.log10(volume + 1) * 6);
  return Math.max(MIN_DOTS, Math.min(max, scaled));
}

/**
 * The share of grading that rests on a real send.
 *
 * Returns null rather than 0 when nothing has been graded, so the caller can
 * print `no real send yet` instead of a confident `0%`.
 */
export function evidenceShare(
  realSend: number,
  allGraded: number | null,
): number | null {
  if (allGraded === null || allGraded <= 0) return null;
  return r2((realSend / allGraded) * 100);
}

export function evidenceCore(
  subsystems: SubsystemInput[],
  realSend: number,
  allGraded: number | null,
  size = 320,
): EvidenceCoreGeometry {
  const centre = size / 2;
  const gaugeRadius = r2(size * 0.14);
  // Rings start outside the gauge and step inward-to-outward evenly.
  const innermost = gaugeRadius + size * 0.075;
  const outermost = centre - size * 0.055;
  const span = outermost - innermost;
  const step = subsystems.length > 1 ? span / (subsystems.length - 1) : 0;

  const rings: CoreRing[] = subsystems.map((s, i) => {
    const radius = r2(innermost + step * i);
    const count = dotCount(s.volume);
    const rng = seededRandom(`core-${s.key}`);
    // A stable phase per ring stops all rings sharing a seam at 0 degrees.
    const phase = rng() * 360;
    const dots: CoreDot[] = Array.from({ length: count }, (_, d) => {
      const angle = phase + (360 / count) * d;
      const rad = ((angle - 90) * Math.PI) / 180;
      return {
        angle: r2(angle % 360),
        x: r2(centre + radius * Math.cos(rad)),
        y: r2(centre + radius * Math.sin(rad)),
      };
    });
    return {
      ...s,
      radius,
      circumference: r2(2 * Math.PI * radius),
      dots,
      // Offline and unknown both get a dashed track: one is broken, the other
      // unproven, and neither should be drawn as a confident solid ring.
      dashed: s.status === "offline" || s.status === "unknown",
      tier: i,
      spinClass: SPIN_CLASSES[i % SPIN_CLASSES.length],
    };
  });

  const value = evidenceShare(realSend, allGraded);
  const circumference = r2(2 * Math.PI * gaugeRadius);

  return {
    rings,
    size,
    centre,
    empty: subsystems.every(s => s.status === "unknown"),
    gauge: {
      value,
      numerator: realSend,
      denominator: allGraded,
      radius: gaugeRadius,
      circumference,
      dashArray:
        value === null
          ? `0 ${circumference}`
          : `${r2((value / 100) * circumference)} ${circumference}`,
      rotation: -90,
      display: value === null ? "\u2014" : `${value}%`,
      caption:
        allGraded === null || allGraded === 0
          ? "no real send yet"
          : "evidence = real_send / all graded",
    },
  };
}
