import { useEffect, useRef, useState, useCallback } from 'react';
import {
  DualHandTrackingResult,
  GestureType,
  HandHudSummary,
  SingleHandState,
  TrackingStatus
} from '../types';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { detectGesture, getPalmCenter, lerp } from '../gestureLogic';

const CDN_WASM_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm'
];
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Run MediaPipe inference at ~16Hz (every 60ms) so the 60fps game loop stays buttery smooth
// while smooth lerp interpolation bridges frames with zero perceived latency.
const INFERENCE_INTERVAL_MS = 60;

const EMPTY_HUD_SUMMARY: HandHudSummary = {
  handCount: 0,
  leftState: 'off',
  rightState: 'off',
  bothOpen: false
};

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

export function useHandTracking() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const isInitializingRef = useRef<boolean>(false);

  const [status, setStatus] = useState<TrackingStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Preparing dual-hand tracker...');
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(false);
  const [handHud, setHandHud] = useState<HandHudSummary>(EMPTY_HUD_SUMMARY);

  const trackingResultRef = useRef<DualHandTrackingResult | null>(null);

  const loopActiveRef = useRef<boolean>(false);
  const timerIdRef = useRef<number | null>(null);
  const isRequestingCameraRef = useRef<boolean>(false);
  const lastVideoTimeRef = useRef<number>(-1);
  const lastTimestampMsRef = useRef<number>(0);
  const smoothControlXRef = useRef<number | null>(null);
  const lastHudKeyRef = useRef<string>('0:off:off:false');

  const initLandmarker = useCallback(async () => {
    if (landmarkerRef.current) {
      setStatus('ready');
      setStatusMessage('Dual-hand tracking ready');
      return;
    }
    if (isInitializingRef.current) return;
    isInitializingRef.current = true;

    setStatus('loading');
    setStatusMessage('Loading dual-hand tracking model...');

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
          const sharedOptions = {
            runningMode: 'VIDEO' as const,
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5
          };

          try {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate: 'GPU'
              },
              ...sharedOptions
            });
          } catch {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate: 'CPU'
              },
              ...sharedOptions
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
      setStatusMessage('Background dual-hand tracking ready');
    } catch (err) {
      console.error('HandLandmarker initialization failed:', err);
      setStatus('error');
      setStatusMessage('Hand tracking model unavailable. Mouse & keyboard controls active.');
    } finally {
      isInitializingRef.current = false;
    }
  }, []);

  const syncHudSummary = useCallback((next: HandHudSummary) => {
    const key = `${next.handCount}:${next.leftState}:${next.rightState}:${next.bothOpen}`;
    if (key !== lastHudKeyRef.current) {
      lastHudKeyRef.current = key;
      setHandHud(next);
    }
  }, []);

  const runTrackingStep = useCallback(() => {
    if (!loopActiveRef.current) return;

    const video = videoRef.current;
    const landmarker = landmarkerRef.current;

    if (video && landmarker && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;

        const nowMs = Math.max(performance.now(), lastTimestampMsRef.current + 1);
        lastTimestampMsRef.current = nowMs;

        try {
          const detection = landmarker.detectForVideo(video, nowMs);
          const rawList = detection.landmarks ?? [];

          if (rawList.length > 0) {
            const count = Math.min(2, rawList.length);
            let leftHand: SingleHandState | null = null;
            let rightHand: SingleHandState | null = null;

            const parseHand = (idx: number) => {
              const landmarks = rawList[idx];
              const palm = getPalmCenter(landmarks);
              const screenX = 1 - palm.x;
              const screenY = palm.y;
              const gesture = detectGesture(landmarks);
              const confidence = detection.handedness?.[idx]?.[0]?.score ?? 0.85;
              const mpLabel = detection.handedness?.[idx]?.[0]?.categoryName;
              const guessedSide: 'left' | 'right' | null =
                mpLabel === 'Right' ? 'left' : mpLabel === 'Left' ? 'right' : null;
              return {
                landmarks,
                screenX,
                screenY,
                gesture,
                isOpenPalm: gesture === GestureType.OPEN_PALM,
                confidence,
                guessedSide
              };
            };

            if (count === 2) {
              const h0 = parseHand(0);
              const h1 = parseHand(1);
              const [first, second] = h0.screenX <= h1.screenX ? [h0, h1] : [h1, h0];
              leftHand = {
                side: 'left',
                gesture: first.gesture,
                isOpenPalm: first.isOpenPalm,
                screenX: first.screenX,
                screenY: first.screenY,
                confidence: first.confidence,
                landmarks: first.landmarks
              };
              rightHand = {
                side: 'right',
                gesture: second.gesture,
                isOpenPalm: second.isOpenPalm,
                screenX: second.screenX,
                screenY: second.screenY,
                confidence: second.confidence,
                landmarks: second.landmarks
              };
            } else {
              const only = parseHand(0);
              const side: 'left' | 'right' =
                only.screenX < 0.46
                  ? 'left'
                  : only.screenX > 0.54
                    ? 'right'
                    : (only.guessedSide ?? (only.screenX < 0.5 ? 'left' : 'right'));

              const handObj: SingleHandState = {
                side,
                gesture: only.gesture,
                isOpenPalm: only.isOpenPalm,
                screenX: only.screenX,
                screenY: only.screenY,
                confidence: only.confidence,
                landmarks: only.landmarks
              };
              if (side === 'left') leftHand = handObj;
              else rightHand = handObj;
            }

            const bothOpen = Boolean(leftHand?.isOpenPalm && rightHand?.isOpenPalm);
            const rawControlX =
              leftHand && rightHand
                ? (leftHand.screenX + rightHand.screenX) * 0.5
                : leftHand
                  ? leftHand.screenX
                  : rightHand
                    ? rightHand.screenX
                    : null;

            if (rawControlX !== null) {
              smoothControlXRef.current =
                smoothControlXRef.current === null
                  ? rawControlX
                  : lerp(smoothControlXRef.current, rawControlX, 0.55);
            }

            trackingResultRef.current = {
              leftHand,
              rightHand,
              handCount: count,
              bothOpen,
              controlX: smoothControlXRef.current
            };

            syncHudSummary({
              handCount: count,
              leftState: leftHand ? (leftHand.isOpenPalm ? 'open' : 'ready') : 'off',
              rightState: rightHand ? (rightHand.isOpenPalm ? 'open' : 'ready') : 'off',
              bothOpen
            });
          } else {
            trackingResultRef.current = null;
            smoothControlXRef.current = null;
            syncHudSummary(EMPTY_HUD_SUMMARY);
          }
        } catch (predictErr) {
          console.error('Hand tracking frame error:', predictErr);
        }
      }
    }

    if (loopActiveRef.current) {
      timerIdRef.current = window.setTimeout(runTrackingStep, INFERENCE_INTERVAL_MS);
    }
  }, [syncHudSummary]);

  const startCamera = useCallback(async () => {
    if (activeStreamRef.current || isRequestingCameraRef.current) return;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraEnabled(false);
      setStatusMessage('Camera API requires HTTPS or a supported browser. Mouse & keyboard active.');
      return;
    }

    isRequestingCameraRef.current = true;
    setStatusMessage('Enabling background camera...');

    try {
      // Lightweight 320x240 stream cuts pixel processing by 75% with identical landmark accuracy
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 320, max: 480 },
          height: { ideal: 240, max: 360 },
          facingMode: 'user',
          frameRate: { ideal: 20, max: 24 }
        },
        audio: false
      });

      activeStreamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch (playErr) {
          console.warn('Video play deferred:', playErr);
        }
      }

      setCameraEnabled(true);
      setStatusMessage('Background dual-hand camera active');

      lastVideoTimeRef.current = -1;
      loopActiveRef.current = true;
      timerIdRef.current = window.setTimeout(runTrackingStep, 0);
    } catch (error) {
      console.error('Camera access denied or unavailable:', error);
      setCameraEnabled(false);
      setStatusMessage('Camera unavailable. Mouse & keyboard controls ready.');
    } finally {
      isRequestingCameraRef.current = false;
    }
  }, [runTrackingStep]);

  const stopCamera = useCallback(() => {
    loopActiveRef.current = false;
    if (timerIdRef.current !== null) {
      window.clearTimeout(timerIdRef.current);
      timerIdRef.current = null;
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
    smoothControlXRef.current = null;
    setCameraEnabled(false);
    syncHudSummary(EMPTY_HUD_SUMMARY);
    setStatusMessage('Background camera paused');
  }, [syncHudSummary]);

  useEffect(() => {
    initLandmarker();

    return () => {
      loopActiveRef.current = false;
      if (timerIdRef.current !== null) {
        window.clearTimeout(timerIdRef.current);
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
