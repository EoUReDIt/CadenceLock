import { useEffect, useRef, useState } from 'react';
import { computeBarLayout } from './waveformLayout';

interface WaveformCanvasProps {
  peaks: number[];
  height?: number;
  accentColor?: string;
  progress?: number;
  label?: string;
}

export function WaveformCanvas({
  peaks,
  height = 84,
  accentColor = '#2563EB',
  progress = 0,
  label,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cssWidth, setCssWidth] = useState(0);

  // Redraw whenever the canvas is resized (rotation, sidebar toggle, window resize).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      setCssWidth(Math.round(entries[0].contentRect.width));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = cssWidth || canvas.getBoundingClientRect().width;
    if (width <= 0) return;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // Subtle baseline hairline
    const midY = height / 2;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    if (peaks.length === 0) return;

    const { slot, barWidth } = computeBarLayout(width, peaks.length);
    const playedIdx = Math.floor(progress * peaks.length);

    for (let i = 0; i < peaks.length; i++) {
      const amp = Math.max(0.05, Math.min(1, peaks[i]));
      const barHeight = amp * (height - 14);
      const x = i * slot;
      const y = midY - barHeight / 2;

      ctx.fillStyle = progress > 0 && i <= playedIdx ? '#0F172A' : accentColor;
      ctx.globalAlpha = progress > 0 && i <= playedIdx ? 0.95 : 0.78;
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, Math.min(1.5, barWidth / 2));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }, [peaks, height, accentColor, progress, cssWidth]);

  return (
    <div className="w-full">
      {label && (
        <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
          <span>{label}</span>
          <span className="font-mono tabular-nums">{peaks.length} frames</span>
        </div>
      )}
      <canvas
        ref={canvasRef}
        style={{ height: `${height}px` }}
        className="w-full block rounded-lg bg-slate-50 border border-slate-200/80"
        aria-label={label || 'Audio waveform visualization'}
      />
    </div>
  );
}
