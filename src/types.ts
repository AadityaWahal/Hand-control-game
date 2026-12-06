/**
 * Gesture Defender — Dual-Hand Repulsor & Dead Line Types
 */

export enum GestureType {
  NONE = 'NONE',
  OPEN_PALM = 'OPEN_PALM',
  CLOSED_FIST = 'CLOSED_FIST',
  INDEX_POINTING = 'INDEX_POINTING'
}

export type HandSide = 'left' | 'right';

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

export interface SingleHandState {
  side: HandSide;
  gesture: GestureType;
  isOpenPalm: boolean;
  screenX: number; // Mirrored [0..1], 0 = left edge, 1 = right edge
  screenY: number; // [0..1], 0 = top, 1 = bottom
  confidence: number;
  landmarks: Landmark[];
}

export interface DualHandTrackingResult {
  leftHand: SingleHandState | null;
  rightHand: SingleHandState | null;
  handCount: number;
  bothOpen: boolean;
  /** Mirrored horizontal control anchor in [0..1], or null if no hand detected */
  controlX: number | null;
}

export interface HandHudSummary {
  handCount: number;
  leftState: 'off' | 'ready' | 'open';
  rightState: 'off' | 'ready' | 'open';
  bothOpen: boolean;
}

export interface DefenderState {
  x: number;
  y: number;
  targetX: number;
  vx: number;
  width: number;
  height: number;
  shield: number;
  laserEnergy: number; // 0 to 100
  isLaserFiring: boolean;
  leftRepulsorRecoil: number;  // 0 to 1
  rightRepulsorRecoil: number; // 0 to 1
  leftActive: boolean;
  rightActive: boolean;
  hitFlash: number; // 0 to 1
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
  side?: HandSide;
}

export interface Enemy {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  type: 'raider' | 'brute' | 'rusher' | 'boss';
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
  laserKills: number;
  breaches: number;
  elapsedTime: number; // seconds
}
