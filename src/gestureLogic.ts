import { GestureType, Landmark, Point2D, TrackedHand } from './types';

export function getDistance2D(p1: Landmark | Point2D, p2: Landmark | Point2D): number {
  return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

function getDistance3D(p1: Landmark, p2: Landmark): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  const dz = (p1.z - p2.z) * 0.75;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function lerp(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function remapNormalized(value: number, inMin: number, inMax: number): number {
  if (inMax <= inMin) return 0.5;
  return clamp((value - inMin) / (inMax - inMin), 0.03, 0.97);
}

/**
 * Stable palm center anchor (stays steady even while opening/closing fingers or tilting index finger)
 */
export function getPalmCenter(landmarks: Landmark[]): Point2D {
  if (!landmarks || landmarks.length < 21) {
    return { x: 0.5, y: 0.5 };
  }
  return {
    x: (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[17].x) * 0.25,
    y: (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[17].y) * 0.25
  };
}

/**
 * Apparent palm span in normalized camera coordinates (used for distance scaling & bystander filtering)
 */
export function getPalmSpan(landmarks: Landmark[]): number {
  if (!landmarks || landmarks.length < 21) return 0;
  const heightSpan = getDistance2D(landmarks[0], landmarks[9]);
  const widthSpan = getDistance2D(landmarks[5], landmarks[17]);
  return Math.max(heightSpan, widthSpan);
}

/**
 * Standard angle-proof finger extension check for middle/ring/pinky fingers
 */
function isFingerExtended(
  landmarks: Landmark[],
  tipIdx: number,
  pipIdx: number,
  mcpIdx: number,
  palmSpan: number
): boolean {
  const wrist = landmarks[0];
  const tip = landmarks[tipIdx];
  const pip = landmarks[pipIdx];
  const mcp = landmarks[mcpIdx];

  const tipToWrist = getDistance3D(tip, wrist);
  const pipToWrist = getDistance3D(pip, wrist);
  const mcpToWrist = getDistance3D(mcp, wrist);
  const tipToMcp = getDistance3D(tip, mcp);

  return (
    tipToWrist > pipToWrist * 1.07 &&
    tipToWrist > mcpToWrist * 1.2 &&
    tipToMcp > palmSpan * 0.38
  );
}

/**
 * Forgiving "Index Finger Slightly Up" detector engineered specifically for laptop & angled phone webcams.
 * Even if the finger tilts slightly toward the camera (foreshortening), detecting upward elevation
 * (tip higher than PIP/MCP) OR radial extension makes pointing effortless and rock-solid.
 */
function classifyIndexFinger(landmarks: Landmark[], palmSpan: number): 'up' | 'down' | 'curled' {
  const wrist = landmarks[0];
  const mcp = landmarks[5];
  const pip = landmarks[6];
  const tip = landmarks[8];

  const tipToWrist = getDistance3D(tip, wrist);
  const pipToWrist = getDistance3D(pip, wrist);
  const mcpToWrist = getDistance3D(mcp, wrist);
  const tipToMcp = getDistance3D(tip, mcp);

  // Check if clearly pointing downward (tip well below PIP and MCP)
  const clearlyDown =
    tip.y > pip.y + palmSpan * 0.14 &&
    tip.y > mcp.y + palmSpan * 0.28 &&
    tipToMcp > palmSpan * 0.35;
  if (clearlyDown) {
    return 'down';
  }

  // Check if clearly raised or angled slightly upward (works even when partially foreshortened on laptops!)
  const elevatedAboveKnuckle =
    tip.y < pip.y - palmSpan * 0.05 &&
    tip.y < mcp.y - palmSpan * 0.14 &&
    tipToMcp > palmSpan * 0.26;

  const radiallyExtended =
    tipToWrist > pipToWrist * 1.05 &&
    tipToWrist > mcpToWrist * 1.15 &&
    tipToMcp > palmSpan * 0.34;

  if (elevatedAboveKnuckle || radiallyExtended) {
    return 'up';
  }

  return 'curled';
}

/**
 * Angle-proof gesture classifier for both Laptop & Standing Phone/Exhibition play:
 * - OPEN_PALM (3+ fingers open): Collect & charge energy ring (+ soft shield)
 * - CLOSED_FIST (all fingers curled): Shoot / detonate collected energy blast
 * - INDEX_UP (index finger slightly up, other fingers curled): Move & fire BOTH twin cannons
 * - INDEX_DOWN (index finger pointing down, other fingers curled): Agile dodge without firing
 * - PEACE_SIGN (index + middle up, ring + pinky curled): Move & fire 3-Way Spread Shot
 */
export function detectGesture(landmarks: Landmark[]): GestureType {
  if (!landmarks || landmarks.length < 21) {
    return GestureType.NONE;
  }

  const palmSpan = Math.max(getPalmSpan(landmarks), 0.03);

  const indexState = classifyIndexFinger(landmarks, palmSpan);
  const indexExt = indexState !== 'curled';
  const middleExt = isFingerExtended(landmarks, 12, 10, 9, palmSpan);
  const ringExt = isFingerExtended(landmarks, 16, 14, 13, palmSpan);
  const pinkyExt = isFingerExtended(landmarks, 20, 18, 17, palmSpan);

  const extendedCount =
    (indexExt ? 1 : 0) +
    (middleExt ? 1 : 0) +
    (ringExt ? 1 : 0) +
    (pinkyExt ? 1 : 0);

  // Open Palm: 3+ fingers open -> Collect & charge energy ring
  if (extendedCount >= 3) {
    return GestureType.OPEN_PALM;
  }

  // Peace / 2 Fingers Up: Index + Middle extended, Ring & Pinky folded -> 3-Way Spread Shot
  if (indexState === 'up' && middleExt && !ringExt && !pinkyExt) {
    return GestureType.PEACE_SIGN;
  }

  // Index Finger Slightly Up (only index raised) -> Pilot & Fire BOTH Twin Cannons
  if (indexState === 'up' && !middleExt && !ringExt && !pinkyExt) {
    return GestureType.INDEX_UP;
  }

  // Index Finger Down (only index pointed downward) -> Agile Dodge (no firing)
  if (indexState === 'down' && !middleExt && !ringExt && !pinkyExt) {
    return GestureType.INDEX_DOWN;
  }

  // Closed Fist: all 4 outer fingers curled -> Detonate / Shoot collected energy!
  if (extendedCount === 0) {
    return GestureType.CLOSED_FIST;
  }

  // Fallback for noisy partial frames
  return indexState === 'up' ? GestureType.INDEX_UP : GestureType.CLOSED_FIST;
}

/**
 * Exhibition Sticky Primary Hand Lock selector (Phone / Solo Mode).
 * Keeps control locked onto one player's hand and ignores a second hand or background bystanders.
 */
export function selectPrimaryHand(
  candidates: TrackedHand[],
  previousAnchor: Point2D | null
): { primary: TrackedHand | null; ignored: TrackedHand[] } {
  if (candidates.length === 0) {
    return { primary: null, ignored: [] };
  }

  const MIN_FOREGROUND_SPAN = 0.052;
  const foreground = candidates.filter(h => h.palmSpan >= MIN_FOREGROUND_SPAN);
  const pool = foreground.length > 0 ? foreground : candidates;

  if (pool.length === 1) {
    const primary = pool[0];
    return {
      primary,
      ignored: candidates.filter(c => c !== primary)
    };
  }

  let bestHand = pool[0];
  let bestScore = -Infinity;

  for (const hand of pool) {
    const sizeScore = hand.palmSpan * 5.0;
    let continuityScore = 0;
    if (previousAnchor) {
      const dist = Math.hypot(hand.screenX - previousAnchor.x, hand.screenY - previousAnchor.y);
      continuityScore = Math.max(0, 1.85 - dist * 4.2);
    } else {
      const centerDist = Math.hypot(hand.screenX - 0.5, hand.screenY - 0.55);
      continuityScore = Math.max(0, 0.7 - centerDist);
    }

    const activeBonus =
      hand.gesture === GestureType.INDEX_UP ||
      hand.gesture === GestureType.OPEN_PALM ||
      hand.gesture === GestureType.PEACE_SIGN
        ? 0.22
        : 0;

    const totalScore = sizeScore + continuityScore + activeBonus;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestHand = hand;
    }
  }

  return {
    primary: bestHand,
    ignored: candidates.filter(c => c !== bestHand)
  };
}
