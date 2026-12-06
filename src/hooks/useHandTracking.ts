import { useEffect, useRef, useState, useCallback } from 'react';
import { GestureType, TrackingResult, TrackingStatus } from '../types';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { detectGesture, getPalmCenter, lerp } from '../gestureLogic';

const CDN_WASM_SOURCES = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm'
];
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function isLocalWasmAvailable(localBase: string): Promise<boolean> {
  try {
    const res = await fetch(`${localBase}/vision_wasm_internal.js`, { method: 'HEAD' });
    if (!res.ok) return false;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Reject SPA HTML fallbacks so we never inject index.html as a WASM loader script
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
  const [statusMessage, setStatusMessage] = useState<string>('Preparing hand tracker...');
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(false);
  const [handDetected, setHandDetected] = useState<boolean>(false);
  const [detectedGesture, setDetectedGesture] = useState<GestureType>(GestureType.NONE);

  // High-frequency tracking data kept in a ref so the 60fps game canvas reads zero-latency coordinates
  // without triggering 30-60Hz React component re-renders.
  const trackingResultRef = useRef<TrackingResult | null>(null);

  const loopActiveRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const isRequestingCameraRef = useRef<boolean>(false);
  const lastVideoTimeRef = useRef<number>(-1);
  const lastTimestampMsRef = useRef<number>(0);

  // Light gesture hysteresis to avoid single-frame jitter between adjacent gestures
  const pendingGestureRef = useRef<GestureType>(GestureType.NONE);
  const pendingCountRef = useRef<number>(0);
  const stableGestureRef = useRef<GestureType>(GestureType.NONE);
  const handPresentRef = useRef<boolean>(false);

  // Smoothed cursor coordinates in normalized [0, 1] camera space
  const smoothCursorRef = useRef<{ x: number; y: number } | null>(null);

  const initLandmarker = useCallback(async () => {
    if (landmarkerRef.current) {
      setStatus('ready');
      setStatusMessage('Camera tracking ready');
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
          try {
            landmarker = await HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate: 'GPU'
              },
              runningMode: 'VIDEO',
              numHands: 1,
              minHandDetectionConfidence: 0.55,
              minHandPresenceConfidence: 0.55,
              minTrackingConfidence: 0.55
            });
          } catch {
            // Automatic CPU fallback when WebGL/GPU delegate is unavailable
            landmarker = await HandLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate: 'CPU'
              },
              runningMode: 'VIDEO',
              numHands: 1,
              minHandDetectionConfidence: 0.55,
              minHandPresenceConfidence: 0.55,
              minTrackingConfidence: 0.55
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
    } catch (err) {
      console.error('HandLandmarker initialization failed:', err);
      setStatus('error');
      setStatusMessage('Hand tracking model unavailable. Mouse & keyboard controls active.');
    } finally {
      isInitializingRef.current = false;
    }
  }, []);

  const trackingLoop = useCallback(() => {
    if (!loopActiveRef.current) return;

    const video = videoRef.current;
    const landmarker = landmarkerRef.current;

    if (video && landmarker && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      // Only run inference when a fresh camera frame has arrived
      if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;

        const nowMs = Math.max(performance.now(), lastTimestampMsRef.current + 1);
        lastTimestampMsRef.current = nowMs;

        try {
          const detectionResult = landmarker.detectForVideo(video, nowMs);

          if (detectionResult.landmarks && detectionResult.landmarks.length > 0) {
            const rawLandmarks = detectionResult.landmarks[0];
            const landmarks = rawLandmarks.map(p => ({ x: p.x, y: p.y, z: p.z }));
            const rawGesture = detectGesture(landmarks);
            const palmCenter = getPalmCenter(landmarks);

            // 2-frame debounce for discrete gesture switches so rapid fire/charging stays steady
            if (rawGesture === pendingGestureRef.current) {
              pendingCountRef.current += 1;
            } else {
              pendingGestureRef.current = rawGesture;
              pendingCountRef.current = 1;
            }

            if (pendingCountRef.current >= 2 || rawGesture === GestureType.CLOSED_FIST) {
              if (stableGestureRef.current !== rawGesture) {
                stableGestureRef.current = rawGesture;
                setDetectedGesture(rawGesture);
              }
            }

            // Use index tip when pointing/shooting, palm center when charging/fist for steadier piloting
            const targetPoint =
              stableGestureRef.current === GestureType.OPEN_PALM ||
              stableGestureRef.current === GestureType.CLOSED_FIST
                ? palmCenter
                : { x: landmarks[8].x, y: landmarks[8].y };

            if (!smoothCursorRef.current) {
              smoothCursorRef.current = { x: targetPoint.x, y: targetPoint.y };
            } else {
              smoothCursorRef.current = {
                x: lerp(smoothCursorRef.current.x, targetPoint.x, 0.45),
                y: lerp(smoothCursorRef.current.y, targetPoint.y, 0.45)
              };
            }

            const isLeftHand = detectionResult.handedness?.[0]?.[0]?.categoryName === 'Left';

            trackingResultRef.current = {
              gesture: stableGestureRef.current,
              cursorPosition: { ...smoothCursorRef.current },
              rawHandCenter: palmCenter,
              confidence: detectionResult.handedness?.[0]?.[0]?.score ?? 0.85,
              isLeftHand,
              landmarks
            };

            if (!handPresentRef.current) {
              handPresentRef.current = true;
              setHandDetected(true);
            }
          } else {
            trackingResultRef.current = null;
            smoothCursorRef.current = null;
            pendingGestureRef.current = GestureType.NONE;
            pendingCountRef.current = 0;

            if (stableGestureRef.current !== GestureType.NONE) {
              stableGestureRef.current = GestureType.NONE;
              setDetectedGesture(GestureType.NONE);
            }
            if (handPresentRef.current) {
              handPresentRef.current = false;
              setHandDetected(false);
            }
          }
        } catch (predictErr) {
          console.error('Hand tracking frame error:', predictErr);
        }
      }
    }

    if (loopActiveRef.current) {
      rafIdRef.current = requestAnimationFrame(trackingLoop);
    }
  }, []);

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
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
          frameRate: { ideal: 30 }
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
      setStatusMessage('Background camera active');

      lastVideoTimeRef.current = -1;
      loopActiveRef.current = true;
      rafIdRef.current = requestAnimationFrame(trackingLoop);
    } catch (error) {
      console.error('Camera access denied or unavailable:', error);
      setCameraEnabled(false);
      setStatusMessage('Camera unavailable. Mouse & keyboard controls ready.');
    } finally {
      isRequestingCameraRef.current = false;
    }
  }, [trackingLoop]);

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
    smoothCursorRef.current = null;
    stableGestureRef.current = GestureType.NONE;
    handPresentRef.current = false;
    setCameraEnabled(false);
    setHandDetected(false);
    setDetectedGesture(GestureType.NONE);
    setStatusMessage('Background camera paused');
  }, []);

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
    handDetected,
    detectedGesture,
    trackingResultRef,
    startCamera,
    stopCamera
  };
}
