"use client";
import { useEffect, useRef } from "react";

export function Orb({ active = false }: { active?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    let animation = 0,
      last = 0;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const draw = (now: number) => {
      if (!motion.matches) animation = requestAnimationFrame(draw);
      if (now - last < 40 && last) return;
      last = now;
      const t = now * 0.00028 * (active ? 2.5 : 1);
      ctx.clearRect(0, 0, 600, 400);
      ctx.save();
      ctx.translate(300, 200);
      ctx.globalCompositeOperation = "lighter";
      const glow = ctx.createRadialGradient(-18, -15, 0, 0, 0, 190);
      glow.addColorStop(0, "rgba(70,61,244,.4)");
      glow.addColorStop(0.59, "rgba(59,47,208,.23)");
      glow.addColorStop(1, "rgba(35,27,200,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(-210, -200, 420, 400);
      const hue = ctx.createLinearGradient(-120, -80, 114, 76);
      hue.addColorStop(0, "#47daff");
      hue.addColorStop(0.36, "#4269ff");
      hue.addColorStop(0.67, "#8336ff");
      hue.addColorStop(1, "#ed79ff");
      ctx.strokeStyle = hue;
      for (let j = 0; j < 76; j++) {
        const p = j / 75;
        const scaleX = 0.68 + 0.3 * Math.sin(p * 3.14);
        const scaleY = 0.45 + 0.53 * Math.cos((p - 0.55) * 3);
        const offsetX = 22 * Math.cos(p * 4 + t);
        ctx.beginPath();
        for (let i = 0; i <= 170; i++) {
          const a = (i * Math.PI) / 85;
          const wave =
            Math.sin(3 * a + 3 * p + t) * 0.58 +
            Math.sin(2 * a - t * 1.2 + p * 6) * 0.42;
          const r =
            133 + (active ? 27 : 17) * wave + 7 * Math.cos(5 * a + t + p * 3);
          const x = Math.cos(a) * r * scaleX + offsetX;
          const y = Math.sin(a) * r * scaleY + 44 * Math.sin(2 * a + p * 4 + t);
          ctx.lineTo(x * 0.99 - y * 0.25, y * 0.96 + x * 0.25);
        }
        ctx.closePath();
        ctx.lineWidth = 1.15;
        ctx.globalAlpha = 0.17 + 0.26 * Math.pow(Math.cos(p * 3.14), 6);
        ctx.stroke();
      }
      ctx.restore();
    };
    draw(performance.now());
    return () => cancelAnimationFrame(animation);
  }, [active]);
  return (
    <div className={"orb" + (active ? " speaking" : "")} aria-hidden="true">
      <div className="wave">
        {Array.from({ length: 125 }, (_, i) => (
          <i
            key={i}
            style={{
              height:
                3 +
                Math.abs(Math.sin(i * 1.48) * Math.cos(i * 0.16)) *
                  Math.pow(Math.sin((i * Math.PI) / 124), 2) *
                  68,
              animationDelay: -i * 0.17 + "s",
            }}
          />
        ))}
      </div>
      <canvas width="600" height="400" ref={canvas} />
    </div>
  );
}
