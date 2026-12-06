import React, { useEffect, useRef } from 'react';
import { DualHandTrackingResult, SingleHandState } from '../types';
import { X } from 'lucide-react';

interface WebcamStreamProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  trackingResultRef: React.MutableRefObject<DualHandTrackingResult | null>;
  cameraEnabled: boolean;
  onClose: () => void;
}

const FINGER_CONNECTIONS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20]
];

const PALM_CONNECTIONS = [
  [5, 9],
  [9, 13],
  [13, 17]
];

function drawHandSkeleton(
  ctx: CanvasRenderingContext2D,
  hand: SingleHandState,
  w: number,
  h: number,
  bothOpen: boolean
) {
  const lm = hand.landmarks;
  if (!lm || lm.length < 21) return;

  const getPos = (idx: number) => ({
    x: (1 - lm[idx].x) * w,
    y: lm[idx].y * h
  });

  const strokeColor = bothOpen
    ? '#f59e0b'
    : hand.isOpenPalm
      ? '#38bdf8'
      : 'rgba(148, 163, 184, 0.75)';

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(2.5, w / 180);

  for (const chain of FINGER_CONNECTIONS) {
    ctx.beginPath();
    const start = getPos(chain[0]);
    ctx.moveTo(start.x, start.y);
    for (let i = 1; i < chain.length; i++) {
      const pt = getPos(chain[i]);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }

  ctx.globalAlpha = 0.55;
  for (const [a, b] of PALM_CONNECTIONS) {
    const pa = getPos(a);
    const pb = getPos(b);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Palm core badge (R1 / R2)
  const palmX = hand.screenX * w;
  const palmY = hand.screenY * h;

  ctx.fillStyle = hand.isOpenPalm ? (bothOpen ? '#f59e0b' : '#38bdf8') : '#64748b';
  ctx.beginPath();
  ctx.arc(palmX, palmY, hand.isOpenPalm ? 14 : 9, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#060913';
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(hand.side === 'left' ? 'R1' : 'R2', palmX, palmY + 0.5);
}

/**
 * Optional floating picture-in-picture dual-hand camera preview.
 * Hidden by default so the camera runs silently in the background.
 */
export const WebcamStream: React.FC<WebcamStreamProps> = ({
  videoRef,
  trackingResultRef,
  cameraEnabled,
  onClose
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const drawPreview = () => {
      const canvas = overlayCanvasRef.current;
      const video = videoRef.current;

      if (canvas && video && cameraEnabled && video.readyState >= 2 && video.videoWidth > 0) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }

          ctx.clearRect(0, 0, canvas.width, canvas.height);

          // Mirrored camera feed
          ctx.save();
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          ctx.restore();

          const result = trackingResultRef.current;
          if (result) {
            if (result.leftHand) {
              drawHandSkeleton(ctx, result.leftHand, canvas.width, canvas.height, result.bothOpen);
            }
            if (result.rightHand) {
              drawHandSkeleton(ctx, result.rightHand, canvas.width, canvas.height, result.bothOpen);
            }
          }
        }
      }
    };

    drawPreview();
    const timer = window.setInterval(drawPreview, 65);
    return () => window.clearInterval(timer);
  }, [cameraEnabled, trackingResultRef, videoRef]);

  return (
    <div
      className="fixed bottom-16 right-4 z-30 w-52 sm:w-60 aspect-[4/3] rounded-xl overflow-hidden bg-slate-950/90 border border-white/15 shadow-2xl animate-fade-in"
      aria-label="Optional dual-hand camera preview"
    >
      <canvas ref={overlayCanvasRef} className="w-full h-full block object-cover" />
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-2.5 py-1.5 bg-gradient-to-b from-black/75 to-transparent">
        <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
          R1 / R2 Camera Preview
        </span>
        <button
          type="button"
          onClick={onClose}
          className="w-6 h-6 rounded-md flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
          aria-label="Hide camera preview"
          title="Hide camera preview (tracking continues in background)"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
