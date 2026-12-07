import { useState, useEffect, useRef } from 'react';
import { useHandTracking } from './hooks/useHandTracking';
import { GameCanvas } from './components/GameCanvas';
import { WebcamStream } from './components/WebcamStream';
import { ControlMode, Difficulty, GameStatus } from './types';

function detectDefaultControlMode(): ControlMode {
  if (typeof window === 'undefined') return 'laptop';
  const isNarrow = window.innerWidth < 820;
  const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return isNarrow || isCoarsePointer ? 'phone' : 'laptop';
}

export default function App() {
  const [controlMode, setControlMode] = useState<ControlMode>(detectDefaultControlMode);

  const {
    videoRef,
    status,
    statusMessage,
    cameraEnabled,
    handHud,
    trackingResultRef,
    startCamera,
    stopCamera
  } = useHandTracking(controlMode);

  const [gameStatus, setGameStatus] = useState<GameStatus>('title');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [showCameraPreview, setShowCameraPreview] = useState<boolean>(false);

  const hasAutoStartedRef = useRef<boolean>(false);

  // Automatically start the background webcam stream once MediaPipe is ready (unless permission is blocked)
  useEffect(() => {
    if (status === 'ready' && !cameraEnabled && !hasAutoStartedRef.current) {
      hasAutoStartedRef.current = true;
      void startCamera({ auto: true });
    }
  }, [status, cameraEnabled, startCamera]);

  // Hide optional preview when camera turns off
  useEffect(() => {
    if (!cameraEnabled && showCameraPreview) {
      setShowCameraPreview(false);
    }
  }, [cameraEnabled, showCameraPreview]);

  return (
    <main className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#060913]">
      {/* Silent background video element: 1px invisible (not display:none) so browsers never throttle frames */}
      <video
        ref={videoRef}
        className="fixed top-0 left-0 w-px h-px opacity-0 pointer-events-none -z-10"
        playsInline
        muted
        autoPlay
        aria-hidden="true"
      />

      {/* Full-Screen Dual-Version Arcade Game */}
      <GameCanvas
        trackingResultRef={trackingResultRef}
        trackingStatus={status}
        statusMessage={statusMessage}
        cameraEnabled={cameraEnabled}
        handHud={handHud}
        controlMode={controlMode}
        setControlMode={setControlMode}
        gameStatus={gameStatus}
        setGameStatus={setGameStatus}
        difficulty={difficulty}
        setDifficulty={setDifficulty}
        startCamera={() => {
          void startCamera();
        }}
        stopCamera={stopCamera}
        showCameraPreview={showCameraPreview}
        onToggleCameraPreview={() => setShowCameraPreview(prev => !prev)}
      />

      {/* Optional floating camera preview (hidden by default so camera works purely in background) */}
      {cameraEnabled && showCameraPreview && (
        <WebcamStream
          videoRef={videoRef}
          trackingResultRef={trackingResultRef}
          cameraEnabled={cameraEnabled}
          controlMode={controlMode}
          onClose={() => setShowCameraPreview(false)}
        />
      )}
    </main>
  );
}
