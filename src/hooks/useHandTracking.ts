import { useEffect, useRef, useState, useCallback } from 'react';
import {
  GestureType,
  HandHudSummary,
  HandTrackingFrame,
  Point2D,
  SensitivityLevel,
  TrackedHand,
  TrackingStatus
} from '../types';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  clamp,
  detectGesture,
  getPalmCenter,
  getPalmSpan,
  lerp,
  remapNormalized,
  selectPrimaryHand
} from '../gestureLogic';

const CDN_WASM_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm'
];
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const INFERENCE_INTERVAL_MS = 34;
const LOCK_GRACE_MS = 450;
const SHADOW_HOLD_MS = 400;
const MAX_STEP_PER_FRAME = 0.085;
const DEADZONE = 0.0045;

/**
 * Minimum sustained hold duration (ms) before switching to a new gesture.
 * Ignores split-second fake gestures and lighting glitches while allowing
 * an instant Open Palm -> Closed Fist snap for the Hyper-Bomb blast!
 */
const GESTURE_HOLD_MS: Record<GestureType, number> = {
  [GestureType.NONE]: 260,
  [GestureType.INDEX_UP]: 135,
  [GestureType.INDEX_DOWN]: 175,
  [GestureType.OPEN_PALM]: 185,
  [GestureType.CLOSED_FIST]: 145
};

const FAST_FIST_WINDOW_MS = 850; // Window after Open Palm where Closed Fist triggers almost instantly
const FAST_FIST_HOLD_MS = 25;    // Instant (~1 frame) detection for Open Palm -> Closed Fist BOOM

const SENSITIVITY_CONFIG: Record<
  SensitivityLevel,
  { minX: number; maxX: number; minY: number; maxY: number; tiltGain: number }
> = {
  normal: { minX: 0.22, maxX: 0.78, minY: 0.22, maxY: 0.78, tiltGain: 0.22 },
  high: { minX: 0.27, maxX: 0.73, minY: 0.26, maxY: 0.74, tiltGain: 0.35 },
  turbo: { minX: 0.32, maxX: 0.68, minY: 0.3, maxY: 0.7, tiltGain: 0.48 }
};

function getFingerSteerAnchor(hand: TrackedHand, tiltGain: number): Point2D {
  const lm = hand.landmarks;
  if (!lm || lm.length < 21) {
    return { x: hand.screenX, y: hand.screenY };
  }

  const indexMcpX = 1 - lm[5].x;
  const indexMcpY = lm[5].y;
  const baseX = lerp(hand.screenX, indexMcpX, 0.45);
  const baseY = lerp(hand.screenY, indexMcpY, 0.45);

  const isPointing =
    hand.gesture === GestureType.INDEX_UP || hand.gesture === GestureType.INDEX_DOWN;

  if (isPointing) {
    const tipX = 1 - lm[8].x;
    const tipY = lm[8].y;
    const dirX = clamp(tipX - indexMcpX, -0.18, 0.18);
    const dirY = clamp(tipY - indexMcpY + 0.08, -0.14, 0.14);
    return {
      x: baseX + dirX * (0.45 + tiltGain),
      y: baseY + dirY * (0.25 + tiltGain * 0.3)
    };
  }

  const wristX = 1 - lm[0].x;
  const leanX = clamp(baseX - wristX, -0.12, 0.12);
  return {
    x: baseX + leanX * (tiltGain * 0.4),
    y: baseY
  };
}

function advanceSmoothPoint(current: Point2D | null, targetX: number, targetY: number): Point2D {
  if (!current) {
    return { x: targetX, y: targetY };
  }
  const dx = targetX - current.x;
  const dy = targetY - current.y;
  const dist = Math.hypot(dx, dy);
  if (dist < DEADZONE) {
    return current;
  }

  const stepX = clamp(dx * 0.42, -MAX_STEP_PER_FRAME, MAX_STEP_PER_FRAME);
  const stepY = clamp(dy * 0.42, -MAX_STEP_PER_FRAME, MAX_STEP_PER_FRAME);
  return {
    x: clamp(current.x + stepX, 0.03, 0.97),
    y: clamp(current.y + stepY, 0.04, 0.96)
  };
}

