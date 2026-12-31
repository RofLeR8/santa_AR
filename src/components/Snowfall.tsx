import { useEffect, useRef } from 'react';

interface SnowfallProps {
  /** Approximate number of flakes for a 390×844 viewport. */
  density?: number;
  className?: string;
  /** Wind push to the right, in px per second. */
  wind?: number;
}

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
  blur: boolean;
}

/**
 * Lightweight canvas snowfall for the landing page. It scales the number of
 * flakes with the viewport, pauses when the tab is hidden and renders a single
 * static frame when the user prefers reduced motion.
 */
export function Snowfall({ density = 70, className, wind = 9 }: SnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let time = 0;

    const createFlake = (randomY: boolean): Flake => {
      const depth = Math.random();
      const radius = depth > 0.82 ? 2.6 + Math.random() * 1.8 : 0.9 + Math.random() * 1.6;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -10 - Math.random() * 40,
        radius,
        speed: radius > 2.6 ? 34 + Math.random() * 28 : 22 + depth * 46,
        drift: 8 + Math.random() * 26,
        phase: Math.random() * Math.PI * 2,
        alpha: radius > 2.6 ? 0.35 + Math.random() * 0.3 : 0.55 + Math.random() * 0.4,
        blur: radius > 3,
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width || window.innerWidth);
      height = Math.max(1, rect.height || window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(density * Math.min(1.7, Math.max(0.65, (width * height) / (390 * 844))));
      flakes = Array.from({ length: count }, () => createFlake(true));
    };

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#ffffff';
      for (const flake of flakes) {
        if (!reducedMotion) {
          flake.y += flake.speed * dt;
          flake.x += (Math.sin(time * 0.7 + flake.phase) * flake.drift + wind) * dt;
          if (flake.y - flake.radius > height + 8) {
            flake.y = -12;
            flake.x = Math.random() * (width + 60) - 30;
          }
          if (flake.x > width + 24) flake.x = -20;
          if (flake.x < -24) flake.x = width + 20;
        }
        ctx.globalAlpha = flake.alpha;
        if (flake.blur) ctx.filter = 'blur(1.1px)';
        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        ctx.fill();
        if (flake.blur) ctx.filter = 'none';
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      const dt = last > 0 ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      time += dt;
      draw(dt);
      raf = window.requestAnimationFrame(tick);
    };

    resize();
    if (reducedMotion) {
      draw(0);
    } else {
      raf = window.requestAnimationFrame(tick);
    }

    const onResize = () => {
      resize();
      if (reducedMotion) draw(0);
    };
    const onVisibility = () => {
      if (reducedMotion) return;
      if (document.hidden) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      } else if (!raf) {
        last = 0;
        raf = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [density, wind]);

  return <canvas ref={canvasRef} className={className ?? 'snowfall'} aria-hidden="true" />;
}
