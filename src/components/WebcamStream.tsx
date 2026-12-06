import React, { useEffect, useRef } from 'react';
import { TrackingResult, GestureType } from '../types';
import { X } from 'lucide-react';

interface WebcamStreamProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  trackingResultRef: React.MutableRefObject<TrackingResult | null>;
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

/**
 * Optional floating picture-in-picture camera preview.
 * Hidden by default so the camera runs invisibly in the background;
 * toggled on only if the player wants to verify framing or lighting.
 */
export const WebcamStream: React.FC<WebcamStreamProps> = ({
  videoRef,
  trackingResultRef,
  cameraEnabled,
  onClose
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let animFrame = 0;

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

          // Draw mirrored video frame
          ctx.save();
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          ctx.restore();

          // Draw subtle hand skeleton overlay
          const result = trackingResultRef.current;
          if (result?.landmarks) {
            const lm = result.landmarks;
            const w = canvas.width;
            const h = canvas.height;

            const getPos = (idx: number) => ({
              x: (1 - lm[idx].x) * w,
              y: lm[idx].y * h
            });

            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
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

            ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            for (const [a, b] of PALM_CONNECTIONS) {
              const pa = getPos(a);
              const pb = getPos(b);
              ctx.beginPath();
              ctx.moveTo(pa.x, pa.y);
              ctx.lineTo(pb.x, pb.y);
              ctx.stroke();
            }

            for (let i = 0; i < lm.length; i++) {
              const pt = getPos(i);
              if (i === 8) {
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#38bdf8';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
                ctx.stroke();
              } else if (i === 4 && result.gesture === GestureType.FINGER_GUN) {
                ctx.fillStyle = '#f59e0b';
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
                ctx.fill();
              } else {
                ctx.fillStyle = '#f43f5e';
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }
      }

      animFrame = requestAnimationFrame(drawPreview);
    };

    animFrame = requestAnimationFrame(drawPreview);
    return () => cancelAnimationFrame(animFrame);
  }, [cameraEnabled, trackingResultRef, videoRef]);

  return (
    <div
      className="fixed bottom-16 right-4 z-30 w-48 sm:w-56 aspect-[4/3] rounded-xl overflow-hidden bg-slate-950/90 border border-white/15 shadow-2xl animate-fade-in"
      aria-label="Optional hand tracking camera preview"
    >
      <canvas ref={overlayCanvasRef} className="w-full h-full block object-cover" />
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-2.5 py-1.5 bg-gradient-to-b from-black/75 to-transparent">
        <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
          Camera Preview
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
