import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Difficulty,
  Enemy,
  FloatingText,
  GameStats,
  GameStatus,
  GestureType,
  Particle,
  Projectile,
  SpaceShipState,
  TrackingResult,
  TrackingStatus
} from '../types';
import { getDistance2D, lerp } from '../gestureLogic';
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
  VolumeX,
  Hand
} from 'lucide-react';

interface GameCanvasProps {
  trackingResultRef: React.MutableRefObject<TrackingResult | null>;
  trackingStatus: TrackingStatus;
  statusMessage: string;
  cameraEnabled: boolean;
  handDetected: boolean;
  detectedGesture: GestureType;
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

const GESTURE_LABELS: Record<GestureType, { name: string; action: string }> = {
  [GestureType.NONE]: { name: 'Standby', action: 'Show hand' },
  [GestureType.INDEX_POINTING]: { name: 'Pointer', action: 'Piloting' },
  [GestureType.FINGER_GUN]: { name: 'Finger Gun', action: 'Firing' },
  [GestureType.OPEN_PALM]: { name: 'Open Palm', action: 'Charging' },
  [GestureType.CLOSED_FIST]: { name: 'Closed Fist', action: 'Detonate' }
};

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
    // Ignore storage quota / sandbox restrictions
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
  handDetected,
  detectedGesture,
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

  // Synced HUD state (only updated when discrete HUD numbers change)
  const [stats, setStats] = useState<GameStats>(() => ({
    score: 0,
    highScore: readHighScore(),
    wave: 1,
    enemiesDefeated: 0,
    bombsDetonated: 0,
    projectilesFired: 0,
    elapsedTime: 0
  }));

  const [playerShield, setPlayerShield] = useState<number>(100);
  const [chargeProgress, setChargeProgress] = useState<number>(0);
  const [bossHud, setBossHud] = useState<{ active: boolean; hp: number; maxHp: number }>({
    active: false,
    hp: 0,
    maxHp: 1
  });

  // Mutable simulation refs so the 60fps loop never suffers from stale closures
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

  const pShipRef = useRef<SpaceShipState>({
    x: viewportRef.current.width / 2,
    y: viewportRef.current.height * 0.78,
    targetX: viewportRef.current.width / 2,
    targetY: viewportRef.current.height * 0.78,
    vx: 0,
    vy: 0,
    width: 52,
    height: 52,
    shield: 100,
    chargeProgress: 0,
    isCharging: false,
    hitFlash: 0,
    aimAngle: -Math.PI / 2
  });

  const scoreRef = useRef<number>(0);
  const highScoreRef = useRef<number>(readHighScore());
  const waveRef = useRef<number>(1);
  const enemiesDefeatedRef = useRef<number>(0);
  const bombsDetonatedRef = useRef<number>(0);
  const projectilesFiredRef = useRef<number>(0);
  const elapsedTimeRef = useRef<number>(0);
  const shieldRef = useRef<number>(100);
  const bossActiveRef = useRef<boolean>(false);
  const nextBossScoreRef = useRef<number>(1800);

