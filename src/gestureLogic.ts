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
 * Calculates the midpoint/center of the palm using wrist, index MCP, middle MCP, and pinky MCP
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
 * Works reliably regardless of hand tilt angle (unlike naive tip.y < pip.y checks).
 */
function isFingerExtended(landmarks: Landmark[], tipIdx: number, pipIdx: number, mcpIdx: number): boolean {
  const wrist = landmarks[0];
  const tipDist = getDistance2D(landmarks[tipIdx], wrist);
  const pipDist = getDistance2D(landmarks[pipIdx], wrist);
  const mcpDist = getDistance2D(landmarks[mcpIdx], wrist);
  return tipDist > pipDist * 1.12 && tipDist > mcpDist * 1.25;
}

/**
 * Detects hand gesture from 21 MediaPipe landmarks normalized in [0, 1].
 * Orientation-tolerant so aiming sideways with Finger Gun remains stable.
 */
export function detectGesture(landmarks: Landmark[]): GestureType {
  if (!landmarks || landmarks.length < 21) {
    return GestureType.NONE;
  }

  const palmScale = Math.max(0.05, getDistance2D(landmarks[0], landmarks[9]));

  const isIndexExtended = isFingerExtended(landmarks, 8, 6, 5);
  const isMiddleExtended = isFingerExtended(landmarks, 12, 10, 9);
  const isRingExtended = isFingerExtended(landmarks, 16, 14, 13);
  const isPinkyExtended = isFingerExtended(landmarks, 20, 18, 17);

  // Thumb extension relative to index MCP and palm scale
  const thumbToIndexMcp = getDistance2D(landmarks[4], landmarks[5]) / palmScale;
  const thumbToPinkyMcp = getDistance2D(landmarks[4], landmarks[17]) / palmScale;
  const thumbIpToPinkyMcp = getDistance2D(landmarks[3], landmarks[17]) / palmScale;
  const isThumbExtended = thumbToIndexMcp > 0.58 && thumbToPinkyMcp > thumbIpToPinkyMcp * 1.06;

  const outerFingersExtended =
    (isIndexExtended ? 1 : 0) +
    (isMiddleExtended ? 1 : 0) +
    (isRingExtended ? 1 : 0) +
    (isPinkyExtended ? 1 : 0);

  // OPEN PALM: 3+ outer fingers clearly extended (including index, middle, ring)
  if (outerFingersExtended >= 3 && isIndexExtended && isMiddleExtended && isRingExtended) {
    return GestureType.OPEN_PALM;
  }

  // CLOSED FIST: All four outer fingers folded in
  if (outerFingersExtended === 0) {
    return GestureType.CLOSED_FIST;
  }

  // FINGER GUN: Index extended + Thumb extended, ring & pinky folded
  if (isIndexExtended && isThumbExtended && !isRingExtended && !isPinkyExtended) {
    return GestureType.FINGER_GUN;
  }

  // INDEX POINTING: Index extended (with or without middle), ring & pinky folded
  if (isIndexExtended && !isRingExtended && !isPinkyExtended) {
    return GestureType.INDEX_POINTING;
  }

  return GestureType.NONE;
}
