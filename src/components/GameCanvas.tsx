import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Difficulty,
  Enemy,
  FloatingText,
  GameStats,
  GameStatus,
  GestureType,
  HandHudSummary,
  HandTrackingFrame,
  Particle,
  Projectile,
  SensitivityLevel,
  ShockwaveBlast,
  SpaceShipState,
  StoryChapter,
  TrackingStatus,
  WeaponMode
} from '../types';
import { CAMPAIGN_TOTAL_WAVES, STORY_CHAPTERS, getChapterForWave } from '../storyData';
import { clamp, lerp } from '../gestureLogic';
import {
  Camera,
  CameraOff,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX
} from 'lucide-react';

interface GameCanvasProps {
  trackingResultRef: React.MutableRefObject<HandTrackingFrame | null>;
  trackingStatus: TrackingStatus;
  statusMessage: string;
  cameraEnabled: boolean;
  handHud: HandHudSummary;
  gameStatus: GameStatus;
  setGameStatus: (status: GameStatus) => void;
  difficulty: Difficulty;
  setDifficulty: (diff: Difficulty) => void;
  sensitivity: SensitivityLevel;
  setSensitivity: (level: SensitivityLevel) => void;
  startCamera: () => void;
  stopCamera: () => void;
  showCameraPreview: boolean;
  onToggleCameraPreview: () => void;
}

interface Star {
  x: number;
  y: number;
  speed: number;
  size: number;
  alpha: number;
}

const GESTURE_NAMES: Record<GestureType, string> = {
  [GestureType.NONE]: 'Standby',
  [GestureType.INDEX_UP]: 'Index Up',
  [GestureType.INDEX_DOWN]: 'Index Down',
  [GestureType.OPEN_PALM]: 'Open Palm',
  [GestureType.CLOSED_FIST]: 'Closed Fist'
};

const WEAPON_LABELS: Record<WeaponMode, string> = {
  twin: 'Twin Cannons',
  collecting: 'Collecting Energy',
  nova: 'Hyper-Bomb Wave',
  dodge: 'Agile Dodge',
  standby: 'Ready'
};

const MAX_PARTICLES = 56;
const MAX_PROJECTILES = 85;
const STAR_COUNT = 44;

function readHighScore(): number {
  try {
    const keys = [
      'gestureDefenderHighScore',
      'gestureDefenderHighScoreLaptop',
      'gestureDefenderHighScorePhone'
    ];
    let best = 0;
    for (const k of keys) {
      const val = parseInt(localStorage.getItem(k) || '0', 10);
      if (Number.isFinite(val) && val > best) best = val;
    }
    return best;
  } catch {
    return 0;
  }
}

function readHighScoreName(): string {
  try {
    const name = (localStorage.getItem('gestureDefenderHighScoreName') || '').trim();
    return name.slice(0, 20);
  } catch {
    return '';
  }
}

function saveHighScore(val: number, name?: string) {
  try {
    localStorage.setItem('gestureDefenderHighScore', String(val));
    if (name !== undefined) {
      localStorage.setItem('gestureDefenderHighScoreName', name.trim().slice(0, 20));
    }
  } catch {
    // Ignore storage restrictions
  }
}

function formatTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const GameCanvas: React.FC<GameCanvasProps> = ({
  trackingResultRef,
  trackingStatus,
  statusMessage,
  cameraEnabled,
  handHud,
  gameStatus,
  setGameStatus,
  difficulty,
  setDifficulty,
  sensitivity,
  setSensitivity,
  startCamera,
  stopCamera,
  showCameraPreview,
  onToggleCameraPreview
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isNewHighScore, setIsNewHighScore] = useState<boolean>(false);
  const [gestureLaunchProgress, setGestureLaunchProgress] = useState<number>(0);
  const [highScoreName, setHighScoreName] = useState<string>(() => readHighScoreName());
  const [pendingHighScoreName, setPendingHighScoreName] = useState<number | null>(null);
  const [nameInput, setNameInput] = useState<string>('');

  const [stats, setStats] = useState<GameStats>(() => ({
    score: 0,
    highScore: readHighScore(),
    wave: 1,
    chapter: 1,
    enemiesDefeated: 0,
    bombsDetonated: 0,
    elapsedTime: 0
  }));

  const [hudState, setHudState] = useState<{
    shield: number;
    charge: number;
    weapon: WeaponMode;
    isCollecting: boolean;
    bossActive: boolean;
    bossName: string;
    bossHp: number;
    bossMaxHp: number;
  }>({
    shield: 100,
    charge: 45,
    weapon: 'standby',
    isCollecting: false,
    bossActive: false,
    bossName: '',
    bossHp: 0,
    bossMaxHp: 1
  });

  const [activeTransmission, setActiveTransmission] = useState<StoryChapter | null>(null);
  const transmissionTimerRef = useRef<number | null>(null);

  const gameStatusRef = useRef<GameStatus>(gameStatus);
  const difficultyRef = useRef<Difficulty>(difficulty);
  const soundEnabledRef = useRef<boolean>(soundEnabled);

  const scoreRef = useRef<number>(0);
  const highScoreRef = useRef<number>(readHighScore());
  const savedHighScoreRef = useRef<number>(highScoreRef.current);
  const waveRef = useRef<number>(1);
  const chapterRef = useRef<number>(1);
  const enemiesDefeatedRef = useRef<number>(0);
  const bombsDetonatedRef = useRef<number>(0);
  const elapsedTimeRef = useRef<number>(0);
  const bossActiveRef = useRef<boolean>(false);
  const spawnedBossChaptersRef = useRef<Set<number>>(new Set());
  const statsDirtyRef = useRef<boolean>(false);

  useEffect(() => {
    gameStatusRef.current = gameStatus;
  }, [gameStatus]);

  useEffect(() => {
    difficultyRef.current = difficulty;
  }, [difficulty]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const viewportRef = useRef<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720
  });

  const shipRef = useRef<SpaceShipState>({
    x: viewportRef.current.width * 0.5,
    y: viewportRef.current.height * 0.8,
    targetX: viewportRef.current.width * 0.5,
    targetY: viewportRef.current.height * 0.8,
    vx: 0,
    vy: 0,
    width: 52,
    height: 52,
    shield: 100,
    maxShield: 100,
    chargeEnergy: 45,
    isCollecting: false,
    leftRecoil: 0,
    rightRecoil: 0,
    hitFlash: 0,
    activeWeapon: 'standby'
  });

  const projectilesRef = useRef<Projectile[]>([]);
  const enemiesRef = useRef<Enemy[]>([]);
  const shockwavesRef = useRef<ShockwaveBlast[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const floatingTextsRef = useRef<FloatingText[]>([]);
  const starsRef = useRef<Star[]>([]);

  const screenShakeRef = useRef<number>(0);
  const blastFlashRef = useRef<number>(0);
  const novaWeaponTimerRef = useRef<number>(0);
  const lastPlasmaTimeRef = useRef<number>(0);
  const lastFistBlastTimeRef = useRef<number>(0);
  const spawnTimerRef = useRef<number>(0);
  const lastHudSyncRef = useRef<number>(0);
  const lastHandSeenMsRef = useRef<number>(0);
  const uidCounterRef = useRef<number>(0);
  const collectAnimPhaseRef = useRef<number>(0);

  const pointerRef = useRef<{
    x: number;
    y: number;
    active: boolean;
    firing: boolean;
    collecting: boolean;
    detonateQueued: boolean;
  }>({
    x: viewportRef.current.width * 0.5,
    y: viewportRef.current.height * 0.8,
    active: false,
    firing: false,
    collecting: false,
    detonateQueued: false
  });
  const keysRef = useRef<Set<string>>(new Set());

  const showTransmission = useCallback((chapter: StoryChapter) => {
    setActiveTransmission(chapter);
    if (transmissionTimerRef.current !== null) {
      window.clearTimeout(transmissionTimerRef.current);
    }
    transmissionTimerRef.current = window.setTimeout(() => {
      setActiveTransmission(null);
      transmissionTimerRef.current = null;
    }, 4800);
  }, []);

  useEffect(() => {
    return () => {
      if (transmissionTimerRef.current !== null) {
        window.clearTimeout(transmissionTimerRef.current);
      }
    };
  }, []);

  const ensureAudioInit = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctor) audioCtxRef.current = new Ctor();
      }
      if (audioCtxRef.current?.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable
    }
  }, []);

  const playSound = useCallback(
    (type: 'plasma' | 'hit' | 'nova' | 'damage' | 'boss' | 'shield' | 'victory') => {
      if (!soundEnabledRef.current) return;
      try {
        if (!audioCtxRef.current) {
          const Ctor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!Ctor) return;
          audioCtxRef.current = new Ctor();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'plasma') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(680, now);
          osc.frequency.exponentialRampToValueAtTime(210, now + 0.08);
          gain.gain.setValueAtTime(0.058, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
          osc.start(now);
          osc.stop(now + 0.08);
        } else if (type === 'hit') {
          osc.type = 'square';
          osc.frequency.setValueAtTime(200, now);
          osc.frequency.exponentialRampToValueAtTime(70, now + 0.07);
          gain.gain.setValueAtTime(0.048, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
          osc.start(now);
          osc.stop(now + 0.07);
        } else if (type === 'shield') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(520, now);
          osc.frequency.exponentialRampToValueAtTime(860, now + 0.09);
          gain.gain.setValueAtTime(0.045, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
          osc.start(now);
          osc.stop(now + 0.09);
        } else if (type === 'nova') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(170, now);
          osc.frequency.exponentialRampToValueAtTime(34, now + 0.48);
          gain.gain.setValueAtTime(0.16, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
          osc.start(now);
          osc.stop(now + 0.48);

          const sub = ctx.createOscillator();
          const subGain = ctx.createGain();
          sub.type = 'sine';
          sub.frequency.setValueAtTime(90, now);
          sub.frequency.exponentialRampToValueAtTime(26, now + 0.54);
          subGain.gain.setValueAtTime(0.2, now);
          subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
          sub.connect(subGain);
          subGain.connect(ctx.destination);
          sub.start(now);
          sub.stop(now + 0.54);
        } else if (type === 'damage') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(140, now);
          osc.frequency.linearRampToValueAtTime(60, now + 0.16);
          gain.gain.setValueAtTime(0.11, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
          osc.start(now);
          osc.stop(now + 0.16);
        } else if (type === 'boss') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(130, now);
          osc.frequency.linearRampToValueAtTime(82, now + 0.38);
          gain.gain.setValueAtTime(0.11, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
          osc.start(now);
          osc.stop(now + 0.38);
        } else if (type === 'victory') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(440, now);
          osc.frequency.setValueAtTime(554, now + 0.12);
          osc.frequency.setValueAtTime(659, now + 0.24);
          gain.gain.setValueAtTime(0.1, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
          osc.start(now);
          osc.stop(now + 0.46);
        }
      } catch {
        // Ignore audio errors
      }
    },
    []
  );

  const pushParticles = useCallback(
    (x: number, y: number, color: string, count: number, ringMaxRadius?: number) => {
      const list = particlesRef.current;
      if (ringMaxRadius) {
        if (list.length >= MAX_PARTICLES) list.shift();
        list.push({
          x,
          y,
          vx: 0,
          vy: 0,
          radius: 14,
          maxRadius: ringMaxRadius,
          color,
          alpha: 0.85,
          decay: 1.9,
          style: 'ring'
        });
      }
      for (let i = 0; i < count; i++) {
        if (list.length >= MAX_PARTICLES) list.shift();
        const angle = Math.random() * Math.PI * 2;
        const speed = 70 + Math.random() * 210;
        list.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: 1.8 + Math.random() * 2.4,
          color,
          alpha: 1,
          decay: 2.1 + Math.random() * 1.4,
          style: 'spark'
        });
      }
    },
    []
  );

  const pushFloatingText = useCallback((x: number, y: number, text: string, color: string, size = 15) => {
    const list = floatingTextsRef.current;
    if (list.length > 14) list.shift();
    list.push({ x, y, text, color, alpha: 1, vy: -48, size });
  }, []);

  const syncStatsSnapshot = useCallback(() => {
    statsDirtyRef.current = false;
    if (highScoreRef.current > savedHighScoreRef.current) {
      savedHighScoreRef.current = highScoreRef.current;
      saveHighScore(highScoreRef.current);
      setIsNewHighScore(true);
      setPendingHighScoreName(highScoreRef.current);
    }
    setStats({
      score: scoreRef.current,
      highScore: highScoreRef.current,
      wave: waveRef.current,
      chapter: chapterRef.current,
      enemiesDefeated: enemiesDefeatedRef.current,
      bombsDetonated: bombsDetonatedRef.current,
      elapsedTime: Math.floor(elapsedTimeRef.current)
    });
  }, []);

  const submitHighScoreName = useCallback(() => {
    if (pendingHighScoreName === null) return;
    const cleanName = nameInput.trim().slice(0, 20);
    if (!cleanName) return;

    saveHighScore(pendingHighScoreName, cleanName);
    setHighScoreName(cleanName);
    setNameInput('');
    setPendingHighScoreName(null);
  }, [nameInput, pendingHighScoreName]);

  const skipHighScoreName = useCallback(() => {
    if (pendingHighScoreName === null) return;
    saveHighScore(pendingHighScoreName, 'Anonymous');
    setHighScoreName('Anonymous');
    setNameInput('');
    setPendingHighScoreName(null);
  }, [pendingHighScoreName]);

  const restartGame = useCallback(() => {
    ensureAudioInit();
    const { width, height } = viewportRef.current;

    scoreRef.current = 0;
    waveRef.current = 1;
    chapterRef.current = 1;
    enemiesDefeatedRef.current = 0;
    bombsDetonatedRef.current = 0;
    elapsedTimeRef.current = 0;
    bossActiveRef.current = false;
    spawnedBossChaptersRef.current = new Set();
    statsDirtyRef.current = false;

    projectilesRef.current = [];
    enemiesRef.current = [];
    shockwavesRef.current = [];
    particlesRef.current = [];
    floatingTextsRef.current = [];
    screenShakeRef.current = 0;
    blastFlashRef.current = 0;
    novaWeaponTimerRef.current = 0;
    spawnTimerRef.current = 0.35;

    // Clear stale mouse position from clicking Start so ship never snaps back to the Start button on hand flicker
    pointerRef.current.active = false;
    pointerRef.current.firing = false;
    pointerRef.current.collecting = false;
    pointerRef.current.detonateQueued = false;

    shipRef.current = {
      x: width * 0.5,
      y: height * 0.8,
      targetX: width * 0.5,
      targetY: height * 0.8,
      vx: 0,
      vy: 0,
      width: 52,
      height: 52,
      shield: 100,
      maxShield: 100,
      chargeEnergy: 45,
      isCollecting: false,
      leftRecoil: 0,
      rightRecoil: 0,
      hitFlash: 0,
      activeWeapon: 'standby'
    };

    setIsNewHighScore(false);
    setGestureLaunchProgress(0);
    setHudState({
      shield: 100,
      charge: 45,
      weapon: 'standby',
      isCollecting: false,
      bossActive: false,
      bossName: '',
      bossHp: 0,
      bossMaxHp: 1
    });

    syncStatsSnapshot();
    setGameStatus('playing');
    showTransmission(STORY_CHAPTERS[0]);
  }, [ensureAudioInit, setGameStatus, showTransmission, syncStatsSnapshot]);

  const toggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Fullscreen restricted
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const initStars = (w: number, h: number) => {
      const stars: Star[] = [];
      for (let i = 0; i < STAR_COUNT; i++) {
        const layer = i % 3;
        stars.push({
          x: Math.random() * w,
          y: Math.random() * h,
          speed: layer === 0 ? 22 : layer === 1 ? 52 : 95,
          size: layer === 0 ? 1.1 : layer === 1 ? 1.6 : 2.1,
          alpha: layer === 0 ? 0.25 : layer === 1 ? 0.5 : 0.78
        });
      }
      starsRef.current = stars;
    };

    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      viewportRef.current = { width: w, height: h };

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      if (starsRef.current.length === 0) initStars(w, h);
      shipRef.current.x = clamp(shipRef.current.x, 40, w - 40);
      shipRef.current.y = clamp(shipRef.current.y, 80, h - 48);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (gameStatusRef.current === 'playing') setGameStatus('paused');
        else if (gameStatusRef.current === 'paused') setGameStatus('playing');
      }
      if (e.code === 'Space' && gameStatusRef.current === 'playing') {
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [setGameStatus]);

  // === MAIN 60FPS LIGHTWEIGHT ENGINE ===
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let launchHoldSeconds = 0;

    const fireProjectile = (proj: Omit<Projectile, 'id'>) => {
      if (projectilesRef.current.length >= MAX_PROJECTILES) return;
      projectilesRef.current.push({ ...proj, id: `p_${++uidCounterRef.current}` });
    };

    const handleEnemyKilled = (enemy: Enemy, fromShockwave = false) => {
      scoreRef.current += enemy.points;
      enemiesDefeatedRef.current += 1;
      statsDirtyRef.current = true;
      shipRef.current.chargeEnergy = Math.min(100, shipRef.current.chargeEnergy + (enemy.isBoss ? 35 : fromShockwave ? 0 : 5));
      pushParticles(enemy.x, enemy.y, enemy.color, enemy.isBoss ? 16 : fromShockwave ? 5 : 7, enemy.isBoss ? 86 : 30);
      pushFloatingText(enemy.x, enemy.y - 10, `+${enemy.points}`, enemy.color, enemy.isBoss ? 18 : 13);

      if (scoreRef.current > highScoreRef.current) {
        highScoreRef.current = scoreRef.current;
      }

      if (enemy.isBoss) {
        bossActiveRef.current = false;
        screenShakeRef.current = 10;
        playSound('victory');

        if (enemy.type === 'sovereign') {
          syncStatsSnapshot();
          setGameStatus('victory');
          return;
        }
      }

      const targetWave = Math.floor(scoreRef.current / 650) + 1;
      if (targetWave > waveRef.current) {
        waveRef.current = targetWave;
        const newCh = getChapterForWave(targetWave);
        if (newCh.chapter > chapterRef.current) {
          chapterRef.current = newCh.chapter;
          showTransmission(newCh);
        } else {
          pushFloatingText(viewportRef.current.width * 0.5, viewportRef.current.height * 0.32, `Wave ${targetWave}`, '#38bdf8', 22);
        }
      }
    };

    // Smooth, zero-glitch expanding physical ShockwaveBlast on Closed Fist
    const triggerHyperBomb = (x: number, y: number) => {
      const now = performance.now();
      if (now - lastFistBlastTimeRef.current < 480) return;

      const ship = shipRef.current;
      if (ship.chargeEnergy < 35) return;

      lastFistBlastTimeRef.current = now;
      const fullPower = ship.chargeEnergy >= 90;
      const powerRatio = clamp(ship.chargeEnergy / 100, 0.35, 1);
      ship.chargeEnergy = 0;
      bombsDetonatedRef.current += 1;
      statsDirtyRef.current = true;
      novaWeaponTimerRef.current = 0.45;

      screenShakeRef.current = fullPower ? 10 : 6.5;
      blastFlashRef.current = fullPower ? 0.18 : 0.11;
      playSound('nova');

      const { width, height } = viewportRef.current;
      const maxRadius = fullPower
        ? Math.hypot(width, height) * 0.96
        : Math.max(width, height) * (0.34 + powerRatio * 0.38);

      shockwavesRef.current.push({
        x,
        y,
        radius: 26,
        maxRadius,
        speed: fullPower ? 1240 : 1000,
        alpha: 1,
        damageBoss: fullPower ? 260 : Math.round(115 + powerRatio * 105),
        color: fullPower ? '#fbbf24' : '#fb7185',
        hitEnemyIds: new Set<string>()
      });

      pushParticles(x, y, fullPower ? '#fbbf24' : '#fb7185', fullPower ? 16 : 10);
      pushFloatingText(
        x,
        y - 38,
        fullPower ? 'HYPER-BOMB BOOM!' : 'SHOCKWAVE BLAST!',
        fullPower ? '#fbbf24' : '#fda4af',
        fullPower ? 21 : 17
      );
    };

    const spawnEnemy = (w: number) => {
      const wave = waveRef.current;
      const diffMult = difficultyRef.current === 'easy' ? 0.8 : difficultyRef.current === 'hard' ? 1.25 : 1;
      const id = `e_${++uidCounterRef.current}`;
      const margin = 52;
      const x = margin + Math.random() * Math.max(60, w - margin * 2);

      const shouldSpawnCarrier =
        !bossActiveRef.current && wave >= 5 && wave < 9 && !spawnedBossChaptersRef.current.has(3);
      const shouldSpawnSovereign =
        !bossActiveRef.current && wave >= 9 && !spawnedBossChaptersRef.current.has(5);

      if (shouldSpawnSovereign) {
        bossActiveRef.current = true;
        spawnedBossChaptersRef.current.add(5);
        playSound('boss');
        const hp = Math.round(920 * diffMult);
        enemiesRef.current.push({
          id,
          x: w * 0.5,
          y: -70,
          vx: 88,
          vy: 42,
          width: 148,
          height: 82,
          type: 'sovereign',
          health: hp,
          maxHealth: hp,
          points: 2500,
          color: '#fb7185',
          shootCooldown: 1.4,
          speed: 95,
          phaseTimer: 0,
          hitFlash: 0,
          isBoss: true,
          bossTitle: 'Dreadnought Sovereign'
        });
        return;
      }

      if (shouldSpawnCarrier) {
        bossActiveRef.current = true;
        spawnedBossChaptersRef.current.add(3);
        playSound('boss');
        const hp = Math.round((460 + wave * 42) * diffMult);
        enemiesRef.current.push({
          id,
          x: w * 0.5,
          y: -64,
          vx: 78,
          vy: 44,
          width: 124,
          height: 70,
          type: 'carrier',
          health: hp,
          maxHealth: hp,
          points: 1200,
          color: '#a855f7',
          shootCooldown: 1.5,
          speed: 85,
          phaseTimer: 0,
          hitFlash: 0,
          isBoss: true,
          bossTitle: 'Vespera Vanguard Carrier'
        });
        return;
      }

      const roll = Math.random();
      if (wave >= 4 && roll < 0.24) {
        const hp = Math.round((24 + wave * 3) * diffMult);
        enemiesRef.current.push({
          id,
          x,
          y: -30,
          vx: (Math.random() - 0.5) * 120,
          vy: (150 + wave * 10) * diffMult,
          width: 36,
          height: 36,
          type: 'interceptor',
          health: hp,
          maxHealth: hp,
          points: 140,
          color: '#fb7185',
          shootCooldown: 1.9,
          speed: 175 * diffMult,
          phaseTimer: Math.random() * 6,
          hitFlash: 0
        });
      } else if (wave >= 2 && roll < 0.5) {
        const hp = Math.round((56 + wave * 8) * diffMult);
        enemiesRef.current.push({
          id,
          x,
          y: -40,
          vx: (Math.random() - 0.5) * 35,
          vy: (68 + wave * 4) * diffMult,
          width: 52,
          height: 46,
          type: 'brute',
          health: hp,
          maxHealth: hp,
          points: 200,
          color: '#f59e0b',
          shootCooldown: 2.1,
          speed: 75 * diffMult,
          phaseTimer: Math.random() * 6,
          hitFlash: 0
        });
      } else if (roll < 0.78) {
        const hp = Math.round((30 + wave * 4) * diffMult);
        enemiesRef.current.push({
          id,
          x,
          y: -32,
          vx: 0,
          vy: (96 + wave * 7) * diffMult,
          width: 42,
          height: 38,
          type: 'raider',
          health: hp,
          maxHealth: hp,
          points: 110,
          color: '#a855f7',
          shootCooldown: 2.2,
          speed: 105 * diffMult,
          phaseTimer: Math.random() * 6,
          hitFlash: 0
        });
      } else {
        const hp = Math.round((20 + wave * 3) * diffMult);
        enemiesRef.current.push({
          id,
          x,
          y: -28,
          vx: (Math.random() - 0.5) * 45,
          vy: (110 + wave * 7) * diffMult,
          width: 34,
          height: 32,
          type: 'scout',
          health: hp,
          maxHealth: hp,
          points: 80,
          color: '#38bdf8',
          shootCooldown: 2.8,
          speed: 115 * diffMult,
          phaseTimer: Math.random() * 6,
          hitFlash: 0
        });
      }
    };

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      collectAnimPhaseRef.current += dt * 4.4;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const { width: w, height: h } = viewportRef.current;
      const status = gameStatusRef.current;
      const frame = trackingResultRef.current;

      // Hands-free launch on Title screen: hold Index Up or Open Palm for ~0.72s
      if (status === 'title') {
        const g = frame?.primaryHand?.gesture ?? GestureType.NONE;
        const holdingLaunch = g === GestureType.INDEX_UP || g === GestureType.OPEN_PALM;

        if (holdingLaunch) {
          launchHoldSeconds += dt;
          const pct = clamp(launchHoldSeconds / 0.72, 0, 1);
          setGestureLaunchProgress(pct);
          if (pct >= 1) {
            launchHoldSeconds = 0;
            restartGame();
          }
        } else if (launchHoldSeconds > 0) {
          launchHoldSeconds = Math.max(0, launchHoldSeconds - dt * 2.5);
          setGestureLaunchProgress(clamp(launchHoldSeconds / 0.72, 0, 1));
        }
      } else {
        launchHoldSeconds = 0;
      }

      for (const s of starsRef.current) {
        s.y += s.speed * dt;
        if (s.y > h + 4) {
          s.y = -4;
          s.x = Math.random() * w;
        }
      }

      if (status === 'playing') {
        elapsedTimeRef.current += dt;
        const ship = shipRef.current;
        const keys = keysRef.current;

        ship.leftRecoil = Math.max(0, ship.leftRecoil - dt * 6);
        ship.rightRecoil = Math.max(0, ship.rightRecoil - dt * 6);
        ship.hitFlash = Math.max(0, ship.hitFlash - dt * 3.5);
        screenShakeRef.current = Math.max(0, screenShakeRef.current - dt * 26);
        blastFlashRef.current = Math.max(0, blastFlashRef.current - dt * 0.9);
        novaWeaponTimerRef.current = Math.max(0, novaWeaponTimerRef.current - dt);

        let fireTwinCannons = false;
        let wantCollect = false;
        let wantFistBlast = false;
        let agileDodge = false;

        if (frame && frame.controlPoint) {
          lastHandSeenMsRef.current = now;
          pointerRef.current.active = false;
          ship.targetX = clamp(frame.controlPoint.x * w, 38, w - 38);
          ship.targetY = clamp(frame.controlPoint.y * h, h * 0.24, h - 46);

          // Unified 1-Hand Controls across Phone & Laptop (extra hands auto-ignored)
          const g = frame.primaryHand?.gesture ?? GestureType.NONE;
          if (g === GestureType.INDEX_UP) {
            fireTwinCannons = true;
          } else if (g === GestureType.OPEN_PALM) {
            wantCollect = true;
          } else if (g === GestureType.CLOSED_FIST) {
            wantFistBlast = true;
          } else if (g === GestureType.INDEX_DOWN) {
            agileDodge = true;
          }
        } else {
          // Seamless Keyboard / Mouse / Touch fallback
          const moveSpeed = 480;
          let kx = 0;
          let ky = 0;
          if (keys.has('ArrowLeft') || keys.has('KeyA')) kx -= 1;
          if (keys.has('ArrowRight') || keys.has('KeyD')) kx += 1;
          if (keys.has('ArrowUp') || keys.has('KeyW')) ky -= 1;
          if (keys.has('ArrowDown') || keys.has('KeyS')) ky += 1;

          if (kx !== 0 || ky !== 0) {
            pointerRef.current.active = false;
            ship.targetX = clamp(ship.targetX + kx * moveSpeed * dt, 38, w - 38);
            ship.targetY = clamp(ship.targetY + ky * moveSpeed * dt, h * 0.24, h - 46);
          } else if (pointerRef.current.active && now - lastHandSeenMsRef.current > 900) {
            // Only fall back to mouse/touch if no hand has been seen for >900ms (never snap back during shadow flicker)
            ship.targetX = clamp(pointerRef.current.x, 38, w - 38);
            ship.targetY = clamp(pointerRef.current.y, h * 0.24, h - 46);
          }

          if (keys.has('ShiftLeft') || keys.has('ShiftRight') || pointerRef.current.collecting) {
            wantCollect = true;
          }
          if (keys.has('KeyE') || pointerRef.current.detonateQueued) {
            wantFistBlast = true;
            pointerRef.current.detonateQueued = false;
          }
          if (keys.has('Space') || pointerRef.current.firing) {
            fireTwinCannons = true;
          }
        }

        ship.isCollecting = wantCollect;

        // Smooth, teleport-proof ship motion with velocity ceiling (preserves approved sensitivity)
        const followRate = agileDodge ? 0.36 : wantCollect ? 0.24 : 0.3;
        const alpha = 1 - Math.pow(1 - followRate, dt * 60);
        const maxStep = 1050 * dt;
        const prevX = ship.x;
        const prevY = ship.y;
        const moveX = clamp((ship.targetX - ship.x) * alpha, -maxStep, maxStep);
        const moveY = clamp((ship.targetY - ship.y) * alpha, -maxStep, maxStep);
        ship.x += moveX;
        ship.y += moveY;
        ship.vx = (ship.x - prevX) / Math.max(dt, 0.001);
        ship.vy = (ship.y - prevY) / Math.max(dt, 0.001);

        // Energy collection with Open Palm (fast visual collection + slow passive regen)
        if (wantCollect) {
          ship.chargeEnergy = Math.min(100, ship.chargeEnergy + dt * 42);
        } else {
          ship.chargeEnergy = Math.min(100, ship.chargeEnergy + dt * 4.5);
        }

        // Execute Active Weapon / Gesture Action
        if (wantFistBlast && ship.chargeEnergy >= 35) {
          triggerHyperBomb(ship.x, ship.y);
          ship.activeWeapon = 'nova';
        } else {
          if (fireTwinCannons && now - lastPlasmaTimeRef.current >= 145) {
            lastPlasmaTimeRef.current = now;
            ship.leftRecoil = 1;
            ship.rightRecoil = 1;
            fireProjectile({
              x: ship.x - 17,
              y: ship.y - 24,
              vx: 0,
              vy: -790,
              radius: 4.5,
              damage: 18,
              color: '#38bdf8',
              isPlayer: true,
              kind: 'plasma',
              life: 1.5
            });
            fireProjectile({
              x: ship.x + 17,
              y: ship.y - 24,
              vx: 0,
              vy: -790,
              radius: 4.5,
              damage: 18,
              color: '#38bdf8',
              isPlayer: true,
              kind: 'plasma',
              life: 1.5
            });
            playSound('plasma');
          }

          if (novaWeaponTimerRef.current > 0) ship.activeWeapon = 'nova';
          else if (wantCollect) ship.activeWeapon = 'collecting';
          else if (fireTwinCannons) ship.activeWeapon = 'twin';
          else if (agileDodge) ship.activeWeapon = 'dodge';
          else ship.activeWeapon = 'standby';
        }

        // Update Expanding Physical Shockwave Blasts (silky-smooth sweep, batched stats sync!)
        for (let sIdx = shockwavesRef.current.length - 1; sIdx >= 0; sIdx--) {
          const sw = shockwavesRef.current[sIdx];
          sw.radius += sw.speed * dt;
          const progress = clamp(sw.radius / sw.maxRadius, 0, 1);
          sw.alpha = Math.max(0, 1 - Math.pow(progress, 1.5));

          // Vaporize enemy bullets touched by the expanding shockwave
          for (let pIdx = projectilesRef.current.length - 1; pIdx >= 0; pIdx--) {
            const p = projectilesRef.current[pIdx];
            if (!p.isPlayer && Math.hypot(p.x - sw.x, p.y - sw.y) <= sw.radius + 16) {
              pushParticles(p.x, p.y, sw.color, 1);
              projectilesRef.current.splice(pIdx, 1);
            }
          }

          // Blast enemies physically as the expanding wave sweeps over them
          for (let eIdx = enemiesRef.current.length - 1; eIdx >= 0; eIdx--) {
            const e = enemiesRef.current[eIdx];
            if (sw.hitEnemyIds.has(e.id)) continue;
            const dist = Math.hypot(e.x - sw.x, e.y - sw.y);
            if (dist <= sw.radius + e.width * 0.42) {
              sw.hitEnemyIds.add(e.id);
              const dmg = e.isBoss ? sw.damageBoss : 999;
              e.health -= dmg;
              e.hitFlash = 1;
              if (e.health <= 0) {
                enemiesRef.current.splice(eIdx, 1);
                handleEnemyKilled(e, true);
              } else {
                pushParticles(e.x, e.y, sw.color, 6);
              }
            }
          }

          if (sw.radius >= sw.maxRadius || sw.alpha <= 0.02) {
            shockwavesRef.current.splice(sIdx, 1);
          }
        }

        // Enemy Spawning
        spawnTimerRef.current -= dt;
        const maxEnemies = bossActiveRef.current ? 4 : Math.min(11, 5 + waveRef.current);
        if (spawnTimerRef.current <= 0 && enemiesRef.current.length < maxEnemies) {
          spawnEnemy(w);
          const baseCooldown = Math.max(0.45, 1.35 - waveRef.current * 0.08);
          const diffFactor = difficultyRef.current === 'easy' ? 1.25 : difficultyRef.current === 'hard' ? 0.78 : 1;
          spawnTimerRef.current = baseCooldown * diffFactor;
        }

        // Update Projectiles
        for (let i = projectilesRef.current.length - 1; i >= 0; i--) {
          const p = projectilesRef.current[i];
          p.life -= dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          if (p.life <= 0 || p.y < -40 || p.y > h + 40 || p.x < -40 || p.x > w + 40) {
            projectilesRef.current.splice(i, 1);
            continue;
          }

          if (p.isPlayer) {
            let consumed = false;
            for (let j = enemiesRef.current.length - 1; j >= 0; j--) {
              const e = enemiesRef.current[j];
              if (
                Math.abs(p.x - e.x) < e.width * 0.5 + p.radius &&
                Math.abs(p.y - e.y) < e.height * 0.5 + p.radius
              ) {
                e.health -= p.damage;
                e.hitFlash = 1;
                pushParticles(p.x, p.y, p.color, 3);
                playSound('hit');

                if (e.health <= 0) {
                  enemiesRef.current.splice(j, 1);
                  handleEnemyKilled(e);
                }
                consumed = true;
                break;
              }
            }
            if (consumed) projectilesRef.current.splice(i, 1);
          } else {
            const dist = Math.hypot(p.x - ship.x, p.y - ship.y);
            if (ship.isCollecting && dist < 46 + p.radius) {
              projectilesRef.current.splice(i, 1);
              ship.chargeEnergy = Math.min(100, ship.chargeEnergy + 10);
              pushParticles(p.x, p.y, '#fb7185', 4);
              playSound('shield');
              continue;
            }
            if (dist < 24 + p.radius) {
              projectilesRef.current.splice(i, 1);
              ship.shield = Math.max(0, ship.shield - p.damage);
              ship.hitFlash = 1;
              screenShakeRef.current = 7;
              pushParticles(ship.x, ship.y, '#fb7185', 6);
              playSound('damage');
              if (ship.shield <= 0) {
                syncStatsSnapshot();
                setGameStatus('gameover');
              }
            }
          }
        }

        // Update Enemies
        for (let i = enemiesRef.current.length - 1; i >= 0; i--) {
          const e = enemiesRef.current[i];
          e.phaseTimer += dt;
          e.hitFlash = Math.max(0, e.hitFlash - dt * 5);

          if (e.isBoss) {
            const targetY = Math.min(135, h * 0.2);
            if (e.y < targetY) e.y += e.vy * dt;
            e.x += e.vx * dt;
            if (e.x < e.width * 0.55 || e.x > w - e.width * 0.55) {
              e.vx *= -1;
              e.x = clamp(e.x, e.width * 0.55, w - e.width * 0.55);
            }
          } else {
            if (e.type === 'raider') {
              e.x += Math.sin(e.phaseTimer * 3.2) * 115 * dt;
            } else if (e.type === 'interceptor') {
              const dx = ship.x - e.x;
              e.vx = lerp(e.vx, clamp(dx * 1.4, -170, 170), dt * 2.2);
              e.x += e.vx * dt;
            } else {
              e.x += e.vx * dt;
            }
            e.y += e.vy * dt;
            if (e.x < 28 || e.x > w - 28) e.vx *= -1;
          }

          e.shootCooldown -= dt;
          if (e.shootCooldown <= 0 && e.y > 24 && e.y < h * 0.72) {
            if (e.isBoss) {
              const volley = e.type === 'sovereign' ? [-0.35, -0.16, 0, 0.16, 0.35] : [-0.25, 0, 0.25];
              for (const ang of volley) {
                fireProjectile({
                  x: e.x,
                  y: e.y + e.height * 0.45,
                  vx: Math.sin(ang) * 280,
                  vy: Math.cos(ang) * 280,
                  radius: 5.5,
                  damage: 14,
                  color: '#fb7185',
                  isPlayer: false,
                  kind: 'enemy',
                  life: 3.5
                });
              }
              e.shootCooldown = e.type === 'sovereign' ? 1.25 : 1.55;
            } else {
              const dx = ship.x - e.x;
              const dy = ship.y - e.y;
              const d = Math.max(1, Math.hypot(dx, dy));
              fireProjectile({
                x: e.x,
                y: e.y + e.height * 0.4,
                vx: (dx / d) * 230,
                vy: (dy / d) * 230,
                radius: 4.5,
                damage: 11,
                color: '#fb7185',
                isPlayer: false,
                kind: 'enemy',
                life: 3.2
              });
              e.shootCooldown = Math.max(1.4, 2.7 - waveRef.current * 0.08);
            }
          }

          if (
            Math.abs(e.x - ship.x) < (e.width + ship.width) * 0.38 &&
            Math.abs(e.y - ship.y) < (e.height + ship.height) * 0.38
          ) {
            const dmg = ship.isCollecting ? 8 : 20;
            ship.shield = Math.max(0, ship.shield - dmg);
            ship.hitFlash = 1;
            screenShakeRef.current = 8;
            playSound('damage');
            if (!e.isBoss) {
              pushParticles(e.x, e.y, e.color, 7);
              enemiesRef.current.splice(i, 1);
            }
            if (ship.shield <= 0) {
              syncStatsSnapshot();
              setGameStatus('gameover');
            }
            continue;
          }

          if (!e.isBoss && e.y > h + 50) {
            enemiesRef.current.splice(i, 1);
          }
        }

        // Update Particles & Floating Texts
        for (let i = particlesRef.current.length - 1; i >= 0; i--) {
          const pt = particlesRef.current[i];
          if (pt.style === 'ring') {
            pt.radius += ((pt.maxRadius ?? 100) - pt.radius) * Math.min(1, dt * 8);
            pt.alpha -= pt.decay * dt;
          } else {
            pt.x += pt.vx * dt;
            pt.y += pt.vy * dt;
            pt.alpha -= pt.decay * dt;
          }
          if (pt.alpha <= 0) particlesRef.current.splice(i, 1);
        }

        for (let i = floatingTextsRef.current.length - 1; i >= 0; i--) {
          const ft = floatingTextsRef.current[i];
          ft.y += ft.vy * dt;
          ft.alpha -= dt * 1.1;
          if (ft.alpha <= 0) floatingTextsRef.current.splice(i, 1);
        }

        // Batched ~10Hz HUD + Stats sync (zero frame stutter during big shockwave multi-kills!)
        if (now - lastHudSyncRef.current >= 95) {
          lastHudSyncRef.current = now;
          const boss = enemiesRef.current.find(e => e.isBoss);
          setHudState({
            shield: Math.round(ship.shield),
            charge: Math.round(ship.chargeEnergy),
            weapon: ship.activeWeapon,
            isCollecting: ship.isCollecting,
            bossActive: Boolean(boss),
            bossName: boss?.bossTitle ?? '',
            bossHp: Math.max(0, Math.round(boss?.health ?? 0)),
            bossMaxHp: boss?.maxHealth ?? 1
          });
          if (statsDirtyRef.current) {
            syncStatsSnapshot();
          }
        }
      }

      // === RENDER 60FPS CANVAS (Zero shadowBlur, Zero per-frame shockwave gradient stutter) ===
      if (ctx) {
        ctx.save();
        if (screenShakeRef.current > 0.3) {
          const mag = screenShakeRef.current;
          ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
        }

        ctx.fillStyle = '#060913';
        ctx.fillRect(0, 0, w, h);

        const chapterObj = STORY_CHAPTERS[clamp(chapterRef.current - 1, 0, STORY_CHAPTERS.length - 1)];
        const ambientGrad = ctx.createRadialGradient(w * 0.5, h * 0.22, 40, w * 0.5, h * 0.35, Math.max(w, h) * 0.72);
        ambientGrad.addColorStop(0, chapterObj.bgTint);
        ambientGrad.addColorStop(1, 'rgba(6, 9, 19, 0)');
        ctx.fillStyle = ambientGrad;
        ctx.fillRect(0, 0, w, h);

        for (const s of starsRef.current) {
          ctx.fillStyle = `rgba(226, 232, 240, ${s.alpha})`;
          ctx.fillRect(s.x, s.y, s.size, s.size);
        }

        if (status !== 'title' && status !== 'instructions') {
          const ship = shipRef.current;

          // Subtle smooth screen pulse on detonation
          if (blastFlashRef.current > 0.005) {
            ctx.fillStyle = `rgba(251, 191, 36, ${blastFlashRef.current})`;
            ctx.fillRect(0, 0, w, h);
          }

          // Smooth, ultra-fast Multi-Ring Expanding Shockwave Blast Waves
          for (const sw of shockwavesRef.current) {
            const a = clamp(sw.alpha, 0, 1);
            ctx.save();

            // Soft translucent trailing aura band (pure stroke, zero heavy gradient allocation)
            ctx.globalAlpha = a * 0.22;
            ctx.strokeStyle = sw.color;
            ctx.lineWidth = 34;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, Math.max(4, sw.radius - 14), 0, Math.PI * 2);
            ctx.stroke();

            // Main blazing wave front
            ctx.globalAlpha = a * 0.92;
            ctx.strokeStyle = sw.color;
            ctx.lineWidth = 7;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
            ctx.stroke();

            // Crisp white leading edge
            ctx.globalAlpha = a;
            ctx.strokeStyle = '#fffbeb';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, sw.radius + 2, 0, Math.PI * 2);
            ctx.stroke();

            // Trailing cyan echo ring
            if (sw.radius > 44) {
              ctx.globalAlpha = a * 0.55;
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.arc(sw.x, sw.y, sw.radius - 32, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.restore();
          }

          // Projectiles
          for (const p of projectilesRef.current) {
            ctx.fillStyle = p.color;
            ctx.beginPath();
            if (p.kind === 'plasma') {
              ctx.roundRect(p.x - p.radius * 0.55, p.y - p.radius * 2.2, p.radius * 1.1, p.radius * 4.4, 3);
              ctx.fill();
            } else {
              ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Enemies
          for (const e of enemiesRef.current) {
            ctx.save();
            ctx.translate(e.x, e.y);
            const fill = e.hitFlash > 0.2 ? '#ffffff' : e.color;

            if (e.isBoss) {
              ctx.fillStyle = '#0f172a';
              ctx.strokeStyle = fill;
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.moveTo(0, e.height * 0.5);
              ctx.lineTo(e.width * 0.5, 0);
              ctx.lineTo(e.width * 0.36, -e.height * 0.48);
              ctx.lineTo(-e.width * 0.36, -e.height * 0.48);
              ctx.lineTo(-e.width * 0.5, 0);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = fill;
              ctx.beginPath();
              ctx.arc(0, 0, 14, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.fillStyle = '#0f172a';
              ctx.strokeStyle = fill;
              ctx.lineWidth = 2;
              ctx.beginPath();
              if (e.type === 'brute') {
                ctx.roundRect(-e.width * 0.46, -e.height * 0.44, e.width * 0.92, e.height * 0.88, 7);
              } else {
                ctx.moveTo(0, e.height * 0.5);
                ctx.lineTo(e.width * 0.5, -e.height * 0.35);
                ctx.lineTo(0, -e.height * 0.12);
                ctx.lineTo(-e.width * 0.5, -e.height * 0.35);
                ctx.closePath();
              }
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = fill;
              ctx.beginPath();
              ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
              ctx.fill();
            }

            if (!e.isBoss && e.health < e.maxHealth) {
              const barW = e.width * 0.78;
              ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
              ctx.fillRect(-barW * 0.5, -e.height * 0.65, barW, 3.5);
              ctx.fillStyle = e.color;
              ctx.fillRect(-barW * 0.5, -e.height * 0.65, barW * clamp(e.health / e.maxHealth, 0, 1), 3.5);
            }
            ctx.restore();
          }

          // Player Starfighter
          ctx.save();
          ctx.translate(ship.x, ship.y);
          const tilt = clamp(ship.vx * 0.0005, -0.22, 0.22);
          ctx.rotate(tilt);

          // Open Palm Energy Collection Vortex (10 inward-converging plasma streaks + pulsing ring)
          if (ship.isCollecting) {
            const phase = collectAnimPhaseRef.current;
            const pulse = 44 + Math.sin(phase * 2.2) * 4;
            const chargedColor = ship.chargeEnergy >= 90 ? '#fbbf24' : '#fb7185';

            ctx.beginPath();
            ctx.arc(0, 0, pulse, 0, Math.PI * 2);
            ctx.fillStyle = ship.chargeEnergy >= 90 ? 'rgba(251, 191, 36, 0.14)' : 'rgba(251, 113, 133, 0.12)';
            ctx.fill();
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = chargedColor;
            ctx.stroke();

            ctx.lineCap = 'round';
            for (let k = 0; k < 10; k++) {
              const ang = (k / 10) * Math.PI * 2 + phase * 0.55;
              const t = (phase * 0.75 + k * 0.13) % 1;
              const rOuter = (1 - t) * 86 + 24;
              const rInner = Math.max(14, rOuter - 20);

              ctx.strokeStyle = ship.chargeEnergy >= 90 ? '#fde68a' : '#fda4af';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(Math.cos(ang) * rOuter, Math.sin(ang) * rOuter);
              ctx.lineTo(Math.cos(ang) * rInner, Math.sin(ang) * rInner);
              ctx.stroke();

              ctx.fillStyle = chargedColor;
              ctx.beginPath();
              ctx.arc(Math.cos(ang) * rInner, Math.sin(ang) * rInner, 2.4, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Charge Progress Ring around ship
          if (ship.chargeEnergy >= 35) {
            ctx.beginPath();
            ctx.arc(0, 0, 35, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (ship.chargeEnergy / 100));
            ctx.strokeStyle = ship.chargeEnergy >= 90 ? '#fbbf24' : 'rgba(251, 113, 133, 0.8)';
            ctx.lineWidth = ship.chargeEnergy >= 90 ? 3.2 : 2;
            ctx.stroke();
          }

          // Twin Wing Cannons
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(-19.5, -16 + ship.leftRecoil * 5, 5, 16);
          ctx.fillRect(14.5, -16 + ship.rightRecoil * 5, 5, 16);

          // Engine flame
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.moveTo(-8, 16);
          ctx.lineTo(8, 16);
          ctx.lineTo(0, 26 + Math.random() * 6);
          ctx.closePath();
          ctx.fill();

          // Fighter hull
          ctx.fillStyle = ship.hitFlash > 0.2 ? '#fb7185' : '#0f172a';
          ctx.strokeStyle = ship.hitFlash > 0.2 ? '#ffffff' : '#e2e8f0';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -26);
          ctx.lineTo(24, 16);
          ctx.lineTo(8, 12);
          ctx.lineTo(0, 18);
          ctx.lineTo(-8, 12);
          ctx.lineTo(-24, 16);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Cockpit
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.ellipse(0, -4, 4.5, 9, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          // Un-rotated ready prompt right above ship when collecting at high charge
          if (ship.isCollecting && ship.chargeEnergy >= 90) {
            ctx.save();
            ctx.font = '700 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#fbbf24';
            ctx.fillText('100% · CLOSE FIST!', ship.x, ship.y - 52);
            ctx.restore();
          }

          // Particles
          for (const pt of particlesRef.current) {
            ctx.save();
            ctx.globalAlpha = clamp(pt.alpha, 0, 1);
            if (pt.style === 'ring') {
              ctx.strokeStyle = pt.color;
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
              ctx.stroke();
            } else {
              ctx.fillStyle = pt.color;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          ctx.textAlign = 'center';
          for (const ft of floatingTextsRef.current) {
            ctx.save();
            ctx.globalAlpha = clamp(ft.alpha, 0, 1);
            ctx.font = `700 ${ft.size}px "Outfit", sans-serif`;
            ctx.fillStyle = ft.color;
            ctx.fillText(ft.text, ft.x, ft.y);
            ctx.restore();
          }
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playSound, pushFloatingText, pushParticles, restartGame, setGameStatus, showTransmission, syncStatsSnapshot, trackingResultRef]);

  const activeChapter = STORY_CHAPTERS[clamp(stats.chapter - 1, 0, STORY_CHAPTERS.length - 1)];

  return (
    <div
      className="relative w-full h-full select-none overflow-hidden touch-none"
      onPointerMove={e => {
        if (gameStatusRef.current !== 'playing') return;
        pointerRef.current.x = e.clientX;
        pointerRef.current.y = e.clientY;
        if (performance.now() - lastHandSeenMsRef.current > 900) {
          pointerRef.current.active = true;
        }
        if (e.pointerType === 'touch') {
          pointerRef.current.active = true;
          pointerRef.current.firing = true;
        }
      }}
      onPointerDown={e => {
        ensureAudioInit();
        if (gameStatusRef.current !== 'playing') return;
        pointerRef.current.x = e.clientX;
        pointerRef.current.y = e.clientY;
        if (e.pointerType === 'touch' || performance.now() - lastHandSeenMsRef.current > 900) {
          pointerRef.current.active = true;
        }
        if (e.button === 2) {
          pointerRef.current.collecting = true;
        } else {
          pointerRef.current.firing = true;
        }
      }}
      onPointerUp={e => {
        if (e.button === 2) {
          pointerRef.current.collecting = false;
          pointerRef.current.detonateQueued = true;
        } else {
          pointerRef.current.firing = false;
        }
      }}
      onContextMenu={e => e.preventDefault()}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* === TOP-RIGHT UTILITY BAR === */}
      <div className="fixed top-3.5 right-3.5 z-20 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => (cameraEnabled ? stopCamera() : startCamera())}
          className="h-9 px-2.5 rounded-lg bg-slate-950/75 hover:bg-slate-900 border border-white/10 text-slate-200 text-xs font-medium flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap"
          title={cameraEnabled ? 'Pause background camera' : 'Enable background camera'}
        >
          {cameraEnabled ? <Camera className="w-3.5 h-3.5 text-sky-400" /> : <CameraOff className="w-3.5 h-3.5 text-slate-400" />}
          <span className="hidden sm:inline">{cameraEnabled ? 'Camera On' : 'Camera Off'}</span>
        </button>

        {cameraEnabled && (
          <button
            type="button"
            onClick={onToggleCameraPreview}
            className="w-9 h-9 rounded-lg bg-slate-950/75 hover:bg-slate-900 border border-white/10 text-slate-200 flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
            title={showCameraPreview ? 'Hide camera preview' : 'Show camera preview'}
            aria-label="Toggle camera preview"
          >
            {showCameraPreview ? <EyeOff className="w-4 h-4 text-sky-400" /> : <Eye className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          onClick={() => setSoundEnabled(prev => !prev)}
          className="w-9 h-9 rounded-lg bg-slate-950/75 hover:bg-slate-900 border border-white/10 text-slate-200 flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
          title={soundEnabled ? 'Mute sound' : 'Unmute sound'}
          aria-label="Toggle sound"
        >
          {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          className="hidden sm:flex w-9 h-9 rounded-lg bg-slate-950/75 hover:bg-slate-900 border border-white/10 text-slate-200 items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
          title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          aria-label="Toggle fullscreen"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>

        {(gameStatus === 'playing' || gameStatus === 'paused') && (
          <button
            type="button"
            onClick={() => setGameStatus(gameStatus === 'playing' ? 'paused' : 'playing')}
            className="w-9 h-9 rounded-lg bg-slate-950/75 hover:bg-slate-900 border border-white/10 text-slate-200 flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
            title={gameStatus === 'playing' ? 'Pause' : 'Resume'}
            aria-label="Toggle pause"
          >
            {gameStatus === 'playing' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 text-sky-400" />}
          </button>
        )}
      </div>

      {/* === ACTIVE GAMEPLAY HUD === */}
      {(gameStatus === 'playing' || gameStatus === 'paused') && (
        <>
          <div className="fixed top-3.5 left-3.5 z-10 pointer-events-none space-y-2 max-w-[240px] sm:max-w-[280px]">
            <div className="space-y-0.5">
              <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
                <span className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                  {stats.score.toLocaleString()}
                </span>
                <span className="text-xs text-slate-400">
                  Ch.{stats.chapter}/{activeChapter.totalChapters} · Wave {stats.wave}
                  {stats.wave <= CAMPAIGN_TOTAL_WAVES ? `/${CAMPAIGN_TOTAL_WAVES}` : ''}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {activeChapter.title}
              </div>
            </div>

            <div className="space-y-1.5">
              {/* Hull Shield Bar */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[11px] text-slate-300 font-mono tabular-nums">
                  <span>Hull Shield</span>
                  <span>{hudState.shield}%</span>
                </div>
                <div className="w-40 sm:w-48 h-1.5 rounded-full bg-slate-900/90 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hudState.shield > 35 ? 'bg-sky-400' : 'bg-rose-400'
                    }`}
                    style={{ width: `${hudState.shield}%` }}
                  />
                </div>
              </div>

              {/* Collected Hyper-Bomb Energy Bar */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[11px] text-slate-300 font-mono tabular-nums">
                  <span>
                    {hudState.charge >= 90
                      ? 'Hyper-Bomb · Fist to BOOM!'
                      : hudState.isCollecting
                        ? 'Collecting Energy...'
                        : hudState.charge >= 35
                          ? 'Wave Ready (Fist)'
                          : 'Hyper-Bomb Charge'}
                  </span>
                  <span className={hudState.charge >= 90 ? 'text-amber-300 font-semibold' : ''}>
                    {hudState.charge}%
                  </span>
                </div>
                <div className="w-40 sm:w-48 h-1.5 rounded-full bg-slate-900/90 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hudState.charge >= 90
                        ? 'bg-amber-400'
                        : hudState.isCollecting
                          ? 'bg-rose-400'
                          : 'bg-emerald-400'
                    }`}
                    style={{ width: `${hudState.charge}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Boss Health Bar */}
          {hudState.bossActive && (
            <div className="fixed top-4 left-1/2 -translate-x-1/2 z-10 pointer-events-none w-56 sm:w-80 text-center space-y-1">
              <div className="text-xs font-semibold text-rose-300 tracking-wide">{hudState.bossName}</div>
              <div className="h-2 rounded-full bg-slate-950/90 border border-rose-400/30 overflow-hidden">
                <div
                  className="h-full bg-rose-500 transition-all duration-100"
                  style={{ width: `${Math.round((hudState.bossHp / hudState.bossMaxHp) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Story Transmission Banner */}
          {activeTransmission && !hudState.bossActive && (
            <div className="fixed top-14 left-1/2 -translate-x-1/2 z-10 pointer-events-none w-[92%] max-w-lg animate-slide-down">
              <div className="rounded-xl bg-slate-950/82 backdrop-blur-md border border-white/10 px-4 py-3 shadow-xl">
                <div className="flex items-center justify-between gap-3 text-xs text-slate-400 mb-1">
                  <span className="font-semibold text-sky-300">
                    Chapter {activeTransmission.chapter}/{activeTransmission.totalChapters} · {activeTransmission.title}
                  </span>
                  <span>{activeTransmission.commander}</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-snug">
                  {activeTransmission.briefing}
                </p>
              </div>
            </div>
          )}

          {/* Bottom-Left Quiet Active Gesture Status */}
          <div className="fixed bottom-3.5 left-3.5 z-10 pointer-events-none text-xs text-slate-300/90 font-mono">
            <span>
              1-Hand Lock · {GESTURE_NAMES[handHud.primaryGesture]} ·{' '}
              <span className="text-sky-300 font-semibold">{WEAPON_LABELS[hudState.weapon]}</span>
              {handHud.ignoredCount > 0 ? ' · 2nd hand ignored' : ''}
            </span>
          </div>
        </>
      )}

      {/* === TITLE MENU OVERLAY (Unified Phone & Laptop 1-Hand Edition) === */}
      {gameStatus === 'title' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-xl rounded-2xl bg-slate-950/88 backdrop-blur-xl border border-white/10 p-5 sm:p-7 shadow-2xl space-y-5 animate-fade-in my-auto">
            <div className="text-center space-y-1.5">
              <p className="text-xs font-medium text-sky-400">
                Operation: Aegis Horizon · 5-Chapter Story · 1-Hand Lock
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                Gesture Defender
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                One seamless single-hand experience for laptop and mobile. Locks onto your active hand and ignores bystanders or split-second glitches.
              </p>
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/20 bg-amber-400/10 px-3 py-1.5 text-xs">
                <span className="font-semibold text-amber-300">High Score</span>
                <span className="font-mono text-white">{stats.highScore.toLocaleString()}</span>
                <span className="text-slate-400">
                  {highScoreName ? `by ${highScoreName}` : 'No pilot name yet'}
                </span>
              </div>
            </div>

            {/* Unified 1-Hand Gesture Reference */}
            <div className="divide-y divide-white/8 border-y border-white/10 text-left text-xs sm:text-sm">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="font-semibold text-sky-300">Index Up / Finger Gun</span>
                <span className="text-slate-400 text-right">
                  Steer ship &amp; fire BOTH twin cannons
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="font-semibold text-slate-200">Index Down</span>
                <span className="text-slate-400 text-right">
                  Agile dodge without firing
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="font-semibold text-rose-300">Open Palm → Closed Fist</span>
                <span className="text-slate-400 text-right">
                  Collect energy, then snap fist closed for instant BOOM wave
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="font-semibold text-amber-300">1-Hand Lock &amp; Glitch Filter</span>
                <span className="text-slate-400 text-right">
                  Extra hands &amp; split-second glitches auto-ignored
                </span>
              </div>
            </div>

            {/* Hand Sensitivity & Difficulty */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Speed</span>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-white/10">
                  {(['normal', 'high', 'turbo'] as const).map(level => (
                    <button
                      key={level}
                      type="button"
                      id={`btn_sens_${level}`}
                      onClick={() => setSensitivity(level)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
                        sensitivity === level
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-white/10">
                {(['easy', 'normal', 'hard'] as const).map(diff => (
                  <button
                    key={diff}
                    type="button"
                    id={`btn_diff_${diff}`}
                    onClick={() => setDifficulty(diff)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
                      difficulty === diff
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>
            </div>

            {/* Primary Actions */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                id="btn_play_start"
                onClick={restartGame}
                className="flex-1 h-12 px-6 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                {gestureLaunchProgress > 0.05
                  ? `Launching (${Math.round(gestureLaunchProgress * 100)}%)`
                  : 'Start Campaign'}
              </button>
              <button
                type="button"
                id="btn_play_guide"
                onClick={() => {
                  ensureAudioInit();
                  setGameStatus('instructions');
                }}
                className="h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                How to Play
              </button>
            </div>

            {/* Quiet Camera Status Line */}
            <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
              <span>
                {cameraEnabled
                  ? handHud.handCount > 0
                    ? `1-Hand Lock active · ${GESTURE_NAMES[handHud.primaryGesture]}${handHud.ignoredCount > 0 ? ' (2nd hand ignored)' : ''} · Hold Index Up or Open Palm to start`
                    : 'Background camera active · Hold Index Up or Open Palm to launch'
                  : statusMessage || 'Camera paused · Touch, mouse & keyboard ready'}
              </span>
              {!cameraEnabled && trackingStatus !== 'loading' && (
                <button
                  type="button"
                  onClick={startCamera}
                  className="text-sky-400 hover:text-sky-300 font-medium underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Enable Camera
                </button>
              )}
            </div>

            <footer className="border-t border-white/10 pt-3 text-center text-xs text-slate-400 space-y-0.5">
              <div>Created by Member of Multiverse (Aaditya Wahal)</div>
              <div className="text-slate-500">All rights reserved under Webtigo Group</div>
            </footer>
          </div>
        </div>
      )}

      {/* === HOW TO PLAY OVERLAY === */}
      {gameStatus === 'instructions' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/60 backdrop-blur-sm animate-fade-in overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/92 border border-white/10 p-6 sm:p-7 shadow-2xl space-y-5 my-auto">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-white">How to Play</h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Your camera tracks silently in the background on both phone and laptop. Toggle the top-right Eye icon anytime to inspect your 1-Hand lock.
              </p>
            </div>

            <div className="space-y-3.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
              <div>
                <h3 className="font-semibold text-white mb-1">Index Up / Finger Gun &amp; Index Down</h3>
                <p className="text-slate-400">
                  Lift your index finger slightly upward (or hold a Finger Gun) to steer your ship and fire both twin cannons smoothly. Point your index finger downward to weave and dodge without firing.
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">Open Palm Collect → Instant Closed Fist BOOM</h3>
                <p className="text-slate-400">
                  Hold an Open Palm to pull energy into your core and absorb stray enemy shots. Snap your hand into a Closed Fist at any time (35%+ charge, or 100% for full-screen mega blast) for an instant expanding shockwave.
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">1-Hand Lock &amp; Glitch Filter</h3>
                <p className="text-slate-400">
                  The tracker stays locked on one active hand and ignores bystanders or extra hands. Split-second accidental finger twitches are filtered out, while snapping from Open Palm to Closed Fist triggers immediately.
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">Mouse, Touch &amp; Keyboard Fallback</h3>
                <p className="text-slate-400">
                  Move with Mouse/Touch/WASD, fire with Click/Space, hold Shift or Right-Click to collect energy, and press E (or release Right-Click) to detonate your Hyper-Bomb wave.
                </p>
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setGameStatus('title')}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Back
              </button>
              <button
                type="button"
                onClick={restartGame}
                className="flex-1 h-11 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Start Game
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === PAUSE OVERLAY === */}
      {gameStatus === 'paused' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-sm rounded-2xl bg-slate-950/92 border border-white/10 p-6 shadow-2xl space-y-5 text-center">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-white">Game Paused</h2>
              <p className="text-xs sm:text-sm text-slate-400 font-mono tabular-nums">
                Score {stats.score.toLocaleString()} · Ch.{stats.chapter}/{activeChapter.totalChapters} · {activeChapter.title}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 text-left">
              <span className="text-xs text-slate-400">Hand Speed</span>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-white/10">
                {(['normal', 'high', 'turbo'] as const).map(level => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setSensitivity(level)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
                      sensitivity === level
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setGameStatus('playing')}
                className="h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={restartGame}
                className="h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Restart
              </button>
              <button
                type="button"
                onClick={() => setGameStatus('title')}
                className="h-11 px-5 rounded-xl hover:bg-white/5 text-slate-400 hover:text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Main Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === CAMPAIGN VICTORY OVERLAY === */}
      {gameStatus === 'victory' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/70 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/92 border border-white/10 p-6 sm:p-7 shadow-2xl space-y-5 text-center">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-emerald-400">Operation: Aegis Horizon Complete</div>
              <h2 className="font-display text-3xl font-bold text-white">Sovereign Destroyed</h2>
              <p className="text-sm text-slate-400">
                Cmdr. Aria Voss: “Outstanding flying, pilot. The Vespera armada is retreating across all five sectors.”
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 py-4 border-y border-white/10 text-left font-mono tabular-nums">
              <div>
                <div className="text-xs font-sans text-slate-400">Campaign Score</div>
                <div className="text-2xl font-bold text-sky-400">{stats.score.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Best Score</div>
                <div className="text-2xl font-bold text-slate-100">{stats.highScore.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Enemies Defeated</div>
                <div className="text-lg font-semibold text-emerald-400">{stats.enemiesDefeated}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Hyper-Bombs</div>
                <div className="text-lg font-semibold text-amber-300">{stats.bombsDetonated}</div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={restartGame}
                className="flex-1 h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                New Game
              </button>
              <button
                type="button"
                onClick={() => setGameStatus('title')}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Main Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === GAME OVER OVERLAY === */}
      {gameStatus === 'gameover' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/70 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/92 border border-white/10 p-6 sm:p-7 shadow-2xl space-y-5 text-center">
            <div className="space-y-1.5">
              {isNewHighScore && <div className="text-xs font-semibold text-amber-400">New High Score</div>}
              <h2 className="font-display text-3xl font-bold text-white">Shield Depleted</h2>
              <p className="text-sm text-slate-400">
                Fallen in Chapter {stats.chapter}: {activeChapter.title} (Wave {stats.wave}).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 py-4 border-y border-white/10 text-left font-mono tabular-nums">
              <div>
                <div className="text-xs font-sans text-slate-400">Final Score</div>
                <div className="text-2xl font-bold text-sky-400">{stats.score.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Best Score</div>
                <div className="text-2xl font-bold text-slate-100">{stats.highScore.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Enemies Defeated</div>
                <div className="text-lg font-semibold text-emerald-400">{stats.enemiesDefeated}</div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Time Survived</div>
                <div className="text-lg font-semibold text-slate-200">{formatTime(stats.elapsedTime)}</div>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setGameStatus('title')}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Main Menu
              </button>
              <button
                type="button"
                onClick={restartGame}
                className="flex-1 h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                New Game
              </button>
            </div>
          </div>
        </div>
      )}

      {(gameStatus === 'gameover' || gameStatus === 'victory') && pendingHighScoreName !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitHighScoreName();
            }}
            className="w-full max-w-sm rounded-2xl border border-amber-400/30 bg-slate-950 p-6 shadow-2xl space-y-4 text-center"
          >
            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-widest text-amber-400">New High Score</div>
              <h2 className="font-display text-2xl font-bold text-white">Name this record</h2>
              <p className="text-sm text-slate-400">
                Your score: <span className="font-mono text-sky-300">{pendingHighScoreName.toLocaleString()}</span>
              </p>
            </div>
            <input
              type="text"
              value={nameInput}
              onChange={(event) => setNameInput(event.target.value)}
              maxLength={20}
              autoFocus
              aria-label="High score player name"
              placeholder="Enter your name"
              className="h-12 w-full rounded-xl border border-white/15 bg-slate-900 px-4 text-center text-white outline-none placeholder:text-slate-500 focus:border-sky-400"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={skipHighScoreName}
                className="h-11 flex-1 rounded-xl border border-white/10 text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
              >
                Skip
              </button>
              <button
                type="submit"
                disabled={!nameInput.trim()}
                className="h-11 flex-1 rounded-xl bg-amber-400 text-slate-950 font-semibold disabled:cursor-not-allowed disabled:opacity-40"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
