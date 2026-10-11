import { useEffect, useRef } from "react";

const BARS = 32;

/** Live frequency bars driven by the player's AnalyserNode. */
export function Visualizer({ analyser, active }: { analyser: AnalyserNode; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const data = new Uint8Array(analyser.frequencyBinCount);
    let frame = 0;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const { clientWidth: w, clientHeight: h } = canvas;
      if (canvas.width !== w * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      analyser.getByteFrequencyData(data);

      const color = getComputedStyle(canvas).color;
      const gap = 3;
      const barWidth = (w - gap * (BARS - 1)) / BARS;
      ctx.fillStyle = color;
      for (let i = 0; i < BARS; i++) {
        // Speech energy sits in the lower bins. Mirror them from the centre for a symmetric pulse.
        const mirrored = Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
        const value = active ? (data[Math.floor(mirrored * data.length * 0.45) + 1] ?? 0) / 255 : 0;
        const barHeight = Math.max(3, value * h);
        ctx.globalAlpha = 0.35 + value * 0.65;
        ctx.beginPath();
        ctx.roundRect(i * (barWidth + gap), (h - barHeight) / 2, barWidth, barHeight, barWidth / 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [analyser, active]);

  return <canvas ref={canvasRef} className="viz" aria-hidden />;
}