interface TimeDebouncer {
  candidate: GestureType;
  candidateSinceMs: number;
  stable: GestureType;
  lastOpenPalmMs: number;
}

function createTimeDebouncer(): TimeDebouncer {
  return {
    candidate: GestureType.NONE,
    candidateSinceMs: 0,
    stable: GestureType.NONE,
    lastOpenPalmMs: -10000
  };
}

/**
 * Time-based anti-glitch filter:
 * - Ignores split-second fake gestures (135ms–260ms hold required).
 * - Fast-tracks Closed Fist (~25ms) right after Open Palm so snapping your hand closed
 *   detonates the Hyper-Bomb immediately without waiting through the normal dwell timer.
 */
function updateTimeDebouncer(deb: TimeDebouncer, raw: GestureType, nowMs: number): GestureType {
  if (deb.stable === GestureType.OPEN_PALM) {
    deb.lastOpenPalmMs = nowMs;
  }

  if (raw === deb.stable) {
    deb.candidate = raw;
    deb.candidateSinceMs = nowMs;
    return deb.stable;
  }

  const inFastBlastWindow =
    raw === GestureType.CLOSED_FIST && nowMs - deb.lastOpenPalmMs <= FAST_FIST_WINDOW_MS;

  if (raw !== deb.candidate) {
    deb.candidate = raw;
    deb.candidateSinceMs = nowMs;
    // If snapping immediately from Open Palm to Closed Fist, commit right away!
    if (inFastBlastWindow && FAST_FIST_HOLD_MS <= 25) {
      deb.stable = GestureType.CLOSED_FIST;
    }
    return deb.stable;
  }

  const requiredMs = inFastBlastWindow ? FAST_FIST_HOLD_MS : (GESTURE_HOLD_MS[raw] ?? 160);
  if (nowMs - deb.candidateSinceMs >= requiredMs) {
    deb.stable = raw;
    if (raw === GestureType.OPEN_PALM) {
      deb.lastOpenPalmMs = nowMs;
    }
  }
  return deb.stable;
}

function resetTimeDebouncer(deb: TimeDebouncer) {
  deb.candidate = GestureType.NONE;
  deb.candidateSinceMs = 0;
  deb.stable = GestureType.NONE;
  deb.lastOpenPalmMs = -10000;
}

async function isLocalWasmAvailable(localBase: string): Promise<boolean> {
  try {
    const res = await fetch(`${localBase}/vision_wasm_internal.js`, { method: 'HEAD' });
    if (!res.ok) return false;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    return !contentType.includes('text/html');
  } catch {
    return false;
  }
}

const INITIAL_HUD: HandHudSummary = {
  handCount: 0,
  ignoredCount: 0,
  primaryGesture: GestureType.NONE
};

