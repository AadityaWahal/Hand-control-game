import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ControlMode,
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
  SpaceShipState,
  StoryChapter,
  TrackingStatus,
  WeaponMode
} from '../types';
import { STORY_CHAPTERS, getChapterForWave } from '../storyData';
import { clamp, lerp } from '../gestureLogic';
import {
  Camera,
  CameraOff,
  Eye,
  EyeOff,
  Laptop,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Smartphone,
  Volume2,
  VolumeX
} from 'lucide-react';

interface GameCanvasProps {
  trackingResultRef: React.MutableRefObject<HandTrackingFrame | null>;
  trackingStatus: TrackingStatus;
  statusMessage: string;
  cameraEnabled: boolean;
  handHud: HandHudSummary;
  controlMode: ControlMode;
  setControlMode: (mode: ControlMode) => void;
  gameStatus: GameStatus;
  setGameStatus: (status: GameStatus) => void;
  difficulty: Difficulty;
  setDifficulty: (diff: Difficulty) => void;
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
  [GestureType.PEACE_SIGN]: '2-Finger Peace',
  [GestureType.OPEN_PALM]: 'Open Palm',
  [GestureType.CLOSED_FIST]: 'Closed Fist'
};

const WEAPON_LABELS: Record<WeaponMode, string> = {
  twin: 'Twin Cannons',
  spread: '3-Way Spread',
  collecting: 'Collecting Energy',
  nova: 'Nova Blast',
  beam: '2-Hand Beam Gun',
  dodge: 'Agile Dodge',
  standby: 'Ready'
};

const MAX_PARTICLES = 55;
const MAX_PROJECTILES = 85;
const STAR_COUNT = 44;

