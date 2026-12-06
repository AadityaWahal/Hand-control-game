import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  DefenderState,
  Difficulty,
  DualHandTrackingResult,
  Enemy,
  FloatingText,
  GameStats,
  GameStatus,
  HandHudSummary,
  HandSide,
  Particle,
  Projectile,
  TrackingStatus
} from '../types';
import { getDistance2D, lerp } from '../gestureLogic';
import {
  Camera,
  CameraOff,
  Eye,
  EyeOff,
  Hand,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX
} from 'lucide-react';

interface GameCanvasProps {
  trackingResultRef: React.MutableRefObject<DualHandTrackingResult | null>;
  trackingStatus: TrackingStatus;
  statusMessage: string;
  cameraEnabled: boolean;
  handHud: HandHudSummary;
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
  layer: number;
}

const MAX_PARTICLES = 70;
const MAX_FLOATING_TEXTS = 14;

function readHighScore(): number {
  try {
    const saved = localStorage.getItem('gestureDefenderHighScore');
    return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(val: number) {
  try {
    localStorage.setItem('gestureDefenderHighScore', String(val));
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
  startCamera,
  stopCamera,
  showCameraPreview,
  onToggleCameraPreview
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCacheRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isNewHighScore, setIsNewHighScore] = useState<boolean>(false);
  const [gestureLaunchProgress, setGestureLaunchProgress] = useState<number>(0);

  const [stats, setStats] = useState<GameStats>(() => ({
    score: 0,
    highScore: readHighScore(),
    wave: 1,
    enemiesDefeated: 0,
    laserKills: 0,
    breaches: 0,
    elapsedTime: 0
  }));

  const [playerShield, setPlayerShield] = useState<number>(100);
  const [laserEnergy, setLaserEnergy] = useState<number>(100);
  const [isLaserActiveHud, setIsLaserActiveHud] = useState<boolean>(false);
  const [bossHud, setBossHud] = useState<{ active: boolean; hp: number; maxHp: number }>({
    active: false,
    hp: 0,
    maxHp: 1
  });

  // Live simulation refs (zero stale closures, minimal React updates)
  const gameStatusRef = useRef<GameStatus>(gameStatus);
  const difficultyRef = useRef<Difficulty>(difficulty);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const cameraEnabledRef = useRef<boolean>(cameraEnabled);

  useEffect(() => {
    gameStatusRef.current = gameStatus;
  }, [gameStatus]);

  useEffect(() => {
    difficultyRef.current = difficulty;
  }, [difficulty]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    cameraEnabledRef.current = cameraEnabled;
  }, [cameraEnabled]);

  const viewportRef = useRef<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720
  });

  const getDeadLineY = (h: number) => Math.round(h * 0.74);
  const getDefenderY = (h: number) => Math.round(h * 0.835);

  const defenderRef = useRef<DefenderState>({
    x: viewportRef.current.width / 2,
    y: getDefenderY(viewportRef.current.height),
    targetX: viewportRef.current.width / 2,
    vx: 0,
    width: 78,
    height: 54,
    shield: 100,
    laserEnergy: 100,
    isLaserFiring: false,
    leftRepulsorRecoil: 0,
    rightRepulsorRecoil: 0,
    leftActive: false,
    rightActive: false,
    hitFlash: 0
  });

  const scoreRef = useRef<number>(0);
  const highScoreRef = useRef<number>(readHighScore());
  const waveRef = useRef<number>(1);
  const enemiesDefeatedRef = useRef<number>(0);
  const laserKillsRef = useRef<number>(0);
  const breachesRef = useRef<number>(0);
  const elapsedTimeRef = useRef<number>(0);
  const shieldRef = useRef<number>(100);
  const bossActiveRef = useRef<boolean>(false);
  const bossHpRef = useRef<number>(0);
  const bossMaxHpRef = useRef<number>(1);
  const nextBossScoreRef = useRef<number>(1600);
  const statsDirtyRef = useRef<boolean>(false);
  const bossDirtyRef = useRef<boolean>(false);

  const projectilesRef = useRef<Projectile[]>([]);
  const enemiesRef = useRef<Enemy[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const floatingTextsRef = useRef<FloatingText[]>([]);
  const starsRef = useRef<Star[]>([]);

  const screenShakeRef = useRef<number>(0);
  const deadLineFlashRef = useRef<number>(0);
  const lastLeftShotRef = useRef<number>(0);
  const lastRightShotRef = useRef<number>(0);
  const lastLaserHumRef = useRef<number>(0);
  const spawnTimerRef = useRef<number>(0);
  const lastHudSyncRef = useRef<number>(0);
  const lastEnergyHudValRef = useRef<number>(100);
  const lastLaserHudValRef = useRef<boolean>(false);
  const laserLockedRef = useRef<boolean>(false);
  const nextEntityIdRef = useRef<number>(1);

  const pointerRef = useRef<{
    x: number;
    active: boolean;
    leftDown: boolean;
    rightDown: boolean;
  }>({
    x: viewportRef.current.width / 2,
    active: false,
    leftDown: false,
    rightDown: false
  });
  const keysRef = useRef<Set<string>>(new Set());

  const ensureAudioInit = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          audioCtxRef.current = new AudioCtor();
        }
      }
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable
    }
  }, []);

  const playSynthSound = useCallback(
    (type: 'repulsorLeft' | 'repulsorRight' | 'laserPulse' | 'hit' | 'breach' | 'boss' | 'victory') => {
      if (!soundEnabledRef.current) return;
      try {
        const ctx = audioCtxRef.current;
        if (!ctx) return;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }

        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'repulsorLeft' || type === 'repulsorRight') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(type === 'repulsorLeft' ? 490 : 560, now);
          osc.frequency.exponentialRampToValueAtTime(145, now + 0.09);
          gain.gain.setValueAtTime(0.07, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
          osc.start(now);
          osc.stop(now + 0.09);
        } else if (type === 'laserPulse') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(215, now);
          osc.frequency.linearRampToValueAtTime(275, now + 0.12);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
          osc.start(now);
          osc.stop(now + 0.13);
        } else if (type === 'hit') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(175, now);
          osc.frequency.exponentialRampToValueAtTime(48, now + 0.075);
          gain.gain.setValueAtTime(0.11, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
          osc.start(now);
          osc.stop(now + 0.075);
        } else if (type === 'breach') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(185, now);
          osc.frequency.linearRampToValueAtTime(52, now + 0.3);
          gain.gain.setValueAtTime(0.22, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
          osc.start(now);
          osc.stop(now + 0.3);
        } else if (type === 'boss') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(210, now);
          osc.frequency.setValueAtTime(155, now + 0.16);
          osc.frequency.setValueAtTime(210, now + 0.32);
          gain.gain.setValueAtTime(0.15, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
          osc.start(now);
          osc.stop(now + 0.5);
        } else if (type === 'victory') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(329.63, now);
          osc.frequency.setValueAtTime(392.0, now + 0.11);
          osc.frequency.setValueAtTime(523.25, now + 0.22);
          osc.frequency.setValueAtTime(659.25, now + 0.34);
          gain.gain.setValueAtTime(0.15, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
          osc.start(now);
          osc.stop(now + 0.58);
        }
      } catch {
        // Ignore audio errors
      }
    },
    []
  );

  const flushStatsHud = useCallback(() => {
    statsDirtyRef.current = false;
    setStats({
      score: scoreRef.current,
      highScore: highScoreRef.current,
      wave: waveRef.current,
      enemiesDefeated: enemiesDefeatedRef.current,
      laserKills: laserKillsRef.current,
      breaches: breachesRef.current,
      elapsedTime: elapsedTimeRef.current
    });
  }, []);

  const restartGame = useCallback(() => {
    ensureAudioInit();

    const { width, height } = viewportRef.current;

    projectilesRef.current.length = 0;
    enemiesRef.current.length = 0;
    particlesRef.current.length = 0;
    floatingTextsRef.current.length = 0;
    screenShakeRef.current = 0;
    deadLineFlashRef.current = 0;
    lastLeftShotRef.current = 0;
    lastRightShotRef.current = 0;
    spawnTimerRef.current = 0;
    laserLockedRef.current = false;

    scoreRef.current = 0;
    waveRef.current = 1;
    enemiesDefeatedRef.current = 0;
    laserKillsRef.current = 0;
    breachesRef.current = 0;
    elapsedTimeRef.current = 0;
    shieldRef.current = 100;
    bossActiveRef.current = false;
    bossHpRef.current = 0;
    bossMaxHpRef.current = 1;
    nextBossScoreRef.current = 1600;
    statsDirtyRef.current = false;
    bossDirtyRef.current = false;
    lastEnergyHudValRef.current = 100;
    lastLaserHudValRef.current = false;

    defenderRef.current = {
      x: width / 2,
      y: getDefenderY(height),
      targetX: width / 2,
      vx: 0,
      width: 78,
      height: 54,
      shield: 100,
      laserEnergy: 100,
      isLaserFiring: false,
      leftRepulsorRecoil: 0,
      rightRepulsorRecoil: 0,
      leftActive: false,
      rightActive: false,
      hitFlash: 0
    };

    setIsNewHighScore(false);
    setPlayerShield(100);
    setLaserEnergy(100);
    setIsLaserActiveHud(false);
    setBossHud({ active: false, hp: 0, maxHp: 1 });
    flushStatsHud();
    setGameStatus('playing');
  }, [ensureAudioInit, flushStatsHud, setGameStatus]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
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

  // Hands-free start: hold both open palms briefly on Title screen
  useEffect(() => {
    if (gameStatus !== 'title' || !cameraEnabled || !handHud.bothOpen) {
      setGestureLaunchProgress(0);
      return;
    }

    const start = performance.now();
    const duration = 600;
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - start) / duration);
      setGestureLaunchProgress(progress);
      if (progress >= 1) {
        window.clearInterval(timer);
        restartGame();
      }
    }, 50);

    return () => window.clearInterval(timer);
  }, [gameStatus, cameraEnabled, handHud.bothOpen, restartGame]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        if (gameStatusRef.current === 'playing') {
          setGameStatus('paused');
        } else if (gameStatusRef.current === 'paused') {
          setGameStatus('playing');
        }
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        setSoundEnabled(prev => !prev);
        return;
      }

      keysRef.current.add(e.code);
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

  // Resize canvas (capped at 1x native pixel fill-rate for locked 60fps even on 4K/Retina displays)
  // and pre-render the static deep-space background + grid onto an offscreen cache canvas once per resize.
  useEffect(() => {
    const buildBackgroundCache = (w: number, h: number) => {
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (!octx) return off;

      const bgGrad = octx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#050811');
      bgGrad.addColorStop(0.6, '#080e1f');
      bgGrad.addColorStop(1, '#060a15');
      octx.fillStyle = bgGrad;
      octx.fillRect(0, 0, w, h);

      const neb1 = octx.createRadialGradient(w * 0.2, h * 0.25, 10, w * 0.2, h * 0.25, Math.max(w, h) * 0.42);
      neb1.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
      neb1.addColorStop(1, 'rgba(56, 189, 248, 0)');
      octx.fillStyle = neb1;
      octx.fillRect(0, 0, w, h);

      const neb2 = octx.createRadialGradient(w * 0.82, h * 0.32, 10, w * 0.82, h * 0.32, Math.max(w, h) * 0.4);
      neb2.addColorStop(0, 'rgba(244, 63, 94, 0.05)');
      neb2.addColorStop(1, 'rgba(244, 63, 94, 0)');
      octx.fillStyle = neb2;
      octx.fillRect(0, 0, w, h);

      const deadLineY = getDeadLineY(h);
      octx.strokeStyle = 'rgba(148, 163, 184, 0.035)';
      octx.lineWidth = 1;
      const gridStep = 72;
      octx.beginPath();
      for (let x = gridStep; x < w; x += gridStep) {
        octx.moveTo(x, 0);
        octx.lineTo(x, deadLineY);
      }
      for (let y = gridStep; y < deadLineY; y += gridStep) {
        octx.moveTo(0, y);
        octx.lineTo(w, y);
      }
      octx.stroke();

      // Static perimeter tick marks & movement rail baked into background
      octx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      octx.beginPath();
      for (let x = 40; x < w; x += 80) {
        octx.moveTo(x, deadLineY - 4);
        octx.lineTo(x, deadLineY + 4);
      }
      const railY = getDefenderY(h) + 28;
      octx.moveTo(44, railY);
      octx.lineTo(w - 44, railY);
      octx.stroke();

      return off;
    };

    const buildStars = (w: number, h: number): Star[] => {
      const count = 68;
      const list: Star[] = [];
      for (let i = 0; i < count; i++) {
        const layer = i % 3;
        list.push({
          x: Math.random() * w,
          y: Math.random() * h,
          speed: layer === 0 ? 18 : layer === 1 ? 42 : 84,
          size: layer === 0 ? 1.2 : layer === 1 ? 1.8 : 2.4,
          alpha: layer === 0 ? 0.3 : layer === 1 ? 0.55 : 0.85,
          layer
        });
      }
      return list;
    };

    const handleResize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const prevW = viewportRef.current.width || window.innerWidth;
      const w = Math.max(320, window.innerWidth);
      const h = Math.max(320, window.innerHeight);

      viewportRef.current = { width: w, height: h };
      // 1x CSS pixel resolution eliminates Retina 4x GPU fill-rate bottleneck while keeping vector strokes crisp
      canvas.width = w;
      canvas.height = h;

      bgCacheRef.current = buildBackgroundCache(w, h);

      const def = defenderRef.current;
      def.x = (def.x / prevW) * w;
      def.targetX = (def.targetX / prevW) * w;
      def.y = getDefenderY(h);

      starsRef.current = buildStars(w, h);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Main lightweight 60fps simulation & zero-shadowBlur rendering loop
  useEffect(() => {
    let animFrame = 0;
    let lastTime = performance.now();
    let secondsAccum = 0;

    const pushParticle = (p: Particle) => {
      const arr = particlesRef.current;
      if (arr.length >= MAX_PARTICLES) {
        arr.shift();
      }
      arr.push(p);
    };

    const addFloatingText = (x: number, y: number, text: string, color: string, size = 13) => {
      const arr = floatingTextsRef.current;
      if (arr.length >= MAX_FLOATING_TEXTS) {
        arr.shift();
      }
      arr.push({
        id: String(nextEntityIdRef.current++),
        x,
        y,
        text,
        color,
        alpha: 1,
        vy: -44,
        size
      });
    };

    const awardScore = (points: number, popupX?: number, popupY?: number, popupColor = '#38bdf8') => {
      scoreRef.current += points;
      if (scoreRef.current > highScoreRef.current) {
        highScoreRef.current = scoreRef.current;
        saveHighScore(highScoreRef.current);
        setIsNewHighScore(true);
      }
      if (popupX !== undefined && popupY !== undefined) {
        addFloatingText(popupX, popupY, `+${points}`, popupColor, 13);
      }
      statsDirtyRef.current = true;
    };

    const applyPerimeterDamage = (amount: number, isLineBreach: boolean) => {
      const next = Math.max(0, shieldRef.current - amount);
      shieldRef.current = next;
      defenderRef.current.shield = next;
      defenderRef.current.hitFlash = 1;
      if (isLineBreach) {
        deadLineFlashRef.current = 1;
        breachesRef.current += 1;
      }
      setPlayerShield(next);
      playSynthSound('breach');
      screenShakeRef.current = Math.max(screenShakeRef.current, isLineBreach ? 0.65 : 0.4);

      if (next <= 0 && gameStatusRef.current === 'playing') {
        flushStatsHud();
        setGameStatus('gameover');
      }
    };

    const spawnKillParticles = (enemy: Enemy) => {
      const count = enemy.type === 'boss' ? 22 : 7;
      for (let k = 0; k < count; k++) {
        const a = Math.random() * Math.PI * 2;
        const spd = (enemy.type === 'boss' ? 100 : 60) + Math.random() * 190;
        pushParticle({
          id: '',
          x: enemy.x,
          y: enemy.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          radius: enemy.type === 'boss' ? 4 : 2.6,
          color: enemy.color,
          alpha: 1,
          decay: 1.5 + Math.random() * 1.1,
          style: 'spark'
        });
      }
    };

    const handleEnemyDefeated = (enemy: Enemy, byLaser: boolean) => {
      spawnKillParticles(enemy);
      enemiesDefeatedRef.current += 1;
      if (byLaser) {
        laserKillsRef.current += 1;
      } else {
        defenderRef.current.laserEnergy = Math.min(100, defenderRef.current.laserEnergy + 7);
      }

      if (enemy.type === 'boss') {
        bossActiveRef.current = false;
        bossHpRef.current = 0;
        bossDirtyRef.current = true;
        waveRef.current += 1;
        nextBossScoreRef.current = scoreRef.current + enemy.points + 1900 + waveRef.current * 450;
        const repaired = Math.min(100, shieldRef.current + 25);
        shieldRef.current = repaired;
        setPlayerShield(repaired);
        playSynthSound('victory');
        addFloatingText(
          viewportRef.current.width / 2,
          viewportRef.current.height * 0.3,
          `WAVE ${waveRef.current} · +25% SHIELD`,
          '#10b981',
          17
        );
      }

      awardScore(enemy.points, enemy.x, enemy.y, byLaser ? '#f59e0b' : enemy.color);
    };

    const fireRepulsor = (def: DefenderState, side: HandSide, now: number) => {
      const podOffsetX = side === 'left' ? -30 : 30;
      const muzzleX = def.x + podOffsetX;
      const muzzleY = def.y - 24;

      if (side === 'left') def.leftRepulsorRecoil = 1;
      else def.rightRepulsorRecoil = 1;

      projectilesRef.current.push({
        id: String(nextEntityIdRef.current++),
        x: muzzleX,
        y: muzzleY,
        vx: 0,
        vy: -900,
        radius: 5,
        damage: 24,
        color: '#38bdf8',
        isPlayer: true,
        side
      });

      pushParticle({
        id: '',
        x: muzzleX,
        y: muzzleY,
        vx: 0,
        vy: -20,
        radius: 6,
        maxRadius: 20,
        color: '#7dd3fc',
        alpha: 0.75,
        decay: 6,
        style: 'shockwave'
      });

      playSynthSound(side === 'left' ? 'repulsorLeft' : 'repulsorRight');
    };

    const drawDeadLine = (
      ctx: CanvasRenderingContext2D,
      w: number,
      h: number,
      dangerRatio: number,
      breachFlash: number
    ) => {
      const y = getDeadLineY(h);

      if (breachFlash > 0.05) {
        ctx.fillStyle = `rgba(244, 63, 94, ${0.14 * breachFlash})`;
        ctx.fillRect(0, y, w, h - y);
      } else if (dangerRatio > 0.1) {
        ctx.fillStyle = `rgba(245, 158, 11, ${0.07 * dangerRatio})`;
        ctx.fillRect(0, y, w, h - y);
      }

      // Outer translucent glow band (replaces expensive shadowBlur!)
      ctx.fillStyle =
        breachFlash > 0.08
          ? 'rgba(244, 63, 94, 0.25)'
          : dangerRatio > 0.1
            ? 'rgba(245, 158, 11, 0.22)'
            : 'rgba(56, 189, 248, 0.14)';
      ctx.fillRect(0, y - 4, w, 8);

      // Crisp inner line
      ctx.fillStyle =
        breachFlash > 0.08 ? '#f43f5e' : dangerRatio > 0.1 ? '#f59e0b' : 'rgba(56, 189, 248, 0.65)';
      ctx.fillRect(0, y - 1, w, 2);

      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillStyle =
        breachFlash > 0.08
          ? '#fb7185'
          : dangerRatio > 0.2
            ? '#fbbf24'
            : 'rgba(148, 163, 184, 0.55)';
      ctx.textAlign = 'left';
      ctx.fillText(
        breachFlash > 0.08 ? 'PERIMETER BREACH' : dangerRatio > 0.2 ? 'DEAD LINE · WARNING' : 'DEAD LINE',
        18,
        y - 9
      );
    };

    const drawTwinLaserBeam = (ctx: CanvasRenderingContext2D, def: DefenderState, now: number) => {
      if (!def.isLaserFiring) return;

      const beamX = def.x;
      const originY = def.y - 26;
      const flicker = Math.sin(now * 0.06) * 3;
      const outerW = 48 + flicker;
      const midW = 24 + flicker * 0.5;
      const coreW = 10;

      // Fast layered translucent rects (zero gradient allocations or shadowBlur!)
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.fillRect(beamX - outerW / 2, 0, outerW, originY);

      ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.fillRect(beamX - midW / 2, 0, midW, originY);

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(beamX - coreW / 2, 0, coreW, originY);

      // Energy arcs from R1 & R2 pods into center core
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(def.x - 30, def.y - 18);
      ctx.lineTo(def.x, originY);
      ctx.lineTo(def.x + 30, def.y - 18);
      ctx.stroke();

      // Muzzle flare circles
      ctx.fillStyle = 'rgba(245, 158, 11, 0.35)';
      ctx.beginPath();
      ctx.arc(beamX, originY, 24, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(beamX, originY, 10, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawDefender = (ctx: CanvasRenderingContext2D, def: DefenderState, now: number) => {
      ctx.save();
      ctx.translate(def.x, def.y);

      const tilt = Math.max(-0.2, Math.min(0.2, (def.targetX - def.x) * 0.004));
      ctx.rotate(tilt);

      const hullAccent = def.hitFlash > 0.15 ? '#f43f5e' : def.isLaserFiring ? '#f59e0b' : '#38bdf8';

      // Twin bottom stabilizer flames
      const thrLen = 11 + Math.sin(now * 0.045) * 3 + (def.isLaserFiring ? 5 : 0);
      ctx.fillStyle = hullAccent;
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(-14, 17);
      ctx.lineTo(-7, 17);
      ctx.lineTo(-10.5, 17 + thrLen);
      ctx.moveTo(7, 17);
      ctx.lineTo(14, 17);
      ctx.lineTo(10.5, 17 + thrLen);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Arm struts
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-14, 2);
      ctx.lineTo(-30, -4);
      ctx.moveTo(14, 2);
      ctx.lineTo(30, -4);
      ctx.stroke();

      // Left Repulsor Pod (R1)
      const leftY = -10 + def.leftRepulsorRecoil * 7;
      const leftGlow = def.isLaserFiring ? '#f59e0b' : def.leftActive ? '#38bdf8' : '#475569';
      if (def.leftActive || def.isLaserFiring) {
        ctx.fillStyle = def.isLaserFiring ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.22)';
        ctx.beginPath();
        ctx.arc(-30, leftY - 4, 15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#0c1326';
      ctx.strokeStyle = leftGlow;
      ctx.lineWidth = 2.2;
      ctx.fillRect(-38, leftY - 14, 16, 24);
      ctx.strokeRect(-38, leftY - 14, 16, 24);
      ctx.fillStyle = def.leftActive || def.isLaserFiring ? '#e0f2fe' : '#334155';
      ctx.beginPath();
      ctx.arc(-30, leftY - 10, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // Right Repulsor Pod (R2)
      const rightY = -10 + def.rightRepulsorRecoil * 7;
      const rightGlow = def.isLaserFiring ? '#f59e0b' : def.rightActive ? '#38bdf8' : '#475569';
      if (def.rightActive || def.isLaserFiring) {
        ctx.fillStyle = def.isLaserFiring ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.22)';
        ctx.beginPath();
        ctx.arc(30, rightY - 4, 15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#0c1326';
      ctx.strokeStyle = rightGlow;
      ctx.lineWidth = 2.2;
      ctx.fillRect(22, rightY - 14, 16, 24);
      ctx.strokeRect(22, rightY - 14, 16, 24);
      ctx.fillStyle = def.rightActive || def.isLaserFiring ? '#e0f2fe' : '#334155';
      ctx.beginPath();
      ctx.arc(30, rightY - 10, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // Central Exo-Chassis
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = hullAccent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(15, -10);
      ctx.lineTo(18, 12);
      ctx.lineTo(10, 20);
      ctx.lineTo(-10, 20);
      ctx.lineTo(-18, 12);
      ctx.lineTo(-15, -10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Center Arc Core
      ctx.fillStyle = def.isLaserFiring ? '#fef3c7' : def.laserEnergy >= 20 ? '#38bdf8' : '#475569';
      ctx.beginPath();
      ctx.arc(0, -2, 6, 0, Math.PI * 2);
      ctx.fill();

      // R1 / R2 labels
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = def.leftActive || def.isLaserFiring ? '#7dd3fc' : 'rgba(148, 163, 184, 0.45)';
      ctx.fillText('R1', -30, 18);
      ctx.fillStyle = def.rightActive || def.isLaserFiring ? '#7dd3fc' : 'rgba(148, 163, 184, 0.45)';
      ctx.fillText('R2', 30, 18);

      ctx.restore();
    };

    const drawEnemy = (ctx: CanvasRenderingContext2D, enemy: Enemy) => {
      ctx.save();
      ctx.translate(enemy.x, enemy.y);

      const strokeCol = enemy.hitFlash > 0.15 ? '#ffffff' : enemy.color;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 2.2;
      ctx.fillStyle = 'rgba(10, 15, 30, 0.88)';

      if (enemy.type === 'boss') {
        ctx.beginPath();
        ctx.moveTo(-82, -16);
        ctx.lineTo(-48, -42);
        ctx.lineTo(48, -42);
        ctx.lineTo(82, -16);
        ctx.lineTo(58, 22);
        ctx.lineTo(24, 42);
        ctx.lineTo(-24, 42);
        ctx.lineTo(-58, 22);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = enemy.color;
        ctx.beginPath();
        ctx.arc(0, -8, 12 + Math.sin(enemy.pulseTimer) * 2.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(-36, 14, 5, 0, Math.PI * 2);
        ctx.arc(36, 14, 5, 0, Math.PI * 2);
        ctx.fill();
      } else if (enemy.type === 'brute') {
        ctx.beginPath();
        ctx.moveTo(0, 22);
        ctx.lineTo(22, 4);
        ctx.lineTo(18, -18);
        ctx.lineTo(-18, -18);
        ctx.lineTo(-22, 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, Math.PI * 2);
        ctx.stroke();
      } else if (enemy.type === 'rusher') {
        ctx.beginPath();
        ctx.moveTo(0, 19);
        ctx.lineTo(14, -15);
        ctx.lineTo(0, -6);
        ctx.lineTo(-14, -15);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, 16);
        ctx.lineTo(17, -4);
        ctx.lineTo(10, -15);
        ctx.lineTo(-10, -15);
        ctx.lineTo(-17, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = enemy.color;
        ctx.fillRect(-7, -4, 4, 4);
        ctx.fillRect(3, -4, 4, 4);
      }

      if (enemy.type !== 'boss' && enemy.health < enemy.maxHealth) {
        const barW = 30;
        const ratio = Math.max(0, enemy.health / enemy.maxHealth);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(-barW / 2, -enemy.height / 2 - 11, barW, 3.5);
        ctx.fillStyle = enemy.color;
        ctx.fillRect(-barW / 2, -enemy.height / 2 - 11, barW * ratio, 3.5);
      }

      ctx.restore();
    };

    const drawHandLaneMarkers = (
      ctx: CanvasRenderingContext2D,
      track: DualHandTrackingResult | null,
      w: number,
      h: number
    ) => {
      if (!cameraEnabledRef.current || !track || track.handCount === 0) return;

      const railY = getDefenderY(h) + 28;
      const drawMarker = (screenX: number, side: HandSide, isOpen: boolean) => {
        const norm = Math.max(0, Math.min(1, (screenX - 0.16) / 0.68));
        const hx = 44 + norm * (w - 88);
        const col = track.bothOpen ? '#f59e0b' : isOpen ? '#38bdf8' : 'rgba(148, 163, 184, 0.6)';
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(hx, railY, isOpen ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(side === 'left' ? 'L' : 'R', hx, railY + 14);
      };

      if (track.leftHand) drawMarker(track.leftHand.screenX, 'left', track.leftHand.isOpenPalm);
      if (track.rightHand) drawMarker(track.rightHand.screenX, 'right', track.rightHand.isOpenPalm);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const canvas = canvasRef.current;
      if (!canvas) {
        animFrame = requestAnimationFrame(tick);
        return;
      }
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        animFrame = requestAnimationFrame(tick);
        return;
      }

      const { width, height } = viewportRef.current;
      const deadLineY = getDeadLineY(height);
      const status = gameStatusRef.current;
      const def = defenderRef.current;
      const track = trackingResultRef.current;

      def.y = getDefenderY(height);

      ctx.save();

      if (screenShakeRef.current > 0.02 && status === 'playing') {
        ctx.translate(
          (Math.random() - 0.5) * screenShakeRef.current * 14,
          (Math.random() - 0.5) * screenShakeRef.current * 14
        );
        screenShakeRef.current = lerp(screenShakeRef.current, 0, Math.min(1, 10 * dt));
      } else if (status !== 'playing') {
        screenShakeRef.current = 0;
      }

      deadLineFlashRef.current = Math.max(0, deadLineFlashRef.current - dt * 2.4);

      // Blit pre-rendered static background in one GPU copy
      if (bgCacheRef.current) {
        ctx.drawImage(bgCacheRef.current, 0, 0);
      } else {
        ctx.fillStyle = '#060913';
        ctx.fillRect(0, 0, width, height);
      }

      // Fast starfield using fillRect (5x faster than arc)
      const warp = status === 'playing' ? (def.isLaserFiring ? 1.85 : 1.1) : 0.45;
      const stars = starsRef.current;
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        star.y += star.speed * warp * dt;
        if (star.y > height) {
          star.y = -2;
          star.x = Math.random() * width;
        }
        ctx.fillStyle = `rgba(226, 232, 240, ${star.alpha})`;
        ctx.fillRect(star.x, star.y, star.size, warp > 1.4 && star.layer === 2 ? star.size * 4 : star.size);
      }

      // Danger proximity check
      let closestDist = Infinity;
      const enemies = enemiesRef.current;
      for (let i = 0; i < enemies.length; i++) {
        const d = deadLineY - (enemies[i].y + enemies[i].height * 0.5);
        if (d < closestDist) closestDist = d;
      }
      const dangerRatio =
        status === 'playing' && closestDist < 160 ? Math.max(0, Math.min(1, 1 - closestDist / 160)) : 0;

      drawDeadLine(ctx, width, height, dangerRatio, deadLineFlashRef.current);

      // Input resolution
      const hasHands = Boolean(cameraEnabledRef.current && track && track.handCount > 0);
      let leftPalmOpen = false;
      let rightPalmOpen = false;
      let bothOpenSpecial = false;

      if (status !== 'paused') {
        const pad = 54;

        if (hasHands && track) {
          leftPalmOpen = Boolean(track.leftHand?.isOpenPalm);
          rightPalmOpen = Boolean(track.rightHand?.isOpenPalm);
          bothOpenSpecial = track.bothOpen;

          if (track.controlX !== null) {
            const normX = Math.max(0, Math.min(1, (track.controlX - 0.16) / 0.68));
            def.targetX = pad + normX * (width - pad * 2);
          }
        } else {
          const keys = keysRef.current;
          const moveSpeed = 620 * dt;
          let keyMoved = false;

          if (keys.has('ArrowLeft') || keys.has('KeyA')) {
            def.targetX -= moveSpeed;
            keyMoved = true;
          }
          if (keys.has('ArrowRight') || keys.has('KeyD')) {
            def.targetX += moveSpeed;
            keyMoved = true;
          }
          if (!keyMoved && pointerRef.current.active) {
            def.targetX = pointerRef.current.x;
          }

          def.targetX = Math.max(pad, Math.min(width - pad, def.targetX));
          leftPalmOpen = pointerRef.current.leftDown || keys.has('KeyQ');
          rightPalmOpen = pointerRef.current.rightDown || keys.has('KeyE');
          bothOpenSpecial = keys.has('Space') || (leftPalmOpen && rightPalmOpen);
        }

        const follow = Math.min(1, 1 - Math.pow(0.0008, dt));
        def.x = lerp(def.x, def.targetX, Math.max(0.2, follow * 0.45));
        def.hitFlash = Math.max(0, def.hitFlash - dt * 3.5);
        def.leftRepulsorRecoil = Math.max(0, def.leftRepulsorRecoil - dt * 8);
        def.rightRepulsorRecoil = Math.max(0, def.rightRepulsorRecoil - dt * 8);
        def.leftActive = leftPalmOpen;
        def.rightActive = rightPalmOpen;
      }

      // === ACTIVE GAMEPLAY SIMULATION (IN-PLACE MUTATION, ZERO ARRAY CHURN) ===
      if (status === 'playing') {
        const diff = difficultyRef.current;

        // 1. Twin Overdrive Laser
        if (bothOpenSpecial && !laserLockedRef.current && def.laserEnergy > 0) {
          if (def.isLaserFiring || def.laserEnergy >= 18) {
            def.isLaserFiring = true;
            def.laserEnergy = Math.max(0, def.laserEnergy - 32 * dt);
            screenShakeRef.current = Math.max(screenShakeRef.current, 0.12);

            if (now - lastLaserHumRef.current > 120) {
              lastLaserHumRef.current = now;
              playSynthSound('laserPulse');
            }

            if (def.laserEnergy <= 0) {
              def.isLaserFiring = false;
              laserLockedRef.current = true;
            }
          }
        } else {
          def.isLaserFiring = false;
          const rechargeRate = !leftPalmOpen && !rightPalmOpen ? 18 : 11;
          def.laserEnergy = Math.min(100, def.laserEnergy + rechargeRate * dt);
          if (laserLockedRef.current && def.laserEnergy >= 25) {
            laserLockedRef.current = false;
          }
        }

        // 2. Individual R1 / R2 Repulsor Firing
        const fireInterval = diff === 'hard' ? 165 : diff === 'easy' ? 125 : 140;
        if (!def.isLaserFiring) {
          if ((leftPalmOpen || bothOpenSpecial) && now - lastLeftShotRef.current >= fireInterval) {
            lastLeftShotRef.current = now;
            fireRepulsor(def, 'left', now);
          }
          if ((rightPalmOpen || bothOpenSpecial) && now - lastRightShotRef.current >= fireInterval) {
            lastRightShotRef.current = now;
            fireRepulsor(def, 'right', now);
          }
        }

        // 3. Continuous Twin Overdrive Laser Corridor Damage
        const projs = projectilesRef.current;
        if (def.isLaserFiring) {
          const beamHalfWidth = 34;
          const beamDps = 215;

          // Clear enemy projectiles in beam in-place
          for (let i = projs.length - 1; i >= 0; i--) {
            const p = projs[i];
            if (!p.isPlayer && Math.abs(p.x - def.x) <= beamHalfWidth) {
              projs.splice(i, 1);
            }
          }

          for (let i = enemies.length - 1; i >= 0; i--) {
            const enemy = enemies[i];
            if (Math.abs(enemy.x - def.x) <= beamHalfWidth + enemy.width * 0.45 && enemy.y < def.y - 16) {
              enemy.health -= beamDps * dt;
              enemy.hitFlash = 0.85;

              if (enemy.type === 'boss') {
                bossHpRef.current = Math.max(0, Math.round(enemy.health));
                bossDirtyRef.current = true;
              }

              if (Math.random() < 0.25) {
                pushParticle({
                  id: '',
                  x: enemy.x + (Math.random() - 0.5) * 20,
                  y: enemy.y + enemy.height * 0.25,
                  vx: (Math.random() - 0.5) * 220,
                  vy: 60 + Math.random() * 120,
                  radius: 2.2,
                  color: '#fbbf24',
                  alpha: 1,
                  decay: 4,
                  style: 'spark'
                });
              }

              if (enemy.health <= 0) {
                handleEnemyDefeated(enemy, true);
                enemies.splice(i, 1);
              }
            }
          }
        }

        // 4. Spawn enemies
        const diffMod = diff === 'hard' ? -0.3 : diff === 'easy' ? 0.35 : 0;
        const spawnInterval = Math.max(0.58, 1.75 - waveRef.current * 0.15 + diffMod);

        spawnTimerRef.current += dt;
        if (spawnTimerRef.current >= spawnInterval) {
          spawnTimerRef.current = 0;

          if (!bossActiveRef.current) {
            const r = Math.random();
            const allowRusher = waveRef.current >= 2 || scoreRef.current >= 450;
            const type: 'raider' | 'brute' | 'rusher' =
              allowRusher && r > 0.75 ? 'rusher' : r > 0.58 ? 'brute' : 'raider';

            const spawnX = 64 + Math.random() * Math.max(100, width - 128);
            let color = '#fb7185';
            let health = 24;
            let points = 100;
            let speed = 78 + Math.random() * 40;

            if (type === 'brute') {
              color = '#a78bfa';
              health = 66;
              points = 250;
              speed = 46 + Math.random() * 24;
            } else if (type === 'rusher') {
              color = '#f43f5e';
              health = 24;
              points = 200;
              speed = 132 + Math.random() * 48;
            }

            health += (waveRef.current - 1) * 12;
            points += (waveRef.current - 1) * 25;

            enemies.push({
              id: String(nextEntityIdRef.current++),
              x: spawnX,
              y: -34,
              vx: (Math.random() - 0.5) * (type === 'rusher' ? 35 : 22),
              vy: speed,
              width: type === 'brute' ? 46 : type === 'rusher' ? 30 : 36,
              height: type === 'brute' ? 42 : type === 'rusher' ? 34 : 30,
              type,
              health,
              maxHealth: health,
              points,
              color,
              shootCooldown: 1.5 + Math.random() * 2.2,
              speed,
              pulseTimer: Math.random() * 6,
              hitFlash: 0
            });
          }
        }

        // Boss spawn
        if (!bossActiveRef.current && scoreRef.current >= nextBossScoreRef.current) {
          const bossMaxHp = 750 + waveRef.current * 280;
          bossActiveRef.current = true;
          bossHpRef.current = bossMaxHp;
          bossMaxHpRef.current = bossMaxHp;
          bossDirtyRef.current = true;
          playSynthSound('boss');
          addFloatingText(width / 2, height * 0.28, 'SIEGE DREADNOUGHT INCOMING', '#f59e0b', 17);

          enemies.push({
            id: String(nextEntityIdRef.current++),
            x: width / 2,
            y: -90,
            vx: 72 + waveRef.current * 12,
            vy: 38,
            width: 164,
            height: 86,
            type: 'boss',
            health: bossMaxHp,
            maxHealth: bossMaxHp,
            points: 1500 + waveRef.current * 350,
            color: '#f59e0b',
            shootCooldown: 1.6,
            speed: 72,
            pulseTimer: 0,
            hitFlash: 0
          });
        }

        // 5. Move projectiles in-place
        for (let i = projs.length - 1; i >= 0; i--) {
          const p = projs[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.x < -24 || p.x > width + 24 || p.y < -24 || p.y > height + 24) {
            projs.splice(i, 1);
          }
        }

        // 6. Move enemies & Dead Line breach check in-place
        for (let i = enemies.length - 1; i >= 0; i--) {
          const enemy = enemies[i];
          enemy.pulseTimer += dt * 4.5;
          enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 5);

          if (enemy.type === 'boss') {
            const hoverY = Math.min(165, height * 0.24);
            if (enemy.y < hoverY) {
              enemy.y += enemy.vy * dt;
            } else {
              enemy.y = hoverY + Math.sin(enemy.pulseTimer * 0.45) * 16;
              enemy.x += enemy.vx * dt;
              if (enemy.x < 115) {
                enemy.x = 115;
                enemy.vx = Math.abs(enemy.vx);
              } else if (enemy.x > width - 115) {
                enemy.x = width - 115;
                enemy.vx = -Math.abs(enemy.vx);
              }
            }

            enemy.shootCooldown -= dt;
            if (enemy.shootCooldown <= 0) {
              enemy.shootCooldown = diff === 'hard' ? 1.15 : diff === 'easy' ? 2.1 : 1.55;
              const spread = diff === 'hard' ? 7 : 5;
              const bSpeed = 250 + waveRef.current * 14;
              for (let s = 0; s < spread; s++) {
                const ang = Math.PI / 2 + (s - (spread - 1) / 2) * 0.24;
                projs.push({
                  id: String(nextEntityIdRef.current++),
                  x: enemy.x,
                  y: enemy.y + 26,
                  vx: Math.cos(ang) * bSpeed,
                  vy: Math.sin(ang) * bSpeed,
                  radius: 5,
                  damage: 12,
                  color: '#f59e0b',
                  isPlayer: false
                });
              }
            }
            continue;
          }

          enemy.y += enemy.vy * dt;
          enemy.x += enemy.vx * dt;
          if (enemy.x < 40) {
            enemy.x = 40;
            enemy.vx = Math.abs(enemy.vx);
          } else if (enemy.x > width - 40) {
            enemy.x = width - 40;
            enemy.vx = -Math.abs(enemy.vx);
          }

          if (enemy.type === 'brute') {
            enemy.shootCooldown -= dt;
            if (enemy.shootCooldown <= 0) {
              enemy.shootCooldown = 2.6 + Math.random() * 2.0;
              projs.push({
                id: String(nextEntityIdRef.current++),
                x: enemy.x,
                y: enemy.y + 18,
                vx: 0,
                vy: 270,
                radius: 5,
                damage: 12,
                color: '#a78bfa',
                isPlayer: false
              });
            }
          }

          if (enemy.y + enemy.height * 0.5 >= deadLineY) {
            const breachDmg = enemy.type === 'brute' ? 20 : 12;
            applyPerimeterDamage(breachDmg, true);
            addFloatingText(enemy.x, deadLineY - 14, `BREACH -${breachDmg}%`, '#fb7185', 14);
            for (let k = 0; k < 8; k++) {
              const a = Math.random() * Math.PI * 2;
              pushParticle({
                id: '',
                x: enemy.x,
                y: deadLineY,
                vx: Math.cos(a) * 180,
                vy: Math.sin(a) * 130 - 40,
                radius: 2.5,
                color: '#f43f5e',
                alpha: 1,
                decay: 2,
                style: 'spark'
              });
            }
            enemies.splice(i, 1);
          }
        }

        // 7. Projectile collisions in-place
        for (let i = projs.length - 1; i >= 0; i--) {
          const proj = projs[i];
          if (proj.isPlayer) {
            let hit = false;
            for (let j = enemies.length - 1; j >= 0; j--) {
              const enemy = enemies[j];
              const hitRadius = enemy.type === 'boss' ? 74 : enemy.width * 0.58 + 7;
              if (getDistance2D(proj, enemy) < hitRadius) {
                enemy.health -= proj.damage;
                enemy.hitFlash = 1;
                playSynthSound('hit');

                if (enemy.type === 'boss') {
                  bossHpRef.current = Math.max(0, Math.round(enemy.health));
                  bossDirtyRef.current = true;
                }

                for (let k = 0; k < 3; k++) {
                  pushParticle({
                    id: '',
                    x: proj.x,
                    y: proj.y,
                    vx: (Math.random() - 0.5) * 160,
                    vy: (Math.random() - 0.5) * 160,
                    radius: 2,
                    color: proj.color,
                    alpha: 1,
                    decay: 3.8,
                    style: 'spark'
                  });
                }

                if (enemy.health <= 0) {
                  handleEnemyDefeated(enemy, false);
                  enemies.splice(j, 1);
                }
                hit = true;
                break;
              }
            }
            if (hit) projs.splice(i, 1);
          } else if (getDistance2D(proj, def) < 34) {
            applyPerimeterDamage(proj.damage, false);
            projs.splice(i, 1);
          }
        }

        // 8. Combat clock & single throttled 10Hz HUD sync
        secondsAccum += dt;
        if (secondsAccum >= 1) {
          secondsAccum -= 1;
          elapsedTimeRef.current += 1;
          statsDirtyRef.current = true;
        }

        if (now - lastHudSyncRef.current >= 100) {
          lastHudSyncRef.current = now;
          const roundedEnergy = Math.round(def.laserEnergy);
          if (roundedEnergy !== lastEnergyHudValRef.current) {
            lastEnergyHudValRef.current = roundedEnergy;
            setLaserEnergy(roundedEnergy);
          }
          if (def.isLaserFiring !== lastLaserHudValRef.current) {
            lastLaserHudValRef.current = def.isLaserFiring;
            setIsLaserActiveHud(def.isLaserFiring);
          }
          if (statsDirtyRef.current) {
            flushStatsHud();
          }
          if (bossDirtyRef.current) {
            bossDirtyRef.current = false;
            setBossHud({
              active: bossActiveRef.current,
              hp: bossHpRef.current,
              maxHp: bossMaxHpRef.current
            });
          }
        }
      }

      // === FAST ZERO-SHADOW RENDER PASS ===
      drawTwinLaserBeam(ctx, def, now);

      const projs = projectilesRef.current;
      for (let i = 0; i < projs.length; i++) {
        const proj = projs[i];
        if (proj.isPlayer) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.3)';
          ctx.fillRect(proj.x - 5, proj.y - 12, 10, 24);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(proj.x - 2.5, proj.y - 10, 5, 20);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(proj.x - 1, proj.y - 7, 2, 13);
        } else {
          ctx.fillStyle = proj.color;
          ctx.beginPath();
          ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (let i = 0; i < enemies.length; i++) {
        drawEnemy(ctx, enemies[i]);
      }

      const parts = particlesRef.current;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (status !== 'paused') {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.alpha -= p.decay * dt;
          if (p.style === 'shockwave' && p.maxRadius) {
            p.radius += (p.maxRadius - p.radius) * Math.min(1, 10 * dt);
          }
        }
        if (p.alpha <= 0) {
          parts.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.alpha;
        if (p.style === 'shockwave') {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - p.radius, p.y - p.radius, p.radius * 2, p.radius * 2);
        }
      }
      ctx.globalAlpha = 1;

      drawDefender(ctx, def, now);
      drawHandLaneMarkers(ctx, track, width, height);

      const texts = floatingTextsRef.current;
      ctx.textAlign = 'center';
      for (let i = texts.length - 1; i >= 0; i--) {
        const ft = texts[i];
        if (status !== 'paused') {
          ft.y += ft.vy * dt;
          ft.alpha -= 1.15 * dt;
        }
        if (ft.alpha <= 0) {
          texts.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = ft.alpha;
        ctx.font = `700 ${ft.size}px "JetBrains Mono", monospace`;
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
      }
      ctx.globalAlpha = 1;

      ctx.restore();
      animFrame = requestAnimationFrame(tick);
    };

    animFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animFrame);
  }, [flushStatsHud, playSynthSound, setGameStatus]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerRef.current.x = e.clientX;
    pointerRef.current.active = true;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    ensureAudioInit();
    pointerRef.current.x = e.clientX;
    pointerRef.current.active = true;
    if (e.button === 2) pointerRef.current.rightDown = true;
    else pointerRef.current.leftDown = true;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) pointerRef.current.rightDown = false;
    else pointerRef.current.leftDown = false;
  };

  const shieldStatusLabel =
    playerShield > 55 ? 'Stable' : playerShield > 25 ? 'Caution' : 'Critical';
  const shieldColorClass =
    playerShield > 55 ? 'bg-sky-400' : playerShield > 25 ? 'bg-amber-400' : 'bg-rose-500';
  const laserStatusLabel = isLaserActiveHud
    ? 'Firing'
    : laserEnergy >= 25
      ? 'Ready'
      : 'Recharging';

  return (
    <div className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#060913] text-slate-100 select-none">
      {/* FULL-SCREEN LIVE ARENA CANVAS */}
      <canvas
        id="galaxy_canvas"
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          pointerRef.current.leftDown = false;
          pointerRef.current.rightDown = false;
        }}
        onContextMenu={e => e.preventDefault()}
        className="block w-full h-full cursor-crosshair touch-none"
      />

      {/* === TOP HUD BAR (Zero backdrop-blur during active play for locked 60fps!) === */}
      <div className="fixed top-4 inset-x-4 z-20 flex items-start justify-between gap-4 pointer-events-none">
        {gameStatus === 'playing' || gameStatus === 'paused' ? (
          <div className="pointer-events-auto flex items-center gap-4 px-4 py-2 rounded-xl bg-slate-950/88 border border-white/12 font-mono tabular-nums text-sm">
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-sans text-slate-400">Score</span>
              <span className="text-base font-bold text-sky-400">
                {stats.score.toLocaleString()}
              </span>
            </div>
            <span className="text-slate-600" aria-hidden="true">
              ·
            </span>
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-sans text-slate-400">Wave</span>
              <span className="text-base font-bold text-slate-100">{stats.wave}</span>
            </div>
            <span className="hidden sm:inline text-slate-600" aria-hidden="true">
              ·
            </span>
            <div className="hidden sm:flex items-baseline gap-2">
              <span className="text-xs font-sans text-slate-400">Best</span>
              <span className="text-sm font-semibold text-slate-300">
                {stats.highScore.toLocaleString()}
              </span>
            </div>
          </div>
        ) : (
          <div className="pointer-events-auto px-3.5 py-2 rounded-xl bg-slate-950/85 border border-white/12">
            <span className="font-display font-bold tracking-tight text-sm text-slate-100 whitespace-nowrap">
              Gesture Defender
            </span>
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-2">
          {(gameStatus === 'playing' || gameStatus === 'paused') && (
            <button
              type="button"
              id="btn_pause_toggle"
              onClick={() => setGameStatus(gameStatus === 'playing' ? 'paused' : 'playing')}
              className="h-10 px-3 rounded-xl bg-slate-950/88 hover:bg-slate-900 border border-white/12 text-slate-200 flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              aria-label={gameStatus === 'playing' ? 'Pause game' : 'Resume game'}
              title={gameStatus === 'playing' ? 'Pause (P)' : 'Resume (P)'}
            >
              {gameStatus === 'playing' ? (
                <>
                  <Pause className="w-4 h-4" />
                  <span className="hidden md:inline">Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 text-sky-400" />
                  <span className="hidden md:inline">Resume</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            id="btn_camera_toggle"
            onClick={cameraEnabled ? stopCamera : startCamera}
            className={`h-10 px-3 rounded-xl border flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              cameraEnabled
                ? 'bg-slate-950/88 hover:bg-slate-900 border-emerald-400/30 text-emerald-300'
                : 'bg-slate-950/88 hover:bg-slate-900 border-white/12 text-slate-300'
            }`}
            title={cameraEnabled ? 'Turn off background camera tracking' : 'Enable background camera tracking'}
          >
            {cameraEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4 text-slate-400" />}
            <span className="hidden sm:inline">
              {cameraEnabled
                ? handHud.handCount > 0
                  ? `${handHud.handCount === 2 ? '2 Hands' : '1 Hand'} Locked`
                  : 'Camera Active'
                : 'Enable Camera'}
            </span>
          </button>

          {cameraEnabled && (
            <button
              type="button"
              id="btn_preview_toggle"
              onClick={onToggleCameraPreview}
              className={`h-10 w-10 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                showCameraPreview
                  ? 'bg-sky-500/20 border-sky-400/40 text-sky-300'
                  : 'bg-slate-950/88 hover:bg-slate-900 border-white/12 text-slate-300'
              }`}
              aria-label={showCameraPreview ? 'Hide camera preview' : 'Show camera preview'}
              title={showCameraPreview ? 'Hide camera preview' : 'Peek R1/R2 camera preview'}
            >
              {showCameraPreview ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
          )}

          <button
            type="button"
            id="btn_toggle_volume"
            onClick={() => {
              ensureAudioInit();
              setSoundEnabled(prev => !prev);
            }}
            className="h-10 w-10 rounded-xl bg-slate-950/88 hover:bg-slate-900 border border-white/12 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
            title={soundEnabled ? 'Mute (M)' : 'Unmute (M)'}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-sky-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
          </button>

          <button
            type="button"
            id="btn_toggle_fullscreen"
            onClick={toggleFullscreen}
            className="h-10 w-10 rounded-xl bg-slate-950/88 hover:bg-slate-900 border border-white/12 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* === BOSS HEALTH BAR === */}
      {gameStatus === 'playing' && bossHud.active && (
        <div className="fixed top-16 sm:top-4 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-2rem)] max-w-sm pointer-events-none animate-slide-down">
          <div className="px-4 py-2.5 rounded-xl bg-slate-950/90 border border-amber-400/35 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="font-sans font-semibold text-amber-300">
                Siege Dreadnought · Wave {stats.wave}
              </span>
              <span className="text-amber-200">
                {bossHud.hp} / {bossHud.maxHp} HP
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-100"
                style={{ width: `${Math.max(0, (bossHud.hp / bossHud.maxHp) * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* === BOTTOM HUD BAR (PLAYING) === */}
      {gameStatus === 'playing' && (
        <div className="fixed bottom-4 inset-x-4 z-20 flex flex-wrap items-end justify-between gap-4 pointer-events-none">
          <div className="flex flex-col sm:flex-row gap-3 sm:gap-5 px-4 py-2.5 rounded-xl bg-slate-950/88 border border-white/12 min-w-[270px]">
            <div className="space-y-1.5 min-w-[148px]">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300 font-medium">Line Shield</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {playerShield}% · {shieldStatusLabel}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800/90 overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${shieldColorClass}`}
                  style={{ width: `${playerShield}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5 min-w-[156px]">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300 font-medium">Twin Laser</span>
                <span
                  className={`font-mono tabular-nums ${
                    isLaserActiveHud
                      ? 'text-amber-300 font-semibold'
                      : laserEnergy >= 25
                        ? 'text-sky-300'
                        : 'text-slate-400'
                  }`}
                >
                  {laserEnergy}% · {laserStatusLabel}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800/90 overflow-hidden">
                <div
                  className={`h-full transition-all duration-100 ${
                    isLaserActiveHud ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${laserEnergy}%` }}
                />
              </div>
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl bg-slate-950/88 border border-white/12 flex items-center gap-2.5 text-xs">
            <Hand
              className={`w-4 h-4 shrink-0 ${
                handHud.bothOpen
                  ? 'text-amber-400'
                  : handHud.handCount > 0
                    ? 'text-sky-400'
                    : 'text-slate-400'
              }`}
            />
            {cameraEnabled ? (
              handHud.bothOpen ? (
                <span className="font-semibold text-amber-300 whitespace-nowrap">
                  R1 + R2 Open · Twin Laser
                </span>
              ) : handHud.handCount > 0 ? (
                <div className="flex items-center gap-2 whitespace-nowrap font-mono">
                  <span className={handHud.leftState === 'open' ? 'text-sky-300 font-semibold' : 'text-slate-400'}>
                    R1 {handHud.leftState === 'open' ? 'Fire' : handHud.leftState === 'ready' ? 'Hold' : 'Off'}
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className={handHud.rightState === 'open' ? 'text-sky-300 font-semibold' : 'text-slate-400'}>
                    R2 {handHud.rightState === 'open' ? 'Fire' : handHud.rightState === 'ready' ? 'Hold' : 'Off'}
                  </span>
                </div>
              ) : (
                <span className="text-slate-300 whitespace-nowrap">
                  Raise left/right open palm · or use mouse/keys
                </span>
              )
            ) : (
              <span className="text-slate-300 whitespace-nowrap">
                Mouse/A-D Move · L/R Click R1/R2 · Space Laser
              </span>
            )}
          </div>
        </div>
      )}

      {/* === TITLE SCREEN OVERLAY === */}
      {gameStatus === 'title' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/55 animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/92 border border-white/12 p-6 sm:p-8 shadow-2xl space-y-5">
            <div className="space-y-2 text-center">
              <div className="text-xs font-medium text-sky-400 tracking-wide">
                Dual-Repulsor Dead Line Defense
              </div>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                Gesture Defender
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed max-w-md mx-auto">
                Hold the Dead Line with two-hand repulsor controls running silently in the background. Stop every wave before they cross.
              </p>
            </div>

            <div className="divide-y divide-white/8 border-y border-white/10 text-left">
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-slate-100">Extend Left / Right Arm</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Glide Defender left or right
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-sky-300">Left Open Palm (R1)</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Fire Left Repulsor straight up
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-sky-300">Right Open Palm (R2)</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Fire Right Repulsor straight up
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-amber-300">Both Palms Open</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Unleash Twin Overdrive Laser
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-slate-400">Difficulty</span>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-white/10">
                {(['easy', 'normal', 'hard'] as const).map(diff => (
                  <button
                    key={diff}
                    type="button"
                    id={`btn_diff_${diff}`}
                    onClick={() => setDifficulty(diff)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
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

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                id="btn_play_start"
                onClick={restartGame}
                className="flex-1 h-12 px-6 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                {gestureLaunchProgress > 0.05
                  ? `Launching (${Math.round(gestureLaunchProgress * 100)}%)`
                  : 'Start Game'}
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

            <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
              <span>
                {cameraEnabled
                  ? handHud.bothOpen
                    ? 'Both palms detected · Hold briefly to launch'
                    : handHud.handCount > 0
                      ? `Background camera tracking ${handHud.handCount === 2 ? 'both hands' : '1 hand'}`
                      : 'Background camera active · Raise both open palms to launch'
                  : trackingStatus === 'loading'
                    ? statusMessage
                    : 'Camera paused · Mouse & keyboard ready'}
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
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/65 animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/95 border border-white/12 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-bold text-white">How to Play</h2>
              <p className="text-sm text-slate-400">
                Defend the Dead Line using both hands in front of your webcam — no camera box blocks the screen.
              </p>
            </div>

            <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
              <div className="space-y-1.5">
                <h3 className="font-semibold text-slate-100">Dual-Hand Repulsor Controls</h3>
                <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
                  <li>
                    <strong className="text-slate-100">Move Left or Right:</strong> Reach or shift your raised hand toward the side you want your defender to glide.
                  </li>
                  <li>
                    <strong className="text-sky-300">Open Left or Right Palm:</strong> Fires that side&apos;s Repulsor cannon (R1 or R2) straight ahead.
                  </li>
                  <li>
                    <strong className="text-amber-300">Open Both Palms Together:</strong> Fires the Twin Overdrive Laser beam — sweep both hands left and right to slice entire waves!
                  </li>
                  <li>
                    <strong className="text-slate-100">Close Fist(s):</strong> Reposition without firing while recharging Twin Laser energy faster.
                  </li>
                </ul>
              </div>

              <div className="space-y-1.5 border-t border-white/10 pt-4">
                <h3 className="font-semibold text-slate-100">Mouse &amp; Keyboard Fallback</h3>
                <p className="text-slate-400">
                  Move with Mouse or A/D / Arrows. Left-Click or Q fires R1, Right-Click or E fires R2, and Space (or both clicks) unleashes the Twin Overdrive Laser. Press P or Esc to pause.
                </p>
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                id="btn_back_title"
                onClick={() => setGameStatus('title')}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Back
              </button>
              <button
                type="button"
                id="btn_start_direct"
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
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 bg-slate-950/65 animate-fade-in">
          <div className="w-full max-w-sm rounded-2xl bg-slate-950/95 border border-white/12 p-6 sm:p-7 shadow-2xl space-y-6 text-center">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-white">Game Paused</h2>
              <p className="text-sm text-slate-400 font-mono tabular-nums">
                Score {stats.score.toLocaleString()} · Wave {stats.wave}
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

      {/* === GAME OVER OVERLAY === */}
      {gameStatus === 'gameover' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/75 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/95 border border-white/12 p-6 sm:p-8 shadow-2xl space-y-6 text-center">
            <div className="space-y-1.5">
              {isNewHighScore && (
                <div className="text-xs font-semibold text-amber-400">New High Score</div>
              )}
              <h2 className="font-display text-3xl font-bold text-white">Dead Line Breached</h2>
              <p className="text-sm text-slate-400">
                Your perimeter fell during Wave {stats.wave}.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 py-4 border-y border-white/10 text-left font-mono tabular-nums">
              <div>
                <div className="text-xs font-sans text-slate-400">Final Score</div>
                <div className="text-2xl font-bold text-sky-400">
                  {stats.score.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Best Score</div>
                <div className="text-2xl font-bold text-slate-100">
                  {stats.highScore.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Enemies Defeated</div>
                <div className="text-lg font-semibold text-emerald-400">
                  {stats.enemiesDefeated}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-400">Time Held</div>
                <div className="text-lg font-semibold text-slate-200">
                  {formatTime(stats.elapsedTime)}
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                id="btn_gameover_back"
                onClick={() => setGameStatus('title')}
                className="flex-1 h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-200 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Main Menu
              </button>
              <button
                type="button"
                id="btn_gameover_retry"
                onClick={restartGame}
                className="flex-1 h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Play Again
              </button>
            </div>

            <div className="pt-1 text-xs text-slate-500">
              Created by Member of Multiverse (Aaditya Wahal) · All rights reserved under Webtigo Group
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
