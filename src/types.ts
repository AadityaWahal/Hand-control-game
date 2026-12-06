/**
 * Gesture Defender Types
 */

export enum GestureType {
  NONE = 'NONE',
  INDEX_POINTING = 'INDEX_POINTING',
  FINGER_GUN = 'FINGER_GUN',
  OPEN_PALM = 'OPEN_PALM',
  CLOSED_FIST = 'CLOSED_FIST'
}

export type Difficulty = 'easy' | 'normal' | 'hard';

export type TrackingStatus = 'idle' | 'loading' | 'ready' | 'error';

export type GameStatus = 'title' | 'instructions' | 'playing' | 'paused' | 'gameover';

export interface Point2D {
  x: number;
  y: number;
}

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface TrackingResult {
  gesture: GestureType;
  cursorPosition: Point2D | null; // Normalized camera position (0 to 1)
  rawHandCenter: Point2D | null;  // Normalized palm center (0 to 1)
  confidence: number;
  isLeftHand: boolean;
  landmarks: Landmark[] | null;
}

export interface SpaceShipState {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  shield: number;
  chargeProgress: number; // 0 to 1
  isCharging: boolean;
  hitFlash: number;       // 0 to 1
  aimAngle: number;       // radians, -PI/2 is straight up
}

export interface Projectile {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  color: string;
  isPlayer: boolean;
}

export interface Enemy {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  type: 'scout' | 'bomber' | 'boss' | 'kamikaze';
  health: number;
  maxHealth: number;
  points: number;
  color: string;
  shootCooldown: number;
  speed: number;
  pulseTimer: number;
  hitFlash: number;
}

export interface Particle {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  maxRadius?: number;
  color: string;
  alpha: number;
  decay: number;
  style: 'spark' | 'smoke' | 'shockwave' | 'ring';
}

export interface FloatingText {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  alpha: number;
  vy: number;
  size: number;
}

export interface GameStats {
  score: number;
  highScore: number;
  wave: number;
  enemiesDefeated: number;
  bombsDetonated: number;
  projectilesFired: number;
  elapsedTime: number; // seconds
}
