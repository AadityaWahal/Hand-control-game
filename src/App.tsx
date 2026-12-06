import { useState, useEffect, useRef } from 'react';
import { useHandTracking } from './hooks/useHandTracking';
import { GameCanvas } from './components/GameCanvas';
import { WebcamStream } from './components/WebcamStream';
import { Difficulty, GameStatus } from './types';

export default function App() {
  const {
    videoRef,
    status,
    statusMessage,
    cameraEnabled,
    handHud,
    trackingResultRef,
    startCamera,
    stopCamera
  } = useHandTracking();

  const [gameStatus, setGameStatus] = useState<GameStatus>('title');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [showCameraPreview, setShowCameraPreview] = useState<boolean>(false);

  const hasAutoStartedRef = useRef<boolean>(false);

  // Automatically start the silent background webcam stream once MediaPipe is ready
  useEffect(() => {
    if (status === 'ready' && !cameraEnabled && !hasAutoStartedRef.current) {
      hasAutoStartedRef.current = true;
      startCamera();
    }
  }, [status, cameraEnabled, startCamera]);

  useEffect(() => {
    if (!cameraEnabled && showCameraPreview) {
      setShowCameraPreview(false);
    }
  }, [cameraEnabled, showCameraPreview]);

  return (
    <main className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#060913]">
      {/* Silent background video element: kept 1px invisible (not display:none) so browsers never throttle webcam frames */}
      <video
        ref={videoRef}
        className="fixed top-0 left-0 w-px h-px opacity-0 pointer-events-none -z-10"
        playsInline
        muted
        autoPlay
        aria-hidden="true"
      />

      {/* Full-Screen Dual-Repulsor Dead Line Game */}
      <GameCanvas
        trackingResultRef={trackingResultRef}
        trackingStatus={status}
        statusMessage={statusMessage}
        cameraEnabled={cameraEnabled}
        handHud={handHud}
        gameStatus={gameStatus}
        setGameStatus={setGameStatus}
        difficulty={difficulty}
        setDifficulty={setDifficulty}
        startCamera={startCamera}
        stopCamera={stopCamera}
        showCameraPreview={showCameraPreview}
        onToggleCameraPreview={() => setShowCameraPreview(prev => !prev)}
      />

      {/* Optional floating camera preview (off by default so camera works silently in background) */}
      {cameraEnabled && showCameraPreview && (
        <WebcamStream
          videoRef={videoRef}
          trackingResultRef={trackingResultRef}
          cameraEnabled={cameraEnabled}
          onClose={() => setShowCameraPreview(false)}
        />
      )}
    </main>
  );
}
