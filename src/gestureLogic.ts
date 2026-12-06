import { GestureType, Landmark, Point2D } from './types';

/**
 * Calculates 2D Euclidean distance between two points/landmarks
 */
export function getDistance2D(p1: Landmark | Point2D, p2: Landmark | Point2D): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.hypot(dx, dy);
}

/**
 * Linear interpolation helper
 */
export function lerp(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

/**
 * Calculates the center of the palm using wrist, index MCP, middle MCP, and pinky MCP
 */
export function getPalmCenter(landmarks: Landmark[]): Point2D {
  if (!landmarks || landmarks.length < 21) {
    return { x: 0.5, y: 0.5 };
  }

  return {
    x: (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[17].x) / 4,
    y: (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[17].y) / 4
  };
}

/**
 * Determines whether a non-thumb finger is extended using wrist-relative radial distance.
 * Orientation-independent so open palms are recognized reliably at natural arm angles.
 */
function isFingerExtended(landmarks: Landmark[], tipIdx: number, pipIdx: number, mcpIdx: number): boolean {
  const wrist = landmarks[0];
  const tipDist = getDistance2D(landmarks[tipIdx], wrist);
  const pipDist = getDistance2D(landmarks[pipIdx], wrist);
  const mcpDist = getDistance2D(landmarks[mcpIdx], wrist);
  return tipDist > pipDist * 1.1 && tipDist > mcpDist * 1.22;
}

/**
 * Classifies a single hand's gesture for Dual Repulsor combat:
 * - OPEN_PALM: 3+ fingers extended (fires that side's Repulsor, or Twin Laser when both palms open)
 * - CLOSED_FIST: 0 fingers extended (reposition/dodge while recharging Laser Energy)
 * - INDEX_POINTING: 1-2 fingers extended (precision reposition without firing)
 */
export function detectGesture(landmarks: Landmark[]): GestureType {
  if (!landmarks || landmarks.length < 21) {
    return GestureType.NONE;
  }

  const isIndexExtended = isFingerExtended(landmarks, 8, 6, 5);
  const isMiddleExtended = isFingerExtended(landmarks, 12, 10, 9);
  const isRingExtended = isFingerExtended(landmarks, 16, 14, 13);
  const isPinkyExtended = isFingerExtended(landmarks, 20, 18, 17);

  const extendedCount =
    (isIndexExtended ? 1 : 0) +
    (isMiddleExtended ? 1 : 0) +
    (isRingExtended ? 1 : 0) +
    (isPinkyExtended ? 1 : 0);

  // Open Palm: 3 or more outer fingers clearly extended (feels instant & reliable for firing Repulsors)
  if (extendedCount >= 3) {
    return GestureType.OPEN_PALM;
  }

  // Closed Fist: all four outer fingers folded in
  if (extendedCount === 0) {
    return GestureType.CLOSED_FIST;
  }

  if (isIndexExtended) {
    return GestureType.INDEX_POINTING;
  }

  return GestureType.NONE;
}