export function useHandTracking(sensitivity: SensitivityLevel = 'normal') {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const isInitializingRef = useRef<boolean>(false);

  const sensitivityRef = useRef<SensitivityLevel>(sensitivity);
  useEffect(() => {
    sensitivityRef.current = sensitivity;
  }, [sensitivity]);

  const [status, setStatus] = useState<TrackingStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Preparing hand tracker...');
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(false);
  const [handHud, setHandHud] = useState<HandHudSummary>(INITIAL_HUD);

  const trackingResultRef = useRef<HandTrackingFrame | null>(null);

  const loopActiveRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const isRequestingCameraRef = useRef<boolean>(false);
  const lastVideoTimeRef = useRef<number>(-1);
  const lastInferenceTimeRef = useRef<number>(0);
  const lastTimestampMsRef = useRef<number>(0);

  const smoothControlRef = useRef<Point2D | null>(null);
  const lastPrimaryAnchorRef = useRef<Point2D | null>(null);
  const lastPrimarySeenMsRef = useRef<number>(0);
  const lastValidTrackMsRef = useRef<number>(0);

  const debouncerRef = useRef<TimeDebouncer>(createTimeDebouncer());
  const lastHudSignatureRef = useRef<string>('');

  const initLandmarker = useCallback(async () => {
    if (landmarkerRef.current) {
      setStatus('ready');
      setStatusMessage('Background hand tracking ready');
      return;
    }
    if (isInitializingRef.current) return;
    isInitializingRef.current = true;

    setStatus('loading');
    setStatusMessage('Loading hand tracking model...');

    try {
      const wasmSources: string[] = [];
      if (typeof window !== 'undefined' && window.location?.origin) {
        const localBase = `${window.location.origin}/wasm`;
        if (await isLocalWasmAvailable(localBase)) {
          wasmSources.push(localBase);
        }
      }
      wasmSources.push(...CDN_WASM_SOURCES);

      let landmarker: HandLandmarker | null = null;
      let lastErr: unknown = null;

      for (const wasmBase of wasmSources) {
        try {
          const vision = await FilesetResolver.forVisionTasks(wasmBase);
          // Detect up to 2 hands internally so Sticky 1-Hand Lock actively ignores bystanders/extra hands
          const optionsBase = {
            runningMode: 'VIDEO' as const,
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.55
          };

          try {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              ...optionsBase,
              baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' }
            });
          } catch {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              ...optionsBase,
              baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' }
            });
          }
          if (landmarker) break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!landmarker) {
        throw lastErr ?? new Error('Unable to initialize MediaPipe HandLandmarker');
      }

      landmarkerRef.current = landmarker;
      setStatus('ready');
      setStatusMessage('Background hand tracking ready');
    } catch {
      setStatus('error');
      setStatusMessage('Hand tracking model unavailable · Mouse & keyboard controls active');
    } finally {
      isInitializingRef.current = false;
    }
  }, []);

  const syncHudIfChanged = useCallback((summary: HandHudSummary) => {
    const sig = `${summary.handCount}|${summary.ignoredCount}|${summary.primaryGesture}`;
    if (sig !== lastHudSignatureRef.current) {
      lastHudSignatureRef.current = sig;
      setHandHud(summary);
    }
  }, []);

  const trackingLoop = useCallback(() => {
    if (!loopActiveRef.current) return;

    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    const now = performance.now();

    if (
      video &&
      landmarker &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      now - lastInferenceTimeRef.current >= INFERENCE_INTERVAL_MS
    ) {
      if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;
        lastInferenceTimeRef.current = now;

        const timestampMs = Math.max(now, lastTimestampMsRef.current + 1);
        lastTimestampMsRef.current = timestampMs;

        try {
          const result = landmarker.detectForVideo(video, timestampMs);

          const detectedHands: TrackedHand[] = [];
          if (result.landmarks && result.landmarks.length > 0) {
            for (let i = 0; i < result.landmarks.length; i++) {
              const rawLm = result.landmarks[i];
              const landmarks = rawLm.map(p => ({ x: p.x, y: p.y, z: p.z }));
              const palm = getPalmCenter(landmarks);
              const screenX = clamp(1 - palm.x, 0, 1);
              const screenY = clamp(palm.y, 0, 1);
              const palmSpan = getPalmSpan(landmarks);
              const rawGesture = detectGesture(landmarks);
              const confidence = result.handedness?.[i]?.[0]?.score ?? 0.85;

              detectedHands.push({
                side: screenX < 0.5 ? 'left' : 'right',
                gesture: rawGesture,
                screenX,
                screenY,
                palmSpan,
                confidence,
                landmarks
              });
            }
          }

          // Strictly 1-Hand Sticky Lock across all devices (extra hands/bystanders ignored)
          const activeAnchor =
            now - lastPrimarySeenMsRef.current <= LOCK_GRACE_MS ? lastPrimaryAnchorRef.current : null;
          const { primary, ignored } = selectPrimaryHand(detectedHands, activeAnchor);

          if (primary) {
            const stableGesture = updateTimeDebouncer(debouncerRef.current, primary.gesture, now);
            const lockedPrimary: TrackedHand = { ...primary, gesture: stableGesture };

            lastPrimaryAnchorRef.current = { x: primary.screenX, y: primary.screenY };
            lastPrimarySeenMsRef.current = now;

            const cfg = SENSITIVITY_CONFIG[sensitivityRef.current];
            const steerPt = getFingerSteerAnchor(lockedPrimary, cfg.tiltGain);
            const mappedX = remapNormalized(steerPt.x, cfg.minX, cfg.maxX);
            const mappedY = remapNormalized(steerPt.y, cfg.minY, cfg.maxY);

            smoothControlRef.current = advanceSmoothPoint(smoothControlRef.current, mappedX, mappedY);
            lastValidTrackMsRef.current = now;

            trackingResultRef.current = {
              primaryHand: lockedPrimary,
              ignoredHands: ignored,
              handCount: 1,
              controlPoint: { ...smoothControlRef.current }
            };

            syncHudIfChanged({
              handCount: 1,
              ignoredCount: ignored.length,
              primaryGesture: stableGesture
            });
          } else {
            // Brief shadow/light flicker grace: hold steady position instead of snapping back
            if (smoothControlRef.current && now - lastValidTrackMsRef.current <= SHADOW_HOLD_MS) {
              trackingResultRef.current = {
                primaryHand: null,
                ignoredHands: [],
                handCount: 0,
                controlPoint: { ...smoothControlRef.current }
              };
            } else {
              resetTimeDebouncer(debouncerRef.current);
              trackingResultRef.current = null;
              syncHudIfChanged(INITIAL_HUD);
            }
          }
        } catch {
          // Ignore isolated MediaPipe frame hiccups
        }
      }
    }

    if (loopActiveRef.current) {
      rafIdRef.current = requestAnimationFrame(trackingLoop);
    }
  }, [syncHudIfChanged]);

  const startCamera = useCallback(
    async (options?: { auto?: boolean }) => {
      if (activeStreamRef.current || isRequestingCameraRef.current) return;

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraEnabled(false);
        setStatusMessage('Camera requires HTTPS or a supported browser · Touch, mouse & keyboard ready');
        return;
      }

      if (options?.auto && navigator.permissions?.query) {
        try {
          const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
          if (perm.state === 'denied') {
            setCameraEnabled(false);
            setStatusMessage('Camera permission blocked · Allow camera or play with mouse & keyboard');
            return;
          }
        } catch {
          // Permissions API for camera not supported on all browsers
        }
      }

      isRequestingCameraRef.current = true;
      setStatusMessage('Enabling background camera...');

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 320, max: 640 },
            height: { ideal: 240, max: 480 },
            facingMode: 'user',
            frameRate: { ideal: 24, max: 30 }
          },
          audio: false
        });

        activeStreamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {
            // Autoplay may wait for user gesture
          }
        }

        setCameraEnabled(true);
        setStatusMessage('Background camera active');

        lastVideoTimeRef.current = -1;
        lastInferenceTimeRef.current = 0;
        loopActiveRef.current = true;
        rafIdRef.current = requestAnimationFrame(trackingLoop);
      } catch (error) {
        const errName = error instanceof DOMException ? error.name : '';
        setCameraEnabled(false);
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
          setStatusMessage('Camera permission denied · Allow camera in browser or play with touch/mouse');
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setStatusMessage('No camera detected · Touch, mouse & keyboard ready');
        } else {
          setStatusMessage('Camera unavailable · Touch, mouse & keyboard ready');
        }
      } finally {
        isRequestingCameraRef.current = false;
      }
    },
    [trackingLoop]
  );

  const stopCamera = useCallback(() => {
    loopActiveRef.current = false;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    isRequestingCameraRef.current = false;

    if (activeStreamRef.current) {
      activeStreamRef.current.getTracks().forEach(track => track.stop());
      activeStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    trackingResultRef.current = null;
    smoothControlRef.current = null;
    lastPrimaryAnchorRef.current = null;
    resetTimeDebouncer(debouncerRef.current);

    setCameraEnabled(false);
    syncHudIfChanged(INITIAL_HUD);
    setStatusMessage('Background camera paused');
  }, [syncHudIfChanged]);

  useEffect(() => {
    initLandmarker();

    return () => {
      loopActiveRef.current = false;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (landmarkerRef.current) {
        landmarkerRef.current.close();
        landmarkerRef.current = null;
      }
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach(track => track.stop());
        activeStreamRef.current = null;
      }
    };
  }, [initLandmarker]);

  return {
    videoRef,
    status,
    statusMessage,
    cameraEnabled,
    handHud,
    trackingResultRef,
    startCamera,
    stopCamera
  };
}
