import React, { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  waveform: Float32Array | null;
  peakDb: number;
  active: boolean;
  height?: number;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  waveform,
  peakDb,
  active,
  height = 112,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 400;
    const h = canvas.clientHeight || height;

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, h);

    // Subtle baseline grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(width, h / 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.25);
    ctx.lineTo(width, h * 0.25);
    ctx.moveTo(0, h * 0.75);
    ctx.lineTo(width, h * 0.75);
    ctx.stroke();

    if (!waveform || waveform.length === 0 || !active) {
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(width, h / 2);
      ctx.stroke();
      return;
    }

    const len = waveform.length;
    const slice = width / Math.max(1, len - 1);
    const amp = h * 0.42;

    ctx.strokeStyle = peakDb > -3 ? '#f59e0b' : '#10b981';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < len; i++) {
      const x = i * slice;
      const y = h / 2 - Math.max(-1, Math.min(1, waveform[i])) * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [waveform, peakDb, active, height]);

  const normalizedLevel = Math.max(0, Math.min(100, ((peakDb + 60) / 60) * 100));

  return (
    <div className="space-y-2.5">
      <div
        className="w-full rounded-lg bg-[#0d1015] border border-[#1f2430] overflow-hidden"
        style={{ height }}
      >
        <canvas ref={canvasRef} className="w-full h-full block" aria-label="Forma de onda de audio" />
      </div>

      {/* Horizontal VU level meter */}
      <div className="flex items-center gap-3">
        <div className="flex-1 h-2 rounded-full bg-[#1a1f29] overflow-hidden">
          <div
            className={`h-full transition-[width] duration-75 ${
              peakDb > -3 ? 'bg-amber-400' : peakDb > -18 ? 'bg-emerald-400' : 'bg-emerald-600'
            }`}
            style={{ width: active ? `${normalizedLevel}%` : '0%' }}
          />
        </div>
        <span className="font-mono tabular-nums text-xs text-slate-300 w-16 text-right shrink-0">
          {active && peakDb > -90 ? `${peakDb.toFixed(1)} dB` : 'Silencio'}
        </span>
      </div>
    </div>
  );
};
