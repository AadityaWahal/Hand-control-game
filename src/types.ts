/**
 * Gesture Defender — Dual-Version Architecture Types
 * - 'laptop': 1-hand twin cannons + 2-hand Beam Gun + 5-Chapter Story Campaign
 * - 'phone':  Exhibition 1-Hand Lock with angle-proof standing gestures
 */

export type ControlMode = 'laptop' | 'phone';

export enum GestureType {
  NONE = 'NONE',
  INDEX_UP = 'INDEX_UP',       // Index finger slightly up -> Move & fire BOTH twin cannons
  INDEX_DOWN = 'INDEX_DOWN',   // Index finger pointing down -> Agile dodge without firing
  PEACE_SIGN = 'PEACE_SIGN',   // 2 fingers up -> Move & fire 3-Way Spread Shot
  OPEN_PALM = 'OPEN_PALM',     // Open palm -> Collect & charge energy ring + soft shield
  CLOSED_FIST = 'CLOSED_FIST'  // Closed fist -> Shoot/detonate collected energy blast
}

export type HandSide = 'left' | 'right';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type TrackingStatus = 'idle' | 'loading' | 'ready' | 'error';

export type GameStatus = 'title' | 'instructions' | 'playing' | 'paused' | 'victory' | 'gameover';

export type WeaponMode = 'twin' | 'spread' | 'collecting' | 'nova' | 'beam' | 'dodge' | 'standby';

export interface Point2D {
  x: number;
  y: number;
}

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHand {
  side: HandSide;
  gesture: GestureType;
  /** Mirrored screen coordinates [0..1], 0 = left edge, 1 = right edge */
  screenX: number;
  /** Normalized vertical coordinate [0..1], 0 = top, 1 = bottom */
  screenY: number;
  /** Apparent hand size (palm span in normalized frame units) for crowd filtering */
  palmSpan: number;
  confidence: number;
  landmarks: Landmark[];
}

export interface HandTrackingFrame {
  mode: ControlMode;
  primaryHand: TrackedHand | null;
  leftHand: TrackedHand | null;
  rightHand: TrackedHand | null;
  ignoredHands: TrackedHand[];
  handCount: number;
  controlPoint: Point2D | null;
  /** Horizontal distance between left & right hands [0..1] in Laptop mode (controls Beam width vs focus) */
  handSpread: number;
  /** True when both hands are actively held up in Laptop mode to fire the Two-Hand Beam Gun */
  twoHandBeamActive: boolean;
  bothOpen: boolean;
  bothFist: boolean;
}

export interface HandHudSummary {
  handCount: number;
  ignoredCount: number;
  primaryGesture: GestureType;
  leftGesture: GestureType;
  rightGesture: GestureType;
  twoHandBeamActive: boolean;
  bothFist: boolean;
}

export interface StoryChapter {
  chapter: number;
  title: string;
  sector: string;
  waveStart: number;
  commander: string;
  briefing: string;
  objective: string;
  accentColor: string;
  bgTint: string;
  bossName?: string;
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
  maxShield: number;
  /** 0..100 collected charge energy (filled by Open Palm, blasted by Closed Fist, fuels 2-Hand Beam) */
  chargeEnergy: number;
  isCollecting: boolean;
  isBeamActive: boolean;
  beamHalfWidth: number;
  leftRecoil: number;
  rightRecoil: number;
  hitFlash: number;
  activeWeapon: WeaponMode;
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
  kind: 'plasma' | 'spread' | 'pulse' | 'enemy';
  life: number;
}

export interface Enemy {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  type: 'scout' | 'raider' | 'brute' | 'interceptor' | 'carrier' | 'sovereign';
  health: number;
  maxHealth: number;
  points: number;
  color: string;
  shootCooldown: number;
  speed: number;
  phaseTimer: number;
  hitFlash: number;
  isBoss?: boolean;
  bossTitle?: string;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  maxRadius?: number;
  color: string;
  alpha: number;
  decay: number;
  style: 'spark' | 'ring';
}

export interface FloatingText {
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
  chapter: number;
  enemiesDefeated: number;
  superKills: number;
  elapsedTime: number;
}
