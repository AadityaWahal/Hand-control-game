import React, { useEffect, useRef } from 'react';
import { ControlMode, GestureType, HandTrackingFrame, TrackedHand } from '../types';
import { X } from 'lucide-react';

interface WebcamStreamProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  trackingResultRef: React.MutableRefObject<HandTrackingFrame | null>;
  cameraEnabled: boolean;
  controlMode: ControlMode;
  onClose: () => void;
}

const FINGER_CHAINS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20]
];

const SHORT_GESTURE: Record<GestureType, string> = {
  [GestureType.NONE]: 'IDLE',
  [GestureType.INDEX_UP]: 'UP-FIRE',
  [GestureType.INDEX_DOWN]: 'DOWN',
  [GestureType.PEACE_SIGN]: 'SPREAD',
  [GestureType.OPEN_PALM]: 'COLLECT',
  [GestureType.CLOSED_FIST]: 'BLAST'
};

function getGestureColor(gesture: GestureType, beamActive: boolean): string {
  if (beamActive) return '#fbbf24';
  switch (gesture) {
    case GestureType.INDEX_UP:
      return '#38bdf8';
    case GestureType.PEACE_SIGN:
      return '#34d399';
    case GestureType.OPEN_PALM:
      return '#fb7185';
    case GestureType.CLOSED_FIST:
      return '#f59e0b';
    case GestureType.INDEX_DOWN:
      return '#cbd5e1';
    default:
      return '#94a3b8';
  }
}

function drawHandOverlay(
  ctx: CanvasRenderingContext2D,
  hand: TrackedHand,
  w: number,
  h: number,
  badge: string,
  color: string,
  dimmed: boolean
) {
  const lm = hand.landmarks;
  if (!lm || lm.length < 21) return;

  ctx.save();
  ctx.globalAlpha = dimmed ? 0.32 : 0.92;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = dimmed ? 1.5 : Math.max(2, w / 140);

  for (const chain of FINGER_CHAINS) {
    ctx.beginPath();
    ctx.moveTo((1 - lm[chain[0]].x) * w, lm[chain[0]].y * h);
    for (let i = 1; i < chain.length; i++) {
      ctx.lineTo((1 - lm[chain[i]].x) * w, lm[chain[i]].y * h);
    }
    ctx.stroke();
  }

  const px = hand.screenX * w;
  const py = hand.screenY * h;

  ctx.beginPath();
  ctx.arc(px, py, dimmed ? 8 : 13, 0, Math.PI * 2);
  ctx.fillStyle = dimmed ? 'rgba(15, 23, 42, 0.85)' : color;
  ctx.fill();

  if (!dimmed) {
    ctx.fillStyle = '#060913';
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, px, py + 0.5);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 9px "JetBrains Mono", monospace';
    ctx.fillText(SHORT_GESTURE[hand.gesture], px, py + 21);
  } else {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('IGN', px, py + 0.5);
  }
  ctx.restore();
}

export const WebcamStream: React.FC<WebcamStreamProps> = ({
  videoRef,
  trackingResultRef,
  cameraEnabled,
  controlMode,
  onClose
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const drawPreview = () => {
      const canvas = overlayCanvasRef.current;
      const video = videoRef.current;

      if (canvas && video && cameraEnabled && video.readyState >= 2 && video.videoWidth > 0) {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        ctx.save();
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.restore();

        const frame = trackingResultRef.current;
        if (!frame) return;

        for (const ignored of frame.ignoredHands) {
          drawHandOverlay(ctx, ignored, canvas.width, canvas.height, 'IGN', '#94a3b8', true);
        }

        if (frame.mode === 'phone') {
          if (frame.primaryHand) {
            drawHandOverlay(
              ctx,
              frame.primaryHand,
              canvas.width,
              canvas.height,
              '1P',
              getGestureColor(frame.primaryHand.gesture, false),
              false
            );
          }
        } else {
          if (frame.leftHand) {
            drawHandOverlay(
              ctx,
              frame.leftHand,
              canvas.width,
              canvas.height,
              frame.twoHandBeamActive ? 'BM' : 'L',
              getGestureColor(frame.leftHand.gesture, frame.twoHandBeamActive),
              false
            );
          }
          if (frame.rightHand) {
            drawHandOverlay(
              ctx,
              frame.rightHand,
              canvas.width,
              canvas.height,
              frame.twoHandBeamActive ? 'BM' : 'R',
              getGestureColor(frame.rightHand.gesture, frame.twoHandBeamActive),
              false
            );
          }
        }
      }
    };

    drawPreview();
    const timer = window.setInterval(drawPreview, 70);
    return () => window.clearInterval(timer);
  }, [cameraEnabled, trackingResultRef, videoRef]);

  return (
    <div
      className="fixed bottom-14 right-4 z-30 w-48 sm:w-56 aspect-[4/3] rounded-xl overflow-hidden bg-slate-950/90 border border-white/15 shadow-2xl animate-fade-in"
      aria-label="Optional background camera preview"
    >
      <canvas ref={overlayCanvasRef} className="w-full h-full block object-cover" />
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-2.5 py-1.5 bg-gradient-to-b from-black/80 to-transparent">
        <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
          {controlMode === 'laptop' ? '2-Hand Beam Preview' : '1-Hand Lock Preview'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="w-6 h-6 rounded-md flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
          aria-label="Hide camera preview"
          title="Hide preview (camera keeps tracking in background)"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