  const projectilesRef = useRef<Projectile[]>([]);
  const enemiesRef = useRef<Enemy[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const floatingTextsRef = useRef<FloatingText[]>([]);
  const starsRef = useRef<Star[]>([]);

  const screenShakeRef = useRef<number>(0);
  const lastShotTimeRef = useRef<number>(0);
  const spawnTimerRef = useRef<number>(0);
  const lastHudChargeSyncRef = useRef<number>(0);

  // Seamless mouse & keyboard fallback inputs when no hand is currently in camera view
  const pointerRef = useRef<{
    x: number;
    y: number;
    active: boolean;
    firing: boolean;
    charging: boolean;
    detonateQueued: boolean;
  }>({
    x: viewportRef.current.width / 2,
    y: viewportRef.current.height * 0.78,
    active: false,
    firing: false,
    charging: false,
    detonateQueued: false
  });

  const keysRef = useRef<Set<string>>(new Set());

  const ensureAudioInit = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        const AudioCtor =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    (type: 'laser' | 'hit' | 'charge' | 'detonate' | 'damage' | 'boss' | 'victory') => {
      if (!soundEnabledRef.current) return;
      try {
        if (!audioCtxRef.current) {
          const AudioCtor =
            window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtor) return;
          audioCtxRef.current = new AudioCtor();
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

        if (type === 'laser') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(520, now);
          osc.frequency.exponentialRampToValueAtTime(140, now + 0.11);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
          osc.start(now);
          osc.stop(now + 0.11);
        } else if (type === 'hit') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(180, now);
          osc.frequency.exponentialRampToValueAtTime(45, now + 0.09);
          gain.gain.setValueAtTime(0.14, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
          osc.start(now);
          osc.stop(now + 0.09);
        } else if (type === 'charge') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(340 + pShipRef.current.chargeProgress * 380, now);
          osc.frequency.exponentialRampToValueAtTime(680 + pShipRef.current.chargeProgress * 420, now + 0.07);
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
          osc.start(now);
          osc.stop(now + 0.07);
        } else if (type === 'detonate') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(135, now);
          osc.frequency.exponentialRampToValueAtTime(22, now + 0.75);
          gain.gain.setValueAtTime(0.32, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
          osc.start(now);
          osc.stop(now + 0.75);

          const sub = ctx.createOscillator();
          const subGain = ctx.createGain();
          sub.connect(subGain);
          subGain.connect(ctx.destination);
          sub.type = 'square';
          sub.frequency.setValueAtTime(60, now);
          sub.frequency.exponentialRampToValueAtTime(14, now + 0.9);
          subGain.gain.setValueAtTime(0.18, now);
          subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
          sub.start(now);
          sub.stop(now + 0.9);
        } else if (type === 'damage') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(190, now);
          osc.frequency.linearRampToValueAtTime(55, now + 0.28);
          gain.gain.setValueAtTime(0.24, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
          osc.start(now);
          osc.stop(now + 0.28);
        } else if (type === 'boss') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(220, now);
          osc.frequency.setValueAtTime(165, now + 0.16);
          osc.frequency.setValueAtTime(220, now + 0.32);
          gain.gain.setValueAtTime(0.16, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
          osc.start(now);
          osc.stop(now + 0.55);
        } else if (type === 'victory') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(329.63, now);
          osc.frequency.setValueAtTime(392.0, now + 0.12);
          osc.frequency.setValueAtTime(523.25, now + 0.24);
          osc.frequency.setValueAtTime(659.25, now + 0.36);
          gain.gain.setValueAtTime(0.16, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
          osc.start(now);
          osc.stop(now + 0.65);
        }
      } catch {
        // Ignore transient Web Audio errors
      }
    },
    []
  );

  const syncStatsHud = useCallback(() => {
    setStats({
      score: scoreRef.current,
      highScore: highScoreRef.current,
      wave: waveRef.current,
      enemiesDefeated: enemiesDefeatedRef.current,
      bombsDetonated: bombsDetonatedRef.current,
      projectilesFired: projectilesFiredRef.current,
      elapsedTime: elapsedTimeRef.current
    });
  }, []);

  const restartGame = useCallback(() => {
    ensureAudioInit();

    const { width, height } = viewportRef.current;

    projectilesRef.current = [];
    enemiesRef.current = [];
    particlesRef.current = [];
    floatingTextsRef.current = [];
    screenShakeRef.current = 0;
    lastShotTimeRef.current = 0;
    spawnTimerRef.current = 0;

    scoreRef.current = 0;
    waveRef.current = 1;
    enemiesDefeatedRef.current = 0;
    bombsDetonatedRef.current = 0;
    projectilesFiredRef.current = 0;
    elapsedTimeRef.current = 0;
    shieldRef.current = 100;
    bossActiveRef.current = false;
    nextBossScoreRef.current = 1800;

    pShipRef.current = {
      x: width / 2,
      y: height * 0.78,
      targetX: width / 2,
      targetY: height * 0.78,
      vx: 0,
      vy: 0,
      width: 52,
      height: 52,
      shield: 100,
      chargeProgress: 0,
      isCharging: false,
      hitFlash: 0,
      aimAngle: -Math.PI / 2
    };

    setIsNewHighScore(false);
    setPlayerShield(100);
    setChargeProgress(0);
    setBossHud({ active: false, hp: 0, maxHp: 1 });
    syncStatsHud();
    setGameStatus('playing');
  }, [ensureAudioInit, setGameStatus, syncStatsHud]);

  // Toggle native browser fullscreen safely
  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted inside some preview iframes
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Hold Finger Gun for 0.65s on the Title screen to launch hands-free!
  useEffect(() => {
    if (gameStatus !== 'title' || !cameraEnabled || detectedGesture !== GestureType.FINGER_GUN) {
      setGestureLaunchProgress(0);
      return;
    }

    const start = performance.now();
    const duration = 650;
    let frameId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      setGestureLaunchProgress(progress);
      if (progress >= 1) {
        restartGame();
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [gameStatus, cameraEnabled, detectedGesture, restartGame]);

  // Keyboard shortcuts + fallback keyboard/mouse listeners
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

      if (e.key === 'e' || e.key === 'E') {
        pointerRef.current.detonateQueued = true;
      }

      keysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      if (e.key === 'Shift' && pShipRef.current.chargeProgress >= 0.95) {
        pointerRef.current.detonateQueued = true;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [setGameStatus]);

  // Keep canvas matched to exact full viewport dimensions with crisp DPR scaling
  useEffect(() => {
    const buildStars = (w: number, h: number): Star[] => {
      const count = Math.min(220, Math.max(90, Math.floor((w * h) / 9500)));
      const list: Star[] = [];
      for (let i = 0; i < count; i++) {
        const layer = i % 3; // 0 = far, 1 = mid, 2 = near
        list.push({
          x: Math.random() * w,
          y: Math.random() * h,
          speed: layer === 0 ? 18 : layer === 1 ? 44 : 92,
          size: layer === 0 ? 0.9 : layer === 1 ? 1.4 : 2.1,
          alpha: layer === 0 ? 0.32 : layer === 1 ? 0.58 : 0.9,
          layer
        });
      }
      return list;
    };

    const handleResize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const prevW = viewportRef.current.width || window.innerWidth;
      const prevH = viewportRef.current.height || window.innerHeight;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      viewportRef.current = { width: w, height: h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      // Preserve ship relative coordinates proportionally on resize
      const ship = pShipRef.current;
      ship.x = (ship.x / prevW) * w;
      ship.y = (ship.y / prevH) * h;
      ship.targetX = (ship.targetX / prevW) * w;
      ship.targetY = (ship.targetY / prevH) * h;

      starsRef.current = buildStars(w, h);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Main continuous 60fps canvas simulation & rendering loop
  useEffect(() => {
    let animFrame = 0;
    let lastTime = performance.now();
    let secondsAccum = 0;

    const addFloatingText = (x: number, y: number, text: string, color: string, size = 13) => {
      floatingTextsRef.current.push({
        id: `ft_${Date.now()}_${Math.random()}`,
        x,
        y,
        text,
        color,
        alpha: 1,
        vy: -42,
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
      syncStatsHud();
    };

    const applyPlayerDamage = (amount: number) => {
      const next = Math.max(0, shieldRef.current - amount);
      shieldRef.current = next;
      pShipRef.current.shield = next;
      pShipRef.current.hitFlash = 1;
      setPlayerShield(next);
      playSynthSound('damage');
      screenShakeRef.current = Math.max(screenShakeRef.current, 0.55);

      if (next <= 0 && gameStatusRef.current === 'playing') {
        syncStatsHud();
        setGameStatus('gameover');
      }
    };

    const detonateHyperBomb = (ship: SpaceShipState, now: number) => {
      ship.chargeProgress = 0;
      setChargeProgress(0);
      screenShakeRef.current = 1.6;
      playSynthSound('detonate');
      addFloatingText(ship.x, ship.y - 48, 'HYPER-BOMB', '#f43f5e', 16);

      // Expanding concentric shockwave rings
      for (let i = 0; i < 3; i++) {
        particlesRef.current.push({
          id: `shock_${now}_${i}`,
          x: ship.x,
          y: ship.y,
          vx: 0,
          vy: 0,
          radius: 28 + i * 32,
          maxRadius: Math.max(viewportRef.current.width, viewportRef.current.height) * 0.95,
          color: i === 0 ? '#f43f5e' : '#38bdf8',
          alpha: 0.95 - i * 0.2,
          decay: 1.45,
          style: 'shockwave'
        });
      }

      // Radial burst sparks
      for (let i = 0; i < 65; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 130 + Math.random() * 520;
        particlesRef.current.push({
          id: `bomb_sp_${now}_${i}`,
          x: ship.x,
          y: ship.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: Math.random() * 3.5 + 1.5,
          color: i % 2 === 0 ? '#f43f5e' : '#38bdf8',
          alpha: 1,
          decay: 0.9 + Math.random() * 0.8,
          style: 'spark'
        });
      }

      // Clear enemy bullets too for true arcade payoff!
      projectilesRef.current = projectilesRef.current.filter(p => p.isPlayer);

      let defeated = 0;
      enemiesRef.current = enemiesRef.current
        .map(enemy => {
          if (enemy.type === 'boss') {
            const dmg = 420;
            enemy.health = Math.max(0, enemy.health - dmg);
            enemy.hitFlash = 1;
            setBossHud({ active: true, hp: enemy.health, maxHp: enemy.maxHealth });
            addFloatingText(enemy.x, enemy.y - 30, `-${dmg}`, '#f59e0b', 16);

            if (enemy.health <= 0) {
              bossActiveRef.current = false;
              waveRef.current += 1;
              nextBossScoreRef.current = scoreRef.current + 2200 + waveRef.current * 400;
              const healShield = Math.min(100, shieldRef.current + 25);
              shieldRef.current = healShield;
              setPlayerShield(healShield);
              setBossHud({ active: false, hp: 0, maxHp: 1 });
              playSynthSound('victory');
              awardScore(enemy.points, enemy.x, enemy.y, '#f59e0b');
              addFloatingText(
                viewportRef.current.width / 2,
                viewportRef.current.height * 0.32,
                `WAVE ${waveRef.current} · +25% SHIELD`,
                '#10b981',
                18
              );
              return null;
            }
            return enemy;
          }

          defeated += 1;
          awardScore(enemy.points, enemy.x, enemy.y, enemy.color);
          for (let k = 0; k < 12; k++) {
            const a = Math.random() * Math.PI * 2;
            const s = 60 + Math.random() * 210;
            particlesRef.current.push({
              id: `b_kill_${enemy.id}_${k}`,
              x: enemy.x,
              y: enemy.y,
              vx: Math.cos(a) * s,
              vy: Math.sin(a) * s,
              radius: Math.random() * 2.8 + 1.2,
              color: enemy.color,
              alpha: 1,
              decay: 1.4 + Math.random() * 1.1,
              style: 'spark'
            });
          }
          return null;
        })
        .filter(Boolean) as Enemy[];

      enemiesDefeatedRef.current += defeated;
      bombsDetonatedRef.current += 1;
      syncStatsHud();
    };

    const drawBackground = (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number, warpFactor: number) => {
      // Deep space gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#050811');
      bgGrad.addColorStop(0.55, '#080e1f');
      bgGrad.addColorStop(1, '#060a16');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle atmospheric nebula clouds
      const neb1 = ctx.createRadialGradient(w * 0.22, h * 0.24, 10, w * 0.22, h * 0.24, Math.max(w, h) * 0.42);
      neb1.addColorStop(0, 'rgba(56, 189, 248, 0.055)');
      neb1.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = neb1;
      ctx.fillRect(0, 0, w, h);

      const neb2 = ctx.createRadialGradient(w * 0.8, h * 0.72, 10, w * 0.8, h * 0.72, Math.max(w, h) * 0.45);
      neb2.addColorStop(0, 'rgba(99, 102, 241, 0.05)');
      neb2.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.fillStyle = neb2;
      ctx.fillRect(0, 0, w, h);

      // Ultra-subtle tactical sector grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.032)';
      ctx.lineWidth = 1;
      const gridStep = 64;
      ctx.beginPath();
      for (let x = gridStep; x < w; x += gridStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = gridStep; y < h; y += gridStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Multi-layer parallax starfield
      for (const star of starsRef.current) {
        star.y += star.speed * warpFactor * dt;
        if (star.y > h + 4) {
          star.y = -4;
          star.x = Math.random() * w;
        }
        ctx.fillStyle = `rgba(226, 232, 240, ${star.alpha})`;
        ctx.beginPath();
        if (warpFactor > 1.35 && star.layer === 2) {
          ctx.fillRect(star.x, star.y, star.size, star.size * 4.5);
        } else {
          ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const drawShip = (ctx: CanvasRenderingContext2D, ship: SpaceShipState, now: number, isFiring: boolean) => {
      ctx.save();
      ctx.translate(ship.x, ship.y);

      const roll = Math.max(-0.36, Math.min(0.36, (ship.targetX - ship.x) * 0.012));
      ctx.rotate(roll);

      const primaryColor = ship.hitFlash > 0.15 ? '#f43f5e' : ship.isCharging ? '#f43f5e' : '#38bdf8';

      // Twin engine glow
      const thrusterLen = 14 + Math.sin(now * 0.045) * 4 + (isFiring ? 5 : 0);
      const thrGrad = ctx.createLinearGradient(0, 18, 0, 18 + thrusterLen);
      thrGrad.addColorStop(0, primaryColor);
      thrGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = thrGrad;
      ctx.beginPath();
      ctx.moveTo(-10, 17);
      ctx.lineTo(-5, 17);
      ctx.lineTo(-7.5, 17 + thrusterLen);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(5, 17);
      ctx.lineTo(10, 17);
      ctx.lineTo(7.5, 17 + thrusterLen);
      ctx.closePath();
      ctx.fill();

      // Main starfighter hull
      ctx.shadowBlur = 14;
      ctx.shadowColor = primaryColor;
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 2.4;
      ctx.fillStyle = '#0c1326';

      ctx.beginPath();
      ctx.moveTo(0, -25);
      ctx.lineTo(8, -9);
      ctx.lineTo(26, 11);
      ctx.lineTo(14, 13);
      ctx.lineTo(10, 20);
      ctx.lineTo(4, 16);
      ctx.lineTo(-4, 16);
      ctx.lineTo(-10, 20);
      ctx.lineTo(-14, 13);
      ctx.lineTo(-26, 11);
      ctx.lineTo(-8, -9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner wing detail lines
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-7, -4);
      ctx.lineTo(-18, 9);
      ctx.moveTo(7, -4);
      ctx.lineTo(18, 9);
      ctx.stroke();

      // Cockpit canopy
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.ellipse(0, -4, 3.6, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Shield hit ripple
      if (ship.hitFlash > 0.05) {
        ctx.save();
        ctx.strokeStyle = `rgba(244, 63, 94, ${ship.hitFlash * 0.8})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(ship.x, ship.y, 34 + (1 - ship.hitFlash) * 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Hyper-Bomb charge ring
      if (ship.chargeProgress > 0.01) {
        ctx.save();
        ctx.translate(ship.x, ship.y);
        const ready = ship.chargeProgress >= 0.95;

        ctx.strokeStyle = ready ? '#f59e0b' : 'rgba(244, 63, 94, 0.25)';
        ctx.lineWidth = ready ? 3 : 2;
        ctx.beginPath();
        ctx.arc(0, 0, 44, 0, Math.PI * 2);
        ctx.stroke();

        if (!ready) {
          ctx.strokeStyle = '#f43f5e';
          ctx.shadowBlur = 10;
          ctx.shadowColor = '#f43f5e';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, 44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ship.chargeProgress);
          ctx.stroke();
        } else {
          ctx.fillStyle = '#f59e0b';
          ctx.font = '700 11px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText('CLENCH FIST', 0, -54);
        }
        ctx.restore();
      }
    };

    const drawHandReticle = (
      ctx: CanvasRenderingContext2D,
      trackData: TrackingResult | null,
      ship: SpaceShipState,
      w: number,
      h: number
    ) => {
      if (!cameraEnabledRef.current || !trackData?.cursorPosition) return;

      const rx = ship.targetX;
      const ry = ship.targetY;

      ctx.save();
      const accent =
        trackData.gesture === GestureType.FINGER_GUN
          ? '#38bdf8'
          : trackData.gesture === GestureType.OPEN_PALM
            ? '#f43f5e'
            : trackData.gesture === GestureType.CLOSED_FIST
              ? '#f59e0b'
              : 'rgba(148, 163, 184, 0.7)';

      // Subtle dashed tether from finger target to ship when moving rapidly
      if (getDistance2D({ x: ship.x, y: ship.y }, { x: rx, y: ry }) > 14) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(ship.x, ship.y);
        ctx.lineTo(rx, ry);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Minimal holographic tracking reticle at finger coordinate
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(rx, ry, 10, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawEnemy = (ctx: CanvasRenderingContext2D, enemy: Enemy) => {
      ctx.save();
      ctx.translate(enemy.x, enemy.y);

      const strokeCol = enemy.hitFlash > 0.15 ? '#ffffff' : enemy.color;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 2.4;
      ctx.fillStyle = 'rgba(10, 15, 30, 0.82)';
      ctx.shadowBlur = 10;
      ctx.shadowColor = enemy.color;

      if (enemy.type === 'boss') {
        ctx.beginPath();
        ctx.moveTo(-78, -18);
        ctx.lineTo(-46, -42);
        ctx.lineTo(46, -42);
        ctx.lineTo(78, -18);
        ctx.lineTo(56, 22);
        ctx.lineTo(24, 42);
        ctx.lineTo(-24, 42);
        ctx.lineTo(-56, 22);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Reactor core
        ctx.fillStyle = enemy.color;
        ctx.beginPath();
        ctx.arc(0, -10, 13 + Math.sin(enemy.pulseTimer) * 3.5, 0, Math.PI * 2);
        ctx.fill();

        // Twin plasma turrets
        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(-34, 14, 5.5, 0, Math.PI * 2);
        ctx.arc(34, 14, 5.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (enemy.type === 'bomber') {
        ctx.beginPath();
        ctx.moveTo(0, -21);
        ctx.lineTo(22, -4);
        ctx.lineTo(15, 18);
        ctx.lineTo(-15, 18);
        ctx.lineTo(-22, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 26 + Math.sin(enemy.pulseTimer) * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (enemy.type === 'kamikaze') {
        ctx.beginPath();
        ctx.moveTo(0, 18);
        ctx.lineTo(13, -15);
        ctx.lineTo(0, -6);
        ctx.lineTo(-13, -15);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#f43f5e';
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(0, -24 - Math.sin(enemy.pulseTimer) * 5);
        ctx.stroke();
      } else {
        // Scout saucer
        ctx.beginPath();
        ctx.ellipse(0, 0, 18, 9.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, -3, 6.5, Math.PI, 0);
        ctx.stroke();

        ctx.fillStyle = Math.sin(enemy.pulseTimer) > 0 ? enemy.color : 'rgba(16, 185, 129, 0.25)';
        ctx.beginPath();
        ctx.arc(-8, 3, 2.2, 0, Math.PI * 2);
        ctx.arc(8, 3, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Small health bar for damaged multi-hit non-boss enemies
      if (enemy.type !== 'boss' && enemy.health < enemy.maxHealth) {
        ctx.shadowBlur = 0;
        const barW = 30;
        const ratio = Math.max(0, enemy.health / enemy.maxHealth);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.fillRect(-barW / 2, -enemy.height / 2 - 11, barW, 3.5);
        ctx.fillStyle = enemy.color;
        ctx.fillRect(-barW / 2, -enemy.height / 2 - 11, barW * ratio, 3.5);
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const canvas = canvasRef.current;
      if (!canvas) {
        animFrame = requestAnimationFrame(tick);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        animFrame = requestAnimationFrame(tick);
        return;
      }

      const { width, height } = viewportRef.current;
      const dpr = canvas.width / Math.max(1, width);
      const status = gameStatusRef.current;
      const ship = pShipRef.current;
      const trackData = trackingResultRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Screen shake
      if (screenShakeRef.current > 0.02 && status === 'playing') {
        const sx = (Math.random() - 0.5) * screenShakeRef.current * 18;
        const sy = (Math.random() - 0.5) * screenShakeRef.current * 18;
        ctx.translate(sx, sy);
        screenShakeRef.current = lerp(screenShakeRef.current, 0, Math.min(1, 9 * dt));
      } else if (status !== 'playing') {
        screenShakeRef.current = 0;
      }

      const warp = status === 'playing' ? (ship.isCharging ? 1.8 : 1.15) : 0.45;
      drawBackground(ctx, width, height, dt, warp);

      // Update ship target position (live even on title screen so player feels immediate camera response!)
      const hasHand = Boolean(cameraEnabledRef.current && trackData?.cursorPosition);
      let activeGesture = GestureType.NONE;
      let isFiring = false;
      let isChargingInput = false;
      let triggerDetonate = false;

      if (status !== 'paused') {
        const pad = 34;

        if (hasHand && trackData?.cursorPosition) {
          activeGesture = trackData.gesture;

          // Expand central camera box slightly [0.08..0.92] -> full viewport [0..1] so corners are effortless to reach!
          const normX = Math.max(0, Math.min(1, (1 - trackData.cursorPosition.x - 0.08) / 0.84));
          const normY = Math.max(0, Math.min(1, (trackData.cursorPosition.y - 0.08) / 0.84));

          ship.targetX = Math.max(pad, Math.min(width - pad, normX * width));
          ship.targetY = Math.max(pad, Math.min(height - pad, normY * height));

          ship.aimAngle = -Math.PI / 2;

          if (activeGesture === GestureType.FINGER_GUN) {
            isFiring = true;
          }

          if (activeGesture === GestureType.OPEN_PALM) {
            isChargingInput = true;
          }
          if (activeGesture === GestureType.CLOSED_FIST) {
            triggerDetonate = true;
          }
        } else {
          // Seamless mouse & keyboard fallback
          const keys = keysRef.current;
          const moveSpeed = 520 * dt;
          let keyMoved = false;

          if (keys.has('ArrowLeft') || keys.has('KeyA')) {
            ship.targetX -= moveSpeed;
            keyMoved = true;
          }
          if (keys.has('ArrowRight') || keys.has('KeyD')) {
            ship.targetX += moveSpeed;
            keyMoved = true;
          }
          if (keys.has('ArrowUp') || keys.has('KeyW')) {
            ship.targetY -= moveSpeed;
            keyMoved = true;
          }
          if (keys.has('ArrowDown') || keys.has('KeyS')) {
            ship.targetY += moveSpeed;
            keyMoved = true;
          }

          if (!keyMoved && pointerRef.current.active) {
            ship.targetX = pointerRef.current.x;
            ship.targetY = pointerRef.current.y;
          }

          ship.targetX = Math.max(pad, Math.min(width - pad, ship.targetX));
          ship.targetY = Math.max(pad, Math.min(height - pad, ship.targetY));
          ship.aimAngle = -Math.PI / 2;

          isFiring = pointerRef.current.firing || keys.has('Space');
          isChargingInput = pointerRef.current.charging || keys.has('ShiftLeft') || keys.has('ShiftRight');
          if (pointerRef.current.detonateQueued) {
            triggerDetonate = true;
            pointerRef.current.detonateQueued = false;
          }
        }

        const followRate = Math.min(1, 1 - Math.pow(0.001, dt));
        ship.x = lerp(ship.x, ship.targetX, Math.max(0.18, followRate * 0.42));
        ship.y = lerp(ship.y, ship.targetY, Math.max(0.18, followRate * 0.42));
        ship.hitFlash = Math.max(0, ship.hitFlash - dt * 3.5);
      }

      // === ACTIVE GAMEPLAY SIMULATION ===
      if (status === 'playing') {
        const diff = difficultyRef.current;

        // 1. Firing dual straight-ahead plasma lasers
        if (isFiring) {
          const fireInterval = diff === 'hard' ? 155 : diff === 'easy' ? 115 : 130;
          if (now - lastShotTimeRef.current >= fireInterval) {
            lastShotTimeRef.current = now;
            const bulletSpeed = 860;
            const cannonOffset = 13;

            projectilesRef.current.push(
              {
                id: `pl_${now}_l`,
                x: ship.x - cannonOffset,
                y: ship.y - 12,
                vx: 0,
                vy: -bulletSpeed,
                radius: 3.5,
                damage: 20,
                color: '#38bdf8',
                isPlayer: true
              },
              {
                id: `pl_${now}_r`,
                x: ship.x + cannonOffset,
                y: ship.y - 12,
                vx: 0,
                vy: -bulletSpeed,
                radius: 3.5,
                damage: 20,
                color: '#38bdf8',
                isPlayer: true
              }
            );

            for (let i = 0; i < 2; i++) {
              particlesRef.current.push({
                id: `muz_${now}_${i}`,
                x: ship.x + (i === 0 ? -cannonOffset : cannonOffset),
                y: ship.y - 16,
                vx: (Math.random() - 0.5) * 70,
                vy: -170 - Math.random() * 90,
                radius: 1.8,
                color: '#7dd3fc',
                alpha: 0.9,
                decay: 4.0,
                style: 'spark'
              });
            }

            playSynthSound('laser');
            projectilesFiredRef.current += 2;
          }
        }

        // 2. Hyper-Bomb charging (Open Palm or Shift/Right-Click)
        if (isChargingInput) {
          ship.isCharging = true;
          const prevStep = Math.floor(ship.chargeProgress * 12);
          ship.chargeProgress = Math.min(1, ship.chargeProgress + 0.85 * dt);
          if (Math.floor(ship.chargeProgress * 12) > prevStep) {
            playSynthSound('charge');
          }

          if (Math.random() < 0.55) {
            const a = Math.random() * Math.PI * 2;
            const dist = 54 + Math.random() * 44;
            particlesRef.current.push({
              id: `ch_${now}_${Math.random()}`,
              x: ship.x + Math.cos(a) * dist,
              y: ship.y + Math.sin(a) * dist,
              vx: -Math.cos(a) * 165,
              vy: -Math.sin(a) * 165,
              radius: 2,
              color: '#f43f5e',
              alpha: 0.85,
              decay: 1.9,
              style: 'smoke'
            });
          }
        } else {
          ship.isCharging = false;
          if (!triggerDetonate && ship.chargeProgress > 0) {
            ship.chargeProgress = Math.max(0, ship.chargeProgress - 0.9 * dt);
          }
        }

        // Sync charge bar to React HUD at ~20Hz max
        if (now - lastHudChargeSyncRef.current > 50 || ship.chargeProgress === 0 || ship.chargeProgress >= 0.95) {
          lastHudChargeSyncRef.current = now;
          setChargeProgress(ship.chargeProgress);
        }

        // 3. Hyper-Bomb Detonation (Closed Fist or E/Release)
        if (triggerDetonate) {
          if (ship.chargeProgress >= 0.95) {
            detonateHyperBomb(ship, now);
          } else if (ship.chargeProgress > 0.1) {
            ship.chargeProgress = 0;
            setChargeProgress(0);
          }
        }

        // 4. Spawn enemies & Boss
        const diffMod = diff === 'hard' ? -0.32 : diff === 'easy' ? 0.35 : 0;
        const spawnInterval = Math.max(0.55, 1.85 - waveRef.current * 0.16 + diffMod);

        spawnTimerRef.current += dt;
        if (spawnTimerRef.current >= spawnInterval) {
          spawnTimerRef.current = 0;

          if (!bossActiveRef.current) {
            const pool: ('scout' | 'bomber' | 'kamikaze')[] = ['scout', 'scout', 'bomber'];
            if (waveRef.current >= 2 || scoreRef.current >= 500) {
              pool.push('kamikaze');
            }
            const type = pool[Math.floor(Math.random() * pool.length)];
            const spawnX = 56 + Math.random() * Math.max(100, width - 112);

            let color = '#10b981';
            let health = 20;
            let points = 100;
            let speed = 82 + Math.random() * 48;

            if (type === 'bomber') {
              color = '#a78bfa';
              health = 45;
              points = 250;
              speed = 50 + Math.random() * 28;
            } else if (type === 'kamikaze') {
              color = '#f43f5e';
              health = 24;
              points = 200;
              speed = 135 + Math.random() * 55;
            }

            health += (waveRef.current - 1) * 10;
            points += (waveRef.current - 1) * 25;

            enemiesRef.current.push({
              id: `en_${now}_${Math.random()}`,
              x: spawnX,
              y: -36,
              vx: (Math.random() - 0.5) * (type === 'kamikaze' ? 50 : 36),
              vy: speed,
              width: type === 'bomber' ? 46 : type === 'kamikaze' ? 30 : 38,
              height: type === 'bomber' ? 40 : type === 'kamikaze' ? 32 : 24,
              type,
              health,
              maxHealth: health,
              points,
              color,
              shootCooldown: 1.1 + Math.random() * 2.1,
              speed,
              pulseTimer: Math.random() * 6,
              hitFlash: 0
            });
          }
        }

        // Boss trigger
        if (!bossActiveRef.current && scoreRef.current >= nextBossScoreRef.current) {
          const bossMaxHp = 650 + waveRef.current * 240;
          bossActiveRef.current = true;
          setBossHud({ active: true, hp: bossMaxHp, maxHp: bossMaxHp });
          playSynthSound('boss');
          addFloatingText(width / 2, height * 0.28, `DREADNOUGHT APPROACHING`, '#f59e0b', 18);

          enemiesRef.current.push({
            id: `boss_${now}`,
            x: width / 2,
            y: -90,
            vx: 65 + waveRef.current * 10,
            vy: 42,
            width: 156,
            height: 86,
            type: 'boss',
            health: bossMaxHp,
            maxHealth: bossMaxHp,
            points: 1500 + waveRef.current * 300,
            color: '#f59e0b',
            shootCooldown: 1.6,
            speed: 65,
            pulseTimer: 0,
            hitFlash: 0
          });
        }

        // 5. Update projectiles
        projectilesRef.current = projectilesRef.current
          .map(p => {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.x < -24 || p.x > width + 24 || p.y < -24 || p.y > height + 24) return null;
            return p;
          })
          .filter(Boolean) as Projectile[];

        // 6. Update enemies
        enemiesRef.current = enemiesRef.current
          .map(enemy => {
            enemy.pulseTimer += dt * 4.5;
            enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 5);

            if (enemy.type === 'boss') {
              const targetY = Math.min(155, height * 0.22);
              if (enemy.y < targetY) {
                enemy.y += enemy.vy * dt;
              } else {
                enemy.y = targetY + Math.sin(enemy.pulseTimer * 0.4) * 18;
                enemy.x += enemy.vx * dt;
                if (enemy.x < 110) {
                  enemy.x = 110;
                  enemy.vx = Math.abs(enemy.vx);
                } else if (enemy.x > width - 110) {
                  enemy.x = width - 110;
                  enemy.vx = -Math.abs(enemy.vx);
                }
              }

              enemy.shootCooldown -= dt;
              if (enemy.shootCooldown <= 0) {
                enemy.shootCooldown = diff === 'hard' ? 1.05 : diff === 'easy' ? 2.0 : 1.45;
                const count = diff === 'hard' ? 12 : 9;
                const bSpeed = 230 + waveRef.current * 12;
                for (let i = 0; i < count; i++) {
                  const ang = (i * Math.PI * 2) / count + enemy.pulseTimer * 0.18;
                  projectilesRef.current.push({
                    id: `eb_${enemy.id}_${now}_${i}`,
                    x: enemy.x,
                    y: enemy.y + 18,
                    vx: Math.cos(ang) * bSpeed,
                    vy: Math.sin(ang) * bSpeed,
                    radius: 4.5,
                    damage: 14,
                    color: '#f59e0b',
                    isPlayer: false
                  });
                }
              }
            } else {
              enemy.y += enemy.vy * dt;
              enemy.x += enemy.vx * dt;

              if (enemy.x < 36) {
                enemy.x = 36;
                enemy.vx = Math.abs(enemy.vx);
              } else if (enemy.x > width - 36) {
                enemy.x = width - 36;
                enemy.vx = -Math.abs(enemy.vx);
              }

              if (enemy.type === 'scout') {
                enemy.shootCooldown -= dt;
                if (enemy.shootCooldown <= 0) {
                  enemy.shootCooldown = 1.8 + Math.random() * 2.2;
                  projectilesRef.current.push({
                    id: `sc_${enemy.id}_${now}`,
                    x: enemy.x,
                    y: enemy.y + 14,
                    vx: 0,
                    vy: 295,
                    radius: 3.5,
                    damage: 10,
                    color: '#10b981',
                    isPlayer: false
                  });
                }
              } else if (enemy.type === 'bomber') {
                enemy.shootCooldown -= dt;
                if (enemy.shootCooldown <= 0) {
                  enemy.shootCooldown = 2.4 + Math.random() * 2.4;
                  const ang = Math.atan2(ship.y - enemy.y, ship.x - enemy.x);
                  projectilesRef.current.push({
                    id: `bm_${enemy.id}_${now}`,
                    x: enemy.x,
                    y: enemy.y + 16,
                    vx: Math.cos(ang) * 245,
                    vy: Math.sin(ang) * 245,
                    radius: 5.2,
                    damage: 14,
                    color: '#a78bfa',
                    isPlayer: false
                  });
                }
              } else if (enemy.type === 'kamikaze') {
                if (Math.abs(ship.x - enemy.x) < 95 && enemy.vy < 390) {
                  enemy.vy += 260 * dt;
                }
              }

              if (enemy.y > height + 45) {
                applyPlayerDamage(enemy.type === 'bomber' ? 12 : 7);
                return null;
              }
            }

            return enemy;
          })
          .filter(Boolean) as Enemy[];

        // 7. Collisions: Projectiles vs Enemies & Player
        projectilesRef.current = projectilesRef.current
          .map(proj => {
            if (proj.isPlayer) {
              for (let i = 0; i < enemiesRef.current.length; i++) {
                const enemy = enemiesRef.current[i];
                const hitRadius = enemy.type === 'boss' ? 72 : enemy.width * 0.56 + 6;
                if (getDistance2D(proj, enemy) < hitRadius) {
                  enemy.health -= proj.damage;
                  enemy.hitFlash = 1;
                  playSynthSound('hit');
                  screenShakeRef.current = Math.max(screenShakeRef.current, 0.08);

                  if (enemy.type === 'boss') {
                    setBossHud({ active: true, hp: Math.max(0, enemy.health), maxHp: enemy.maxHealth });
                  }

                  for (let k = 0; k < 4; k++) {
                    particlesRef.current.push({
                      id: `hit_${proj.id}_${k}`,
                      x: proj.x,
                      y: proj.y,
                      vx: (Math.random() - 0.5) * 160,
                      vy: (Math.random() - 0.5) * 160,
                      radius: Math.random() * 2 + 1,
                      color: proj.color,
                      alpha: 1,
                      decay: 3.4,
                      style: 'spark'
                    });
                  }

                  if (enemy.health <= 0) {
                    const burstCount = enemy.type === 'boss' ? 50 : 14;
                    for (let k = 0; k < burstCount; k++) {
                      const a = Math.random() * Math.PI * 2;
                      const spd = (enemy.type === 'boss' ? 90 : 50) + Math.random() * 210;
                      particlesRef.current.push({
                        id: `kill_${enemy.id}_${k}`,
                        x: enemy.x,
                        y: enemy.y,
                        vx: Math.cos(a) * spd,
                        vy: Math.sin(a) * spd,
                        radius: Math.random() * (enemy.type === 'boss' ? 4.5 : 2.8) + 1.4,
                        color: enemy.color,
                        alpha: 1,
                        decay: 1.1 + Math.random() * 1.4,
                        style: 'spark'
                      });
                    }

                    enemiesDefeatedRef.current += 1;

                    if (enemy.type === 'boss') {
                      bossActiveRef.current = false;
                      waveRef.current += 1;
                      nextBossScoreRef.current = scoreRef.current + enemy.points + 2000 + waveRef.current * 450;
                      const repaired = Math.min(100, shieldRef.current + 25);
                      shieldRef.current = repaired;
                      setPlayerShield(repaired);
                      setBossHud({ active: false, hp: 0, maxHp: 1 });
                      playSynthSound('victory');
                      addFloatingText(width / 2, height * 0.32, `WAVE ${waveRef.current} · +25% SHIELD`, '#10b981', 18);
                    }

                    awardScore(enemy.points, enemy.x, enemy.y, enemy.color);
                    enemiesRef.current.splice(i, 1);
                  }

                  return null;
                }
              }
            } else if (getDistance2D(proj, ship) < 26) {
              applyPlayerDamage(proj.damage);
              for (let k = 0; k < 8; k++) {
                particlesRef.current.push({
                  id: `pdmg_${proj.id}_${k}`,
                  x: proj.x,
                  y: proj.y,
                  vx: (Math.random() - 0.5) * 160,
                  vy: (Math.random() - 0.5) * 160,
                  radius: 2.2,
                  color: proj.color,
                  alpha: 1,
                  decay: 2.6,
                  style: 'spark'
                });
              }
              return null;
            }
            return proj;
          })
          .filter(Boolean) as Projectile[];

        // 8. Ship-to-enemy direct collisions
        enemiesRef.current = enemiesRef.current
          .map(enemy => {
            const threshold = enemy.type === 'boss' ? 84 : 34;
            if (getDistance2D(ship, enemy) < threshold) {
              const dmg = enemy.type === 'boss' ? 35 : enemy.type === 'kamikaze' ? 26 : 18;
              applyPlayerDamage(dmg);

              for (let k = 0; k < 14; k++) {
                const a = Math.random() * Math.PI * 2;
                particlesRef.current.push({
                  id: `cr_${enemy.id}_${k}`,
                  x: enemy.x,
                  y: enemy.y,
                  vx: Math.cos(a) * 190,
                  vy: Math.sin(a) * 190,
                  radius: 2.6,
                  color: '#f43f5e',
                  alpha: 1,
                  decay: 1.7,
                  style: 'spark'
                });
              }

              if (enemy.type === 'boss') {
                enemy.health = Math.max(0, enemy.health - 70);
                setBossHud({ active: true, hp: enemy.health, maxHp: enemy.maxHealth });
                if (enemy.health <= 0) {
                  bossActiveRef.current = false;
                  waveRef.current += 1;
                  nextBossScoreRef.current = scoreRef.current + enemy.points + 2000;
                  setBossHud({ active: false, hp: 0, maxHp: 1 });
                  awardScore(enemy.points, enemy.x, enemy.y, '#f59e0b');
                  return null;
                }
                return enemy;
              }
              return null;
            }
            return enemy;
          })
          .filter(Boolean) as Enemy[];

        // 9. Engine exhaust trail
        if (Math.random() < 0.65) {
          particlesRef.current.push({
            id: `eng_${now}_${Math.random()}`,
            x: ship.x + (Math.random() - 0.5) * 14,
            y: ship.y + 22,
            vx: (Math.random() - 0.5) * 35,
            vy: 95 + Math.random() * 110,
            radius: Math.random() * 2.2 + 0.9,
            color: ship.isCharging ? '#f43f5e' : '#38bdf8',
            alpha: 0.9,
            decay: 2.8,
            style: 'spark'
          });
        }

        // 10. Elapsed combat clock
        secondsAccum += dt;
        if (secondsAccum >= 1) {
          secondsAccum -= 1;
          elapsedTimeRef.current += 1;
          syncStatsHud();
        }
      }

      // === RENDER ENTITIES (even when paused, render frozen battle frame) ===
      for (const proj of projectilesRef.current) {
        ctx.save();
        ctx.shadowBlur = 10;
        ctx.shadowColor = proj.color;
        ctx.fillStyle = proj.color;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const enemy of enemiesRef.current) {
        drawEnemy(ctx, enemy);
      }

      // Update & draw particles
      particlesRef.current = particlesRef.current
        .map(p => {
          if (status !== 'paused') {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.alpha -= p.decay * dt;
            if (p.style === 'shockwave' && p.maxRadius) {
              p.radius += (p.maxRadius - p.radius) * Math.min(1, 5.5 * dt);
            }
          }
          if (p.alpha <= 0) return null;

          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          if (p.style === 'shockwave') {
            ctx.strokeStyle = p.color;
            ctx.lineWidth = 3.5;
            ctx.shadowBlur = 16;
            ctx.shadowColor = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
            ctx.stroke();
          } else if (p.style === 'smoke') {
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.radius * 1.8, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = p.color;
            ctx.shadowBlur = 6;
            ctx.shadowColor = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          return p;
        })
        .filter(Boolean) as Particle[];

      // Render player ship & holographic background-hand reticle
      drawShip(ctx, ship, now, status === 'playing' && isFiring);
      drawHandReticle(ctx, trackData, ship, width, height);

      // Update & draw floating score/wave popups
      floatingTextsRef.current = floatingTextsRef.current
        .map(ft => {
          if (status !== 'paused') {
            ft.y += ft.vy * dt;
            ft.alpha -= 1.05 * dt;
          }
          if (ft.alpha <= 0) return null;

          ctx.save();
          ctx.globalAlpha = Math.max(0, ft.alpha);
          ctx.font = `700 ${ft.size}px "JetBrains Mono", monospace`;
          ctx.fillStyle = ft.color;
          ctx.textAlign = 'center';
          ctx.fillText(ft.text, ft.x, ft.y);
          ctx.restore();
          return ft;
        })
        .filter(Boolean) as FloatingText[];

      ctx.restore();
      animFrame = requestAnimationFrame(tick);
    };

    animFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animFrame);
  }, [playSynthSound, setGameStatus, syncStatsHud]);

  // Pointer fallback handlers directly on full-screen canvas
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerRef.current.x = e.clientX;
    pointerRef.current.y = e.clientY;
    pointerRef.current.active = true;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    ensureAudioInit();
    pointerRef.current.x = e.clientX;
    pointerRef.current.y = e.clientY;
    pointerRef.current.active = true;
    if (e.button === 2) {
      pointerRef.current.charging = true;
    } else {
      pointerRef.current.firing = true;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) {
      pointerRef.current.charging = false;
      if (pShipRef.current.chargeProgress >= 0.95) {
        pointerRef.current.detonateQueued = true;
      }
    } else {
      pointerRef.current.firing = false;
    }
  };

  const shieldStatusLabel =
    playerShield > 55 ? 'Stable' : playerShield > 25 ? 'Caution' : 'Critical';
  const shieldColorClass =
    playerShield > 55 ? 'bg-sky-400' : playerShield > 25 ? 'bg-amber-400' : 'bg-rose-500';

  const gestureMeta = GESTURE_LABELS[detectedGesture];

  return (
    <div className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#060913] text-slate-100 select-none">
      {/* FULL-SCREEN LIVE GAME CANVAS */}
      <canvas
        id="galaxy_canvas"
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          pointerRef.current.firing = false;
          pointerRef.current.charging = false;
        }}
        onContextMenu={e => e.preventDefault()}
        className="block w-full h-full cursor-crosshair touch-none"
      />

      {/* === TOP HUD BAR (UNOBTRUSIVE EDGE OVERLAY) === */}
      <div className="fixed top-4 inset-x-4 z-20 flex items-start justify-between gap-4 pointer-events-none">
        {/* Top-Left: Live Score, Wave, Best (clean tabular unboxed telemetry) */}
        {gameStatus === 'playing' || gameStatus === 'paused' ? (
          <div className="pointer-events-auto flex items-center gap-4 px-4 py-2 rounded-xl bg-slate-950/65 backdrop-blur-md border border-white/10 font-mono tabular-nums text-sm">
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
          <div className="pointer-events-auto px-3.5 py-2 rounded-xl bg-slate-950/55 backdrop-blur-md border border-white/10">
            <span className="font-display font-bold tracking-tight text-sm text-slate-100 whitespace-nowrap">
              Gesture Defender
            </span>
          </div>
        )}

        {/* Top-Right: Compact Functional Utility Controls */}
        <div className="pointer-events-auto flex items-center gap-2">
          {(gameStatus === 'playing' || gameStatus === 'paused') && (
            <button
              type="button"
              id="btn_pause_toggle"
              onClick={() => setGameStatus(gameStatus === 'playing' ? 'paused' : 'playing')}
              className="h-10 px-3 rounded-xl bg-slate-950/65 hover:bg-slate-900/90 border border-white/10 backdrop-blur-md text-slate-200 flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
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

          {/* Background Camera Toggle */}
          <button
            type="button"
            id="btn_camera_toggle"
            onClick={cameraEnabled ? stopCamera : startCamera}
            className={`h-10 px-3 rounded-xl border backdrop-blur-md flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              cameraEnabled
                ? 'bg-slate-950/65 hover:bg-slate-900/90 border-emerald-400/30 text-emerald-300'
                : 'bg-slate-950/65 hover:bg-slate-900/90 border-white/10 text-slate-300'
            }`}
            title={cameraEnabled ? 'Turn off background camera tracking' : 'Enable background camera tracking'}
          >
            {cameraEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4 text-slate-400" />}
            <span className="hidden sm:inline">
              {cameraEnabled ? (handDetected ? 'Hand Locked' : 'Camera Active') : 'Enable Camera'}
            </span>
          </button>

          {/* Optional Camera Preview Toggle (Off by default so camera stays invisible in background) */}
          {cameraEnabled && (
            <button
              type="button"
              id="btn_preview_toggle"
              onClick={onToggleCameraPreview}
              className={`h-10 w-10 rounded-xl border backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer ${
                showCameraPreview
                  ? 'bg-sky-500/20 border-sky-400/40 text-sky-300'
                  : 'bg-slate-950/65 hover:bg-slate-900/90 border-white/10 text-slate-300'
              }`}
              aria-label={showCameraPreview ? 'Hide camera preview' : 'Show camera preview'}
              title={showCameraPreview ? 'Hide camera preview' : 'Peek camera preview'}
            >
              {showCameraPreview ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
          )}

          {/* Sound Toggle */}
          <button
            type="button"
            id="btn_toggle_volume"
            onClick={() => {
              ensureAudioInit();
              setSoundEnabled(prev => !prev);
            }}
            className="h-10 w-10 rounded-xl bg-slate-950/65 hover:bg-slate-900/90 border border-white/10 backdrop-blur-md text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
            title={soundEnabled ? 'Mute (M)' : 'Unmute (M)'}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-sky-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            id="btn_toggle_fullscreen"
            onClick={toggleFullscreen}
            className="h-10 w-10 rounded-xl bg-slate-950/65 hover:bg-slate-900/90 border border-white/10 backdrop-blur-md text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* === BOSS HEALTH BAR (TOP CENTER, ONLY DURING BOSS FIGHT) === */}
      {gameStatus === 'playing' && bossHud.active && (
        <div className="fixed top-16 sm:top-4 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-2rem)] max-w-sm pointer-events-none animate-slide-down">
          <div className="px-4 py-2.5 rounded-xl bg-slate-950/80 border border-amber-400/35 backdrop-blur-md space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="font-sans font-semibold text-amber-300">
                Dreadnought · Wave {stats.wave}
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

      {/* === BOTTOM HUD BAR (PLAYING STATE ONLY) === */}
      {gameStatus === 'playing' && (
        <div className="fixed bottom-4 inset-x-4 z-20 flex flex-wrap items-end justify-between gap-4 pointer-events-none">
          {/* Bottom-Left: Shield & Hyper-Bomb Meters */}
          <div className="flex flex-col sm:flex-row gap-3 sm:gap-5 px-4 py-2.5 rounded-xl bg-slate-950/65 backdrop-blur-md border border-white/10 min-w-[260px]">
            <div className="space-y-1.5 min-w-[145px]">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300 font-medium">Shield</span>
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

            <div className="space-y-1.5 min-w-[145px]">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300 font-medium">Hyper-Bomb</span>
                <span
                  className={`font-mono tabular-nums ${
                    chargeProgress >= 0.95 ? 'text-amber-300 font-semibold' : 'text-slate-300'
                  }`}
                >
                  {chargeProgress >= 0.95 ? 'Ready · Fist' : `${Math.round(chargeProgress * 100)}%`}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800/90 overflow-hidden">
                <div
                  className={`h-full transition-all duration-75 ${
                    chargeProgress >= 0.95 ? 'bg-amber-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${chargeProgress * 100}%` }}
                />
              </div>
            </div>
          </div>

          {/* Bottom-Right: Quiet Active Gesture / Input State */}
          <div className="px-3.5 py-2 rounded-xl bg-slate-950/65 backdrop-blur-md border border-white/10 flex items-center gap-2.5 text-xs">
            <Hand
              className={`w-4 h-4 shrink-0 ${
                handDetected ? 'text-sky-400' : 'text-slate-400'
              }`}
            />
            {cameraEnabled ? (
              handDetected ? (
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <span className="font-semibold text-slate-100">{gestureMeta.name}</span>
                  <span className="text-slate-500" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-sky-300">{gestureMeta.action}</span>
                </div>
              ) : (
                <span className="text-slate-300 whitespace-nowrap">
                  Background camera listening · Raise hand or use mouse
                </span>
              )
            ) : (
              <span className="text-slate-300 whitespace-nowrap">
                Mouse &amp; keyboard active · Click to fire
              </span>
            )}
          </div>
        </div>
      )}

      {/* === TITLE SCREEN OVERLAY === */}
      {gameStatus === 'title' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/45 backdrop-blur-[2px] animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/82 backdrop-blur-xl border border-white/10 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="space-y-2.5 text-center">
              <div className="text-xs font-medium text-sky-400 tracking-wide">
                Full-Screen Hand-Tracked Arcade
              </div>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                Gesture Defender
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed max-w-md mx-auto">
                Pilot your starfighter across the full screen while your camera tracks hand gestures silently in the background.
              </p>
            </div>

            {/* Compact 4-Gesture Reference */}
            <div className="divide-y divide-white/8 border-y border-white/10 text-left">
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-slate-100">Index Pointer</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Move ship &amp; dodge enemy fire
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-sky-300">Finger Gun</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Move ship &amp; fire straight-ahead cannons
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-rose-300">Open Palm (Hold)</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Charge Hyper-Bomb ring to 100%
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-amber-300">Closed Fist</span>
                <span className="text-slate-400 text-xs sm:text-sm text-right">
                  Detonate Hyper-Bomb wave clear
                </span>
              </div>
            </div>

            {/* Difficulty Segmented Control */}
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-slate-400">Difficulty</span>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-white/10">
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

            {/* Primary Actions */}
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

            {/* Quiet Background Camera Status Line */}
            <div className="flex items-center justify-between gap-3 pt-1 text-xs text-slate-400">
              <span>
                {cameraEnabled
                  ? handDetected
                    ? `Background camera locked · ${gestureMeta.name} detected`
                    : 'Background camera active · Raise one hand or make a Finger Gun to start'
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

            <footer className="border-t border-white/10 pt-3.5 text-center text-xs text-slate-400 space-y-0.5">
              <div>Created by Member of Multiverse (Aaditya Wahal)</div>
              <div className="text-slate-500">All rights reserved under Webtigo Group</div>
            </footer>
          </div>
        </div>
      )}

      {/* === HOW TO PLAY / SETUP OVERLAY === */}
      {gameStatus === 'instructions' && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/55 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-white/10 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-bold text-white">How to Play</h2>
              <p className="text-sm text-slate-400">
                Your webcam runs silently in the background with no video box blocking the arena.
              </p>
            </div>

            <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
              <div className="space-y-1.5">
                <h3 className="font-semibold text-slate-100">Background Hand Tracking Tips</h3>
                <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
                  <li>Keep your playing hand 8 to 20 inches from the webcam in even room lighting.</li>
                  <li>Use one hand in frame so tracking stays locked onto your index pointer.</li>
                  <li>Want to check your framing? Toggle the small Eye icon in the top-right corner anytime.</li>
                </ul>
              </div>

              <div className="space-y-1.5 border-t border-white/10 pt-4">
                <h3 className="font-semibold text-slate-100">Mouse &amp; Keyboard Fallback</h3>
                <p className="text-slate-400">
                  Move with mouse or WASD/Arrows, hold Left-Click or Space to fire, hold Right-Click or Shift to charge Hyper-Bomb, and release or press E to detonate. Press P or Esc to pause.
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
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-sm rounded-2xl bg-slate-950/90 border border-white/10 p-6 sm:p-7 shadow-2xl space-y-6 text-center">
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
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 bg-slate-950/70 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/92 border border-white/10 p-6 sm:p-8 shadow-2xl space-y-6 text-center">
            <div className="space-y-1.5">
              {isNewHighScore && (
                <div className="text-xs font-semibold text-amber-400">New High Score</div>
              )}
              <h2 className="font-display text-3xl font-bold text-white">Shield Depleted</h2>
              <p className="text-sm text-slate-400">
                Your starfighter went down in Wave {stats.wave}.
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
                <div className="text-xs font-sans text-slate-400">Time Survived</div>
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