function readHighScore(mode: ControlMode): number {
  try {
    const key = mode === 'laptop' ? 'gestureDefenderHighScoreLaptop' : 'gestureDefenderHighScorePhone';
    const saved = localStorage.getItem(key);
    return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(mode: ControlMode, val: number) {
  try {
    const key = mode === 'laptop' ? 'gestureDefenderHighScoreLaptop' : 'gestureDefenderHighScorePhone';
    localStorage.setItem(key, String(val));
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
  controlMode,
  setControlMode,
  gameStatus,
  setGameStatus,
  difficulty,
  setDifficulty,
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

  const [stats, setStats] = useState<GameStats>(() => ({
    score: 0,
    highScore: readHighScore(controlMode),
    wave: 1,
    chapter: 1,
    enemiesDefeated: 0,
    superKills: 0,
    elapsedTime: 0
  }));

  const [hudState, setHudState] = useState<{
    shield: number;
    charge: number;
    weapon: WeaponMode;
    isCollecting: boolean;
    isBeam: boolean;
    bossActive: boolean;
    bossName: string;
    bossHp: number;
    bossMaxHp: number;
  }>({
    shield: 100,
    charge: 40,
    weapon: 'standby',
    isCollecting: false,
    isBeam: false,
    bossActive: false,
    bossName: '',
    bossHp: 0,
    bossMaxHp: 1
  });

  const [activeTransmission, setActiveTransmission] = useState<StoryChapter | null>(null);
  const transmissionTimerRef = useRef<number | null>(null);

  const gameStatusRef = useRef<GameStatus>(gameStatus);
  const controlModeRef = useRef<ControlMode>(controlMode);
  const difficultyRef = useRef<Difficulty>(difficulty);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const endlessAfterVictoryRef = useRef<boolean>(false);

  useEffect(() => {
    gameStatusRef.current = gameStatus;
  }, [gameStatus]);

  useEffect(() => {
    controlModeRef.current = controlMode;
    highScoreRef.current = readHighScore(controlMode);
    setStats(prev => ({ ...prev, highScore: highScoreRef.current }));
  }, [controlMode]);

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
    chargeEnergy: 40,
    isCollecting: false,
    isBeamActive: false,
    beamHalfWidth: 24,
    leftRecoil: 0,
    rightRecoil: 0,
    hitFlash: 0,
    activeWeapon: 'standby'
  });

  const scoreRef = useRef<number>(0);
  const highScoreRef = useRef<number>(readHighScore(controlMode));
  const waveRef = useRef<number>(1);
  const chapterRef = useRef<number>(1);
  const enemiesDefeatedRef = useRef<number>(0);
  const superKillsRef = useRef<number>(0);
  const elapsedTimeRef = useRef<number>(0);
  const bossActiveRef = useRef<boolean>(false);
  const spawnedBossChaptersRef = useRef<Set<number>>(new Set());

  const projectilesRef = useRef<Projectile[]>([]);
  const enemiesRef = useRef<Enemy[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const floatingTextsRef = useRef<FloatingText[]>([]);
  const starsRef = useRef<Star[]>([]);

  const screenShakeRef = useRef<number>(0);
  const lastPlasmaTimeRef = useRef<number>(0);
  const lastSpreadTimeRef = useRef<number>(0);
  const lastFistBlastTimeRef = useRef<number>(0);
  const lastBeamTickRef = useRef<number>(0);
  const spawnTimerRef = useRef<number>(0);
  const lastHudSyncRef = useRef<number>(0);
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
    }, 4600);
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
    (type: 'plasma' | 'spread' | 'pulse' | 'hit' | 'nova' | 'damage' | 'boss' | 'shield' | 'victory') => {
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
        } else if (type === 'spread') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(520, now);
          osc.frequency.exponentialRampToValueAtTime(170, now + 0.11);
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
          osc.start(now);
          osc.stop(now + 0.11);
        } else if (type === 'pulse') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(340, now);
          osc.frequency.exponentialRampToValueAtTime(95, now + 0.18);
          gain.gain.setValueAtTime(0.095, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.start(now);
          osc.stop(now + 0.18);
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
          osc.frequency.exponentialRampToValueAtTime(840, now + 0.08);
          gain.gain.setValueAtTime(0.045, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
          osc.start(now);
          osc.stop(now + 0.08);
        } else if (type === 'nova') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(165, now);
          osc.frequency.exponentialRampToValueAtTime(36, now + 0.44);
          gain.gain.setValueAtTime(0.16, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
          osc.start(now);
          osc.stop(now + 0.44);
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
          alpha: 0.9,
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
    setStats({
      score: scoreRef.current,
      highScore: highScoreRef.current,
      wave: waveRef.current,
      chapter: chapterRef.current,
      enemiesDefeated: enemiesDefeatedRef.current,
      superKills: superKillsRef.current,
      elapsedTime: Math.floor(elapsedTimeRef.current)
    });
  }, []);

  const restartGame = useCallback(() => {
    ensureAudioInit();
    const { width, height } = viewportRef.current;

    scoreRef.current = 0;
    waveRef.current = 1;
    chapterRef.current = 1;
    enemiesDefeatedRef.current = 0;
    superKillsRef.current = 0;
    elapsedTimeRef.current = 0;
    bossActiveRef.current = false;
    endlessAfterVictoryRef.current = false;
    spawnedBossChaptersRef.current = new Set();

    projectilesRef.current = [];
    enemiesRef.current = [];
    particlesRef.current = [];
    floatingTextsRef.current = [];
    screenShakeRef.current = 0;
    spawnTimerRef.current = 0.35;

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
      isBeamActive: false,
      beamHalfWidth: 24,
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
      isBeam: false,
      bossActive: false,
      bossName: '',
      bossHp: 0,
      bossMaxHp: 1
    });

    syncStatsSnapshot();
    setGameStatus('playing');

    if (controlModeRef.current === 'laptop') {
      showTransmission(STORY_CHAPTERS[0]);
    } else {
      setActiveTransmission(null);
    }
  }, [ensureAudioInit, setGameStatus, showTransmission, syncStatsSnapshot]);

  const continueEndless = useCallback(() => {
    endlessAfterVictoryRef.current = true;
    waveRef.current += 1;
    shipRef.current.shield = Math.min(100, shipRef.current.shield + 40);
    shipRef.current.chargeEnergy = 100;
    setGameStatus('playing');
  }, [setGameStatus]);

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

    const handleEnemyKilled = (enemy: Enemy) => {
      scoreRef.current += enemy.points;
      enemiesDefeatedRef.current += 1;
      shipRef.current.chargeEnergy = Math.min(100, shipRef.current.chargeEnergy + (enemy.isBoss ? 35 : 5));
      pushParticles(enemy.x, enemy.y, enemy.color, enemy.isBoss ? 18 : 7, enemy.isBoss ? 90 : 34);
      pushFloatingText(enemy.x, enemy.y - 10, `+${enemy.points}`, enemy.color, enemy.isBoss ? 18 : 13);

      if (scoreRef.current > highScoreRef.current) {
        highScoreRef.current = scoreRef.current;
        saveHighScore(controlModeRef.current, highScoreRef.current);
        setIsNewHighScore(true);
      }

      if (enemy.isBoss) {
        bossActiveRef.current = false;
        screenShakeRef.current = 12;
        playSound('victory');

        if (enemy.type === 'sovereign' && controlModeRef.current === 'laptop' && !endlessAfterVictoryRef.current) {
          syncStatsSnapshot();
          setGameStatus('victory');
          return;
        }
      }

      const targetWave = Math.floor(scoreRef.current / 650) + 1;
      if (targetWave > waveRef.current) {
        waveRef.current = targetWave;
        const newCh = getChapterForWave(targetWave);
        if (controlModeRef.current === 'laptop' && newCh.chapter > chapterRef.current) {
          chapterRef.current = newCh.chapter;
          showTransmission(newCh);
        } else {
          pushFloatingText(viewportRef.current.width * 0.5, viewportRef.current.height * 0.32, `Wave ${targetWave}`, '#38bdf8', 22);
        }
      }
      syncStatsSnapshot();
    };

    const triggerClosedFistBlast = (x: number, y: number, supercharged: boolean) => {
      const now = performance.now();
      if (now - lastFistBlastTimeRef.current < 450) return;

      const ship = shipRef.current;

      if (ship.chargeEnergy >= 60) {
        // Full / Major Hyper-Nova Detonation!
        lastFistBlastTimeRef.current = now;
        const fullPower = ship.chargeEnergy >= 95 || supercharged;
        ship.chargeEnergy = 0;
        screenShakeRef.current = fullPower ? 13 : 9;
        playSound('nova');

        const { width, height } = viewportRef.current;
        const blastRadius = fullPower ? Math.max(width, height) * 0.65 : Math.max(width, height) * 0.4;
        pushParticles(x, y, fullPower ? '#f59e0b' : '#fb7185', 18, blastRadius);
        pushFloatingText(
          x,
          y - 34,
          supercharged ? 'DUAL FIST SUPERNOVA!' : fullPower ? 'HYPER-NOVA DETONATION!' : 'NOVA SHOCKWAVE!',
          '#fbbf24',
          18
        );

        // Clear all enemy bullets on screen
        projectilesRef.current = projectilesRef.current.filter(p => p.isPlayer);

        const remaining: Enemy[] = [];
        for (const enemy of enemiesRef.current) {
          const dist = Math.hypot(enemy.x - x, enemy.y - y);
          if (fullPower || dist <= blastRadius) {
            const dmg = enemy.isBoss ? (fullPower ? 210 : 120) : 999;
            enemy.health -= dmg;
            enemy.hitFlash = 1;
            if (enemy.health <= 0) {
              superKillsRef.current += 1;
              handleEnemyKilled(enemy);
            } else {
              remaining.push(enemy);
            }
          } else {
            remaining.push(enemy);
          }
        }
        enemiesRef.current = remaining;
      } else if (ship.chargeEnergy >= 22) {
        // Quick Concussion Pulse Shot (shoot collected energy directly straight ahead!)
        lastFistBlastTimeRef.current = now;
        ship.chargeEnergy = Math.max(0, ship.chargeEnergy - 22);
        ship.leftRecoil = 1;
        ship.rightRecoil = 1;
        playSound('pulse');
        pushParticles(x, y - 24, '#fbbf24', 5);
        fireProjectile({
          x,
          y: y - 28,
          vx: 0,
          vy: -820,
          radius: 13,
          damage: 78,
          color: '#fbbf24',
          isPlayer: true,
          kind: 'pulse',
          life: 1.5
        });
      }
    };

    const spawnEnemy = (w: number) => {
      const wave = waveRef.current;
      const diffMult = difficultyRef.current === 'easy' ? 0.8 : difficultyRef.current === 'hard' ? 1.25 : 1;
      const id = `e_${++uidCounterRef.current}`;
      const margin = 52;
      const x = margin + Math.random() * Math.max(60, w - margin * 2);

      const isLaptop = controlModeRef.current === 'laptop';
      const shouldSpawnCarrier =
        !bossActiveRef.current &&
        ((isLaptop && wave === 5 && !spawnedBossChaptersRef.current.has(3)) ||
          (!isLaptop && wave > 0 && wave % 4 === 0 && !spawnedBossChaptersRef.current.has(wave)));
      const shouldSpawnSovereign =
        !bossActiveRef.current && isLaptop && wave >= 9 && !spawnedBossChaptersRef.current.has(5);

      if (shouldSpawnSovereign) {
        bossActiveRef.current = true;
        spawnedBossChaptersRef.current.add(5);
        playSound('boss');
        const hp = Math.round(940 * diffMult);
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
        spawnedBossChaptersRef.current.add(isLaptop ? 3 : wave);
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
      collectAnimPhaseRef.current += dt * 4.2;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const { width: w, height: h } = viewportRef.current;
      const status = gameStatusRef.current;
      const mode = controlModeRef.current;
      const frame = trackingResultRef.current;

      // Hands-free launch on Title screen: hold Index Up or Open Palm for ~0.7s
      if (status === 'title') {
        const holdingLaunch =
          Boolean(
            frame?.primaryHand &&
              (frame.primaryHand.gesture === GestureType.INDEX_UP ||
                frame.primaryHand.gesture === GestureType.OPEN_PALM)
          ) || Boolean(frame?.twoHandBeamActive);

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
        screenShakeRef.current = Math.max(0, screenShakeRef.current - dt * 28);

        let fireTwinCannons = false;
        let fireSpread = false;
        let wantCollect = false;
        let wantFistBlast = false;
        let superchargedBlast = false;
        let wantTwoHandBeam = false;
        let agileDodge = false;

        if (frame && frame.controlPoint) {
          ship.targetX = clamp(frame.controlPoint.x * w, 38, w - 38);
          ship.targetY = clamp(frame.controlPoint.y * h, h * 0.24, h - 46);

          if (mode === 'laptop' && frame.handCount === 2) {
            // Two Hands active in Laptop Mode -> Beam Gun OR Dual-Fist Supernova!
            if (frame.bothFist) {
              wantFistBlast = true;
              superchargedBlast = true;
            } else if (frame.twoHandBeamActive) {
              // Spread between hands adjusts Beam Gun width (narrow = high-DPS focus, wide = sweep)
              ship.beamHalfWidth = lerp(ship.beamHalfWidth, clamp(frame.handSpread * 56, 16, 42), 0.25);
              if (ship.chargeEnergy > 4) {
                wantTwoHandBeam = true;
              } else {
                // Out of beam energy -> keep firing both twin cannons seamlessly!
                fireTwinCannons = true;
              }
            } else {
              // One hand fist + one hand open -> prioritize collecting or twin fire
              const g = frame.primaryHand?.gesture ?? GestureType.NONE;
              if (g === GestureType.OPEN_PALM) wantCollect = true;
              else if (g === GestureType.INDEX_UP) fireTwinCannons = true;
              else if (g === GestureType.PEACE_SIGN) fireSpread = true;
            }
          } else {
            // Single-Hand Control (Phone/Exhibition Mode OR 1-Hand Play in Laptop Mode)
            // Fires BOTH ship cannons together automatically!
            const g = frame.primaryHand?.gesture ?? GestureType.NONE;
            if (g === GestureType.INDEX_UP) {
              fireTwinCannons = true;
            } else if (g === GestureType.PEACE_SIGN) {
              fireSpread = true;
            } else if (g === GestureType.OPEN_PALM) {
              wantCollect = true;
            } else if (g === GestureType.CLOSED_FIST) {
              wantFistBlast = true;
            } else if (g === GestureType.INDEX_DOWN) {
              agileDodge = true;
            }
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
          } else if (pointerRef.current.active) {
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
          if (keys.has('KeyB') && mode === 'laptop' && ship.chargeEnergy > 4) {
            wantTwoHandBeam = true;
          }
          if (keys.has('KeyQ') || keys.has('Digit2')) fireSpread = true;
          if (keys.has('Space') || pointerRef.current.firing) fireTwinCannons = true;
        }

        ship.isCollecting = wantCollect;
        ship.isBeamActive = wantTwoHandBeam;

        const followRate = agileDodge ? 0.32 : wantCollect ? 0.18 : 0.24;
        const prevX = ship.x;
        const prevY = ship.y;
        ship.x = lerp(ship.x, ship.targetX, 1 - Math.pow(1 - followRate, dt * 60));
        ship.y = lerp(ship.y, ship.targetY, 1 - Math.pow(1 - followRate, dt * 60));
        ship.vx = (ship.x - prevX) / Math.max(dt, 0.001);
        ship.vy = (ship.y - prevY) / Math.max(dt, 0.001);

        // Energy collection with Open Palm (fast visual collection + slow passive regen)
        if (wantCollect) {
          ship.chargeEnergy = Math.min(100, ship.chargeEnergy + dt * 38);
        } else if (!wantTwoHandBeam) {
          ship.chargeEnergy = Math.min(100, ship.chargeEnergy + dt * 5);
        }

        // Execute Active Weapon / Gesture Action
        if (wantFistBlast) {
          triggerClosedFistBlast(ship.x, ship.y, superchargedBlast);
          ship.activeWeapon = 'nova';
        } else if (wantTwoHandBeam) {
          ship.activeWeapon = 'beam';
          ship.chargeEnergy = Math.max(0, ship.chargeEnergy - dt * 22);

          // Narrower focused beam deals higher single-target DPS; wider beam sweeps multiple lanes
          const focusBonus = ship.beamHalfWidth < 22 ? 25 : 17;
          if (now - lastBeamTickRef.current >= 70) {
            lastBeamTickRef.current = now;
            for (let i = enemiesRef.current.length - 1; i >= 0; i--) {
              const e = enemiesRef.current[i];
              if (e.y < ship.y && Math.abs(e.x - ship.x) < ship.beamHalfWidth + e.width * 0.46) {
                e.health -= focusBonus;
                e.hitFlash = 1;
                pushParticles(e.x, e.y + e.height * 0.25, '#fbbf24', 2);
                if (e.health <= 0) {
                  enemiesRef.current.splice(i, 1);
                  superKillsRef.current += 1;
                  handleEnemyKilled(e);
                }
              }
            }
          }
        } else {
          // Both twin cannons ALWAYS fire together with 1 hand!
          if (fireTwinCannons && now - lastPlasmaTimeRef.current >= 145) {
            lastPlasmaTimeRef.current = now;
            ship.leftRecoil = 1;
            ship.rightRecoil = 1;
            fireProjectile({
              x: ship.x - 17,
              y: ship.y - 24,
              vx: 0,
              vy: -780,
              radius: 4.5,
              damage: 17,
              color: '#38bdf8',
              isPlayer: true,
              kind: 'plasma',
              life: 1.5
            });
            fireProjectile({
              x: ship.x + 17,
              y: ship.y - 24,
              vx: 0,
              vy: -780,
              radius: 4.5,
              damage: 17,
              color: '#38bdf8',
              isPlayer: true,
              kind: 'plasma',
              life: 1.5
            });
            playSound('plasma');
          }

          if (fireSpread && now - lastSpreadTimeRef.current >= 235) {
            lastSpreadTimeRef.current = now;
            ship.leftRecoil = 1;
            ship.rightRecoil = 1;
            const angles = [-0.26, 0, 0.26];
            for (const ang of angles) {
              fireProjectile({
                x: ship.x,
                y: ship.y - 24,
                vx: Math.sin(ang) * 700,
                vy: -Math.cos(ang) * 700,
                radius: 4.5,
                damage: 14,
                color: '#34d399',
                isPlayer: true,
                kind: 'spread',
                life: 1.4
              });
            }
            playSound('spread');
          }

          if (wantCollect) ship.activeWeapon = 'collecting';
          else if (fireSpread) ship.activeWeapon = 'spread';
          else if (fireTwinCannons) ship.activeWeapon = 'twin';
          else if (agileDodge) ship.activeWeapon = 'dodge';
          else ship.activeWeapon = 'standby';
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
                pushParticles(p.x, p.y, p.color, p.kind === 'pulse' ? 8 : 3, p.kind === 'pulse' ? 42 : undefined);
                playSound('hit');

                if (e.health <= 0) {
                  enemiesRef.current.splice(j, 1);
                  handleEnemyKilled(e);
                }
                if (p.kind !== 'pulse') {
                  consumed = true;
                  break;
                }
              }
            }
            if (consumed) projectilesRef.current.splice(i, 1);
          } else {
            const dist = Math.hypot(p.x - ship.x, p.y - ship.y);
            if (ship.isCollecting && dist < 42 + p.radius) {
              // Soft energy absorption shield while collecting with Open Palm!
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
            screenShakeRef.current = 9;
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

        if (now - lastHudSyncRef.current >= 95) {
          lastHudSyncRef.current = now;
          const boss = enemiesRef.current.find(e => e.isBoss);
          setHudState({
            shield: Math.round(ship.shield),
            charge: Math.round(ship.chargeEnergy),
            weapon: ship.activeWeapon,
            isCollecting: ship.isCollecting,
            isBeam: ship.isBeamActive,
            bossActive: Boolean(boss),
            bossName: boss?.bossTitle ?? '',
            bossHp: Math.max(0, Math.round(boss?.health ?? 0)),
            bossMaxHp: boss?.maxHealth ?? 1
          });
        }
      }

      // === RENDER 60FPS CANVAS (Zero shadowBlur) ===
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

          // Two-Hand Beam Gun Visual (scales width with two-hand spread!)
          if (ship.isBeamActive) {
            const bw = ship.beamHalfWidth;
            ctx.save();
            ctx.fillStyle = 'rgba(251, 191, 36, 0.17)';
            ctx.fillRect(ship.x - bw, 0, bw * 2, ship.y - 20);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
            ctx.fillRect(ship.x - bw * 0.52, 0, bw * 1.04, ship.y - 20);
            ctx.fillStyle = '#fffbeb';
            ctx.fillRect(ship.x - bw * 0.22, 0, bw * 0.44, ship.y - 20);
            ctx.restore();
          }

          // Projectiles
          for (const p of projectilesRef.current) {
            ctx.fillStyle = p.color;
            ctx.beginPath();
            if (p.kind === 'plasma' || p.kind === 'spread') {
              ctx.roundRect(p.x - p.radius * 0.55, p.y - p.radius * 2.2, p.radius * 1.1, p.radius * 4.4, 3);
              ctx.fill();
            } else if (p.kind === 'pulse') {
              ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
              ctx.arc(p.x, p.y, p.radius * 1.45, 0, Math.PI * 2);
              ctx.fill();
              ctx.beginPath();
              ctx.fillStyle = '#fef3c7';
              ctx.arc(p.x, p.y, p.radius * 0.72, 0, Math.PI * 2);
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

          // Open Palm Energy Collection Vortex + Protective Veil
          if (ship.isCollecting) {
            ctx.beginPath();
            ctx.arc(0, 0, 42, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(251, 113, 133, 0.11)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = ship.chargeEnergy >= 60 ? '#fbbf24' : '#fb7185';
            ctx.stroke();

            // 6 inward-streaming energy orbs illustrating "collect with open hand"
            const phase = collectAnimPhaseRef.current;
            for (let k = 0; k < 6; k++) {
              const ang = (k / 6) * Math.PI * 2 + phase * 0.65;
              const t = (phase + k * 0.17) % 1;
              const r = (1 - t) * 58 + 14;
              ctx.fillStyle = ship.chargeEnergy >= 60 ? '#fbbf24' : '#fda4af';
              ctx.beginPath();
              ctx.arc(Math.cos(ang) * r, Math.sin(ang) * r, 2.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Charge Progress Ring around ship (shows ready-to-blast Closed Fist energy)
          if (ship.chargeEnergy >= 22) {
            ctx.beginPath();
            ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (ship.chargeEnergy / 100));
            ctx.strokeStyle = ship.chargeEnergy >= 60 ? '#fbbf24' : 'rgba(251, 113, 133, 0.75)';
            ctx.lineWidth = ship.chargeEnergy >= 95 ? 3 : 2;
            ctx.stroke();
          }

          // Twin Wing Cannons (both fire together!)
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
        pointerRef.current.x = e.clientX;
        pointerRef.current.y = e.clientY;
        pointerRef.current.active = true;
        if (e.pointerType === 'touch') {
          pointerRef.current.firing = true;
        }
      }}
      onPointerDown={e => {
        ensureAudioInit();
        pointerRef.current.x = e.clientX;
        pointerRef.current.y = e.clientY;
        pointerRef.current.active = true;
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
          <div className="fixed top-3.5 left-3.5 z-10 pointer-events-none space-y-2 max-w-[230px] sm:max-w-[270px]">
            <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
              <span className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                {stats.score.toLocaleString()}
              </span>
              <span className="text-xs text-slate-400">
                {controlMode === 'laptop' ? `Ch.${stats.chapter} · W${stats.wave}` : `Wave ${stats.wave}`}
              </span>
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

              {/* Collected Energy / Nova / Beam Bar */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[11px] text-slate-300 font-mono tabular-nums">
                  <span>
                    {hudState.isBeam
                      ? '2-Hand Beam Firing'
                      : hudState.charge >= 60
                        ? 'Charge · Fist to Blast!'
                        : hudState.isCollecting
                          ? 'Collecting Energy...'
                          : 'Energy Charge'}
                  </span>
                  <span className={hudState.charge >= 60 ? 'text-amber-300 font-semibold' : ''}>
                    {hudState.charge}%
                  </span>
                </div>
                <div className="w-40 sm:w-48 h-1.5 rounded-full bg-slate-900/90 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hudState.charge >= 60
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

          {/* Story Transmission Banner (Laptop Campaign) */}
          {activeTransmission && !hudState.bossActive && (
            <div className="fixed top-14 left-1/2 -translate-x-1/2 z-10 pointer-events-none w-[92%] max-w-lg animate-slide-down">
              <div className="rounded-xl bg-slate-950/82 backdrop-blur-md border border-white/10 px-4 py-3 shadow-xl">
                <div className="flex items-center justify-between gap-3 text-xs text-slate-400 mb-1">
                  <span className="font-semibold text-sky-300">
                    Chapter {activeTransmission.chapter} · {activeTransmission.title}
                  </span>
                  <span>{activeTransmission.commander}</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-snug">{activeTransmission.briefing}</p>
              </div>
            </div>
          )}

          {/* Bottom-Left Quiet Active Gesture Status */}
          <div className="fixed bottom-3.5 left-3.5 z-10 pointer-events-none text-xs text-slate-300/90 font-mono">
            {controlMode === 'laptop' && handHud.handCount === 2 ? (
              <span>
                2 Hands Active ·{' '}
                <span className="text-amber-300 font-semibold">
                  {handHud.twoHandBeamActive ? '2-Hand Beam Gun' : handHud.bothFist ? 'Dual Fist Supernova' : WEAPON_LABELS[hudState.weapon]}
                </span>
              </span>
            ) : (
              <span>
                {controlMode === 'phone' ? '1-Hand Lock' : '1-Hand'} · {GESTURE_NAMES[handHud.primaryGesture]} ·{' '}
                <span className="text-sky-300 font-semibold">{WEAPON_LABELS[hudState.weapon]}</span>
                {controlMode === 'phone' && handHud.ignoredCount > 0 ? ' · Extra hand ignored' : ''}
              </span>
            )}
          </div>
        </>
      )}

      {/* === TITLE MENU OVERLAY === */}
      {gameStatus === 'title' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-xl rounded-2xl bg-slate-950/88 backdrop-blur-xl border border-white/10 p-5 sm:p-7 shadow-2xl space-y-5 animate-fade-in my-auto">
            <div className="text-center space-y-1.5">
              <p className="text-xs font-medium text-sky-400">
                {controlMode === 'laptop'
                  ? 'Operation: Aegis Horizon · 5-Chapter Story & 2-Hand Beam Gun'
                  : 'Exhibition & Phone Edition · Sticky 1-Hand Lock'}
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                Gesture Defender
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                {controlMode === 'laptop'
                  ? 'Fire both cannons effortlessly with one hand, collect energy with Open Palm, blast with Closed Fist, and raise both hands for the Beam Gun.'
                  : 'Angle-proof standing controls for phones & exhibitions. Locks strictly onto one active hand and ignores extra hands in frame.'}
              </p>
            </div>

            {/* Mode Selector */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/95 border border-white/10">
              <button
                type="button"
                id="btn_mode_laptop"
                onClick={() => setControlMode('laptop')}
                className={`h-11 px-3 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  controlMode === 'laptop'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Laptop className="w-4 h-4 shrink-0" />
                <span>Laptop · 2-Hand Beam</span>
              </button>
              <button
                type="button"
                id="btn_mode_phone"
                onClick={() => setControlMode('phone')}
                className={`h-11 px-3 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  controlMode === 'phone'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>Phone · 1-Hand Lock</span>
              </button>
            </div>

            {/* Clear Unified Gesture Reference */}
            <div className="divide-y divide-white/8 border-y border-white/10 text-left text-xs sm:text-sm">
              <div className="py-2 flex items-center justify-between gap-4">
                <span className="font-semibold text-sky-300">Index Slightly Up</span>
                <span className="text-slate-400 text-right">
                  Move ship &amp; fire BOTH twin cannons (Down = dodge)
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <span className="font-semibold text-emerald-300">2-Finger Peace (Up)</span>
                <span className="text-slate-400 text-right">
                  Move ship &amp; fire 3-Way Spread Shot
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-4">
                <span className="font-semibold text-rose-300">Open Palm → Closed Fist</span>
                <span className="text-slate-400 text-right">
                  Collect energy with Open Palm, then close fist to blast
                </span>
              </div>
              {controlMode === 'laptop' ? (
                <div className="py-2 flex items-center justify-between gap-4">
                  <span className="font-semibold text-amber-300">Raise Both Hands</span>
                  <span className="text-slate-400 text-right">
                    Fire Two-Hand Beam Gun (spread hands to widen beam)
                  </span>
                </div>
              ) : (
                <div className="py-2 flex items-center justify-between gap-4">
                  <span className="font-semibold text-amber-300">Exhibition 1-Hand Lock</span>
                  <span className="text-slate-400 text-right">
                    Stays locked on 1 hand · Extra hands auto-ignored
                  </span>
                </div>
              )}
            </div>

            {/* Difficulty & Best Score */}
            <div className="flex items-center justify-between gap-4">
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                Best {stats.highScore.toLocaleString()}
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-white/10">
                {(['easy', 'normal', 'hard'] as const).map(diff => (
                  <button
                    key={diff}
                    type="button"
                    id={`btn_diff_${diff}`}
                    onClick={() => setDifficulty(diff)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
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
                  : controlMode === 'laptop'
                    ? 'Start Campaign'
                    : 'Start Solo Run'}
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
                    ? controlMode === 'laptop'
                      ? `Camera locked · ${handHud.handCount} hand${handHud.handCount > 1 ? 's' : ''} ready · Hold Index Up or Open Palm to start`
                      : `1-Hand Lock active · ${GESTURE_NAMES[handHud.primaryGesture]}${handHud.ignoredCount > 0 ? ' (2nd hand ignored)' : ''}`
                    : 'Background camera active · Hold Index Up or Open Palm to launch hands-free'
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
                Your camera tracks silently in the background. Toggle the top-right Eye icon anytime to inspect hand lock.
              </p>
            </div>

            <div className="space-y-3.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
              <div>
                <h3 className="font-semibold text-white mb-1">Index Slightly Up &amp; Down</h3>
                <p className="text-slate-400">
                  Tilt your index finger slightly upward so laptop and phone cameras see it clearly—this steers your ship and fires both twin cannons automatically. Point your finger downward to dodge without shooting.
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">Open Palm Collect → Closed Fist Blast</h3>
                <p className="text-slate-400">
                  Hold an Open Palm to pull in glowing energy and fill your Nova ring (while blocking stray shots). Snap into a Closed Fist to unleash a Concussion Shot (25%+) or a full-screen Hyper-Nova Blast (60–100%).
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">
                  {controlMode === 'laptop' ? 'Two-Hand Beam Gun (Laptop Mode)' : 'Exhibition 1-Hand Lock (Phone Mode)'}
                </h3>
                <p className="text-slate-400">
                  {controlMode === 'laptop'
                    ? 'Raise both hands together to fire the piercing Two-Hand Beam Gun. Bring hands closer together to focus higher boss DPS, or spread them wider to sweep enemy waves!'
                    : 'Phone Mode locks strictly onto your primary hand even while standing in a crowd—extra hands or passersby are automatically ignored.'}
                </p>
              </div>
              <div className="border-t border-white/10 pt-3">
                <h3 className="font-semibold text-white mb-1">Mouse, Touch &amp; Keyboard Fallback</h3>
                <p className="text-slate-400">
                  Move with Mouse/Touch/WASD, fire with Click/Space, Q for 3-Way Spread, hold Shift/Right-Click to collect energy, press E (or release Right-Click) to blast, and hold B for Beam Gun.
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
                Score {stats.score.toLocaleString()} · {controlMode === 'laptop' ? `Ch.${stats.chapter} · ${activeChapter.title}` : `Wave ${stats.wave}`}
              </p>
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
                <div className="text-xs font-sans text-slate-400">Mission Time</div>
                <div className="text-lg font-semibold text-slate-200">{formatTime(stats.elapsedTime)}</div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={continueEndless}
                className="flex-1 h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Continue Endless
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
                {controlMode === 'laptop'
                  ? `Fallen in Chapter ${stats.chapter}: ${activeChapter.title} (Wave ${stats.wave}).`
                  : `Your starfighter went down in Wave ${stats.wave}.`}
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
                Play Again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
