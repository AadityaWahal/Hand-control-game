import { useEffect, useRef, useState, useCallback } from 'react';
import {
  ControlMode,
  GestureType,
  HandHudSummary,
  HandTrackingFrame,
  Point2D,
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

const INFERENCE_INTERVAL_MS = 45;
const LOCK_GRACE_MS = 450;

interface GestureDebouncer {
  pending: GestureType;
  count: number;
  stable: GestureType;
}

function createDebouncer(): GestureDebouncer {
  return { pending: GestureType.NONE, count: 0, stable: GestureType.NONE };
}

function stabilizeGesture(debouncer: GestureDebouncer, raw: GestureType): GestureType {
  if (raw === debouncer.pending) {
    debouncer.count += 1;
  } else {
    debouncer.pending = raw;
    debouncer.count = 1;
  }
  // Instant trigger for Closed Fist detonation after Open Palm; 2 frames for other transitions
  if (debouncer.count >= 2 || (raw === GestureType.CLOSED_FIST && debouncer.stable === GestureType.OPEN_PALM)) {
    debouncer.stable = raw;
  }
  return debouncer.stable;
}

function resetDebouncer(debouncer: GestureDebouncer) {
  debouncer.pending = GestureType.NONE;
  debouncer.count = 0;
  debouncer.stable = GestureType.NONE;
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
  primaryGesture: GestureType.NONE,
  leftGesture: GestureType.NONE,
  rightGesture: GestureType.NONE,
  twoHandBeamActive: false,
  bothFist: false
};

function isBeamPosture(g: GestureType): boolean {
  return g === GestureType.OPEN_PALM || g === GestureType.INDEX_UP || g === GestureType.PEACE_SIGN;
}

export function useHandTracking(controlMode: ControlMode) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const isInitializingRef = useRef<boolean>(false);

  const controlModeRef = useRef<ControlMode>(controlMode);
  useEffect(() => {
    controlModeRef.current = controlMode;
  }, [controlMode]);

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
  const smoothSpreadRef = useRef<number>(0.36);
  const lastPrimaryAnchorRef = useRef<Point2D | null>(null);
  const lastPrimarySeenMsRef = useRef<number>(0);

  const primaryDebouncerRef = useRef<GestureDebouncer>(createDebouncer());
  const leftDebouncerRef = useRef<GestureDebouncer>(createDebouncer());
  const rightDebouncerRef = useRef<GestureDebouncer>(createDebouncer());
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
          const optionsBase = {
            runningMode: 'VIDEO' as const,
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5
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
    const sig = `${summary.handCount}|${summary.ignoredCount}|${summary.primaryGesture}|${summary.leftGesture}|${summary.rightGesture}|${summary.twoHandBeamActive ? 1 : 0}|${summary.bothFist ? 1 : 0}`;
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
          const mode = controlModeRef.current;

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

          if (mode === 'phone') {
            const activeAnchor =
              now - lastPrimarySeenMsRef.current <= LOCK_GRACE_MS ? lastPrimaryAnchorRef.current : null;
            const { primary, ignored } = selectPrimaryHand(detectedHands, activeAnchor);

            if (primary) {
              const stableGesture = stabilizeGesture(primaryDebouncerRef.current, primary.gesture);
              const lockedPrimary: TrackedHand = { ...primary, gesture: stableGesture };

              lastPrimaryAnchorRef.current = { x: primary.screenX, y: primary.screenY };
              lastPrimarySeenMsRef.current = now;

              const mappedX = remapNormalized(primary.screenX, 0.14, 0.86);
              const mappedY = remapNormalized(primary.screenY, 0.18, 0.84);

              if (!smoothControlRef.current) {
                smoothControlRef.current = { x: mappedX, y: mappedY };
              } else {
                smoothControlRef.current = {
                  x: lerp(smoothControlRef.current.x, mappedX, 0.42),
                  y: lerp(smoothControlRef.current.y, mappedY, 0.42)
                };
              }

              trackingResultRef.current = {
                mode: 'phone',
                primaryHand: lockedPrimary,
                leftHand: null,
                rightHand: null,
                ignoredHands: ignored,
                handCount: 1,
                controlPoint: { ...smoothControlRef.current },
                handSpread: 0.34,
                twoHandBeamActive: false,
                bothOpen: false,
                bothFist: false
              };

              syncHudIfChanged({
                handCount: 1,
                ignoredCount: ignored.length,
                primaryGesture: stableGesture,
                leftGesture: GestureType.NONE,
                rightGesture: GestureType.NONE,
                twoHandBeamActive: false,
                bothFist: false
              });
            } else {
              resetDebouncer(primaryDebouncerRef.current);
              smoothControlRef.current = null;
              trackingResultRef.current = null;
              syncHudIfChanged(INITIAL_HUD);
            }
          } else {
            // === LAPTOP MODE: 1-Hand Full Twin Cannon Control + 2-Hand Beam Gun! ===
            const foreground = detectedHands.filter(h => h.palmSpan >= 0.048);
            const activePool = foreground.length > 0 ? foreground : detectedHands;
            const ignored = detectedHands.filter(h => !activePool.includes(h));

            let leftHand: TrackedHand | null = null;
            let rightHand: TrackedHand | null = null;

            if (activePool.length >= 2) {
              const sorted = [...activePool].sort((a, b) => a.screenX - b.screenX);
              leftHand = {
                ...sorted[0],
                side: 'left',
                gesture: stabilizeGesture(leftDebouncerRef.current, sorted[0].gesture)
              };
              rightHand = {
                ...sorted[1],
                side: 'right',
                gesture: stabilizeGesture(rightDebouncerRef.current, sorted[1].gesture)
              };
            } else if (activePool.length === 1) {
              const single = activePool[0];
              const stableGesture = stabilizeGesture(primaryDebouncerRef.current, single.gesture);
              if (single.screenX < 0.5) {
                leftHand = { ...single, side: 'left', gesture: stableGesture };
                resetDebouncer(rightDebouncerRef.current);
              } else {
                rightHand = { ...single, side: 'right', gesture: stableGesture };
                resetDebouncer(leftDebouncerRef.current);
              }
            } else {
              resetDebouncer(primaryDebouncerRef.current);
              resetDebouncer(leftDebouncerRef.current);
              resetDebouncer(rightDebouncerRef.current);
            }

            const count = (leftHand ? 1 : 0) + (rightHand ? 1 : 0);
            if (count > 0) {
              let rawX: number;
              let rawY: number;

              if (leftHand && rightHand) {
                const midX = (leftHand.screenX + rightHand.screenX) * 0.5;
                const midY = (leftHand.screenY + rightHand.screenY) * 0.5;
                rawX = remapNormalized(midX, 0.22, 0.78);
                rawY = remapNormalized(midY, 0.2, 0.82);

                const rawSpread = clamp(rightHand.screenX - leftHand.screenX, 0.1, 0.78);
                smoothSpreadRef.current = lerp(smoothSpreadRef.current, rawSpread, 0.3);
              } else {
                const active = leftHand ?? rightHand!;
                rawX = remapNormalized(active.screenX, 0.14, 0.86);
                rawY = remapNormalized(active.screenY, 0.18, 0.84);
                smoothSpreadRef.current = lerp(smoothSpreadRef.current, 0.34, 0.2);
              }

              if (!smoothControlRef.current) {
                smoothControlRef.current = { x: rawX, y: rawY };
              } else {
                smoothControlRef.current = {
                  x: lerp(smoothControlRef.current.x, rawX, 0.44),
                  y: lerp(smoothControlRef.current.y, rawY, 0.44)
                };
              }

              const bothOpen = Boolean(
                leftHand?.gesture === GestureType.OPEN_PALM &&
                  rightHand?.gesture === GestureType.OPEN_PALM
              );
              const bothFist = Boolean(
                leftHand?.gesture === GestureType.CLOSED_FIST &&
                  rightHand?.gesture === GestureType.CLOSED_FIST
              );
              // Raise both hands (open palms, index up, or peace) to ignite the Two-Hand Beam Gun!
              const twoHandBeamActive = Boolean(
                leftHand &&
                  rightHand &&
                  isBeamPosture(leftHand.gesture) &&
                  isBeamPosture(rightHand.gesture)
              );

              const primaryHand = leftHand ?? rightHand;

              trackingResultRef.current = {
                mode: 'laptop',
                primaryHand,
                leftHand,
                rightHand,
                ignoredHands: ignored,
                handCount: count,
                controlPoint: { ...smoothControlRef.current },
                handSpread: smoothSpreadRef.current,
                twoHandBeamActive,
                bothOpen,
                bothFist
              };

              syncHudIfChanged({
                handCount: count,
                ignoredCount: ignored.length,
                primaryGesture: primaryHand?.gesture ?? GestureType.NONE,
                leftGesture: leftHand?.gesture ?? GestureType.NONE,
                rightGesture: rightHand?.gesture ?? GestureType.NONE,
                twoHandBeamActive,
                bothFist
              });
            } else {
              smoothControlRef.current = null;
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
    resetDebouncer(primaryDebouncerRef.current);
    resetDebouncer(leftDebouncerRef.current);
    resetDebouncer(rightDebouncerRef.current);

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
