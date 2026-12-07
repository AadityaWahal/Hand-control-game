/**
 * Gesture Defender — Unified 1-Hand Arcade Types
 * Single seamless 1-Hand experience for both Laptop and Mobile,
 * with Sticky Primary Hand Lock, anti-glitch hold filtering, and instant Fist blast.
 */

export enum GestureType {
  NONE = 'NONE',
  INDEX_UP = 'INDEX_UP',       // Point / Finger Gun (move & fire both twin cannons)
  INDEX_DOWN = 'INDEX_DOWN',   // Index tilted down (move & agile dodge)
  OPEN_PALM = 'OPEN_PALM',     // Collect energy & charge Hyper-Bomb ring (0% -> 100%)
  CLOSED_FIST = 'CLOSED_FIST'  // Instant expanding Hyper-Bomb wave blast
}

export type HandSide = 'left' | 'right';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type SensitivityLevel = 'normal' | 'high' | 'turbo';

export type TrackingStatus = 'idle' | 'loading' | 'ready' | 'error';

export type GameStatus = 'title' | 'instructions' | 'playing' | 'paused' | 'victory' | 'gameover';

export type WeaponMode = 'twin' | 'collecting' | 'nova' | 'dodge' | 'standby';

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
  screenX: number; // Mirrored [0..1]
  screenY: number; // [0..1]
  palmSpan: number;
  confidence: number;
  landmarks: Landmark[];
}

export interface HandTrackingFrame {
  primaryHand: TrackedHand | null;
  ignoredHands: TrackedHand[];
  handCount: number;
  controlPoint: Point2D | null;
}

export interface HandHudSummary {
  handCount: number;
  ignoredCount: number;
  primaryGesture: GestureType;
}

export interface StoryChapter {
  chapter: number;
  totalChapters: number;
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
  /** 0..100 collected Hyper-Bomb energy (filled by Open Palm, detonated by Closed Fist) */
  chargeEnergy: number;
  isCollecting: boolean;
  leftRecoil: number;
  rightRecoil: number;
  hitFlash: number;
  activeWeapon: WeaponMode;
}

export interface ShockwaveBlast {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  alpha: number;
  damageBoss: number;
  color: string;
  hitEnemyIds: Set<string>;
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
  kind: 'plasma' | 'enemy';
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
  bombsDetonated: number;
  elapsedTime: number;
}
