import React, { useEffect, useRef, useState } from 'react';

interface NexusEmblemProps {
  size?: 'sm' | 'md' | 'hero';
  active?: boolean;
  className?: string;
}

export const NexusEmblem: React.FC<NexusEmblemProps> = ({
  size = 'sm',
  active = false,
  className = '',
}) => {
  const px = size === 'hero' ? 92 : size === 'md' ? 40 : 28;
  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 100 100"
        width={px}
        height={px}
        className="overflow-visible"
      >
        <defs>
          <linearGradient id="nexus-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#14B8A6" />
            <stop offset="50%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#0D9488" />
          </linearGradient>
          <radialGradient id="nexus-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.95" />
            <stop offset="55%" stopColor="#14B8A6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Outer Orbital Ring */}
        <circle
          cx="50"
          cy="50"
          r="44"
          fill="none"
          stroke="url(#nexus-ring-grad)"
          strokeWidth={size === 'hero' ? '1.8' : '2.5'}
          strokeDasharray="18 8 4 8"
          className={
            active
              ? 'origin-center animate-[spin_4s_linear_infinite] motion-reduce:animate-none'
              : 'origin-center animate-[spin_26s_linear_infinite] motion-reduce:animate-none'
          }
          opacity={active ? 0.95 : 0.65}
        />

        {/* Secondary Counter-Rotating Geometry */}
        <polygon
          points="50,12 83,31 83,69 50,88 17,69 17,31"
          fill="none"
          stroke="url(#nexus-ring-grad)"
          strokeWidth={size === 'hero' ? '1.6' : '2.2'}
          opacity="0.75"
        />

        {/* Intersecting Nexus Lattice */}
        <path
          d="M50 18 L50 82 M22 34 L78 66 M78 34 L22 66"
          stroke="#14B8A6"
          strokeWidth={size === 'hero' ? '1.4' : '2'}
          strokeLinecap="round"
          opacity="0.55"
        />

        {/* Inner Diamond Core */}
        <polygon
          points="50,32 68,50 50,68 32,50"
          fill="rgba(20, 184, 166, 0.14)"
          stroke="#5EEAD4"
          strokeWidth={size === 'hero' ? '1.8' : '2.4'}
        />

        {/* Luminous Core */}
        <circle
          cx="50"
          cy="50"
          r={active ? 15 : 12}
          fill="url(#nexus-core-glow)"
          className="transition-all duration-300"
        />
        <circle cx="50" cy="50" r="4.5" fill="#F2F2F0" />

        {/* Orbital Pulse Node */}
        <g
          className={
            active
              ? 'origin-center animate-[spin_2.2s_linear_infinite] motion-reduce:animate-none'
              : 'origin-center animate-[spin_10s_linear_infinite] motion-reduce:animate-none'
          }
        >
          <circle cx="50" cy="6" r={size === 'hero' ? 3.2 : 4} fill="#38BDF8" />
        </g>
      </svg>
    </div>
  );
};

interface NexusLoginHeroProps {
  children?: React.ReactNode;
}

export const NexusLoginHero: React.FC<NexusLoginHeroProps> = ({ children }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stage, setStage] = useState(0);

  // Staged cinematic formation reveal respecting prefers-reduced-motion
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setStage(4);
      return;
    }
    const timers = [
      setTimeout(() => setStage(1), 140),
      setTimeout(() => setStage(2), 420),
      setTimeout(() => setStage(3), 780),
      setTimeout(() => setStage(4), 1120),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  // GPU-friendly particle constellation backdrop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;

    const particles = Array.from({ length: 42 }, (_, idx) => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.00045,
      vy: (Math.random() - 0.5) * 0.00045,
      r: 1.1 + (idx % 3) * 0.6,
    }));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        if (!reduced) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < 0 || p.x > 1) p.vx *= -1;
          if (p.y < 0 || p.y > 1) p.vy *= -1;
        }
      }

      // Connect nearby nodes cleanly
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        const ax = a.x * width;
        const ay = a.y * height;
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          const bx = b.x * width;
          const by = b.y * height;
          const dist = Math.hypot(ax - bx, ay - by);
          if (dist < 130) {
            ctx.strokeStyle = `rgba(20, 184, 166, ${((1 - dist / 130) * 0.16).toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
        }
        ctx.fillStyle = 'rgba(94, 234, 212, 0.45)';
        ctx.beginPath();
        ctx.arc(ax, ay, a.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduced) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();
    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-neutral-800 bg-[#0A0C10] p-7 sm:p-10 text-[#F2F2F0]">
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 w-full h-full opacity-80"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-teal-500/10 blur-3xl"
        aria-hidden="true"
      />
      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center gap-8 justify-between">
        <div className="flex flex-col sm:flex-row sm:items-center gap-6">
          <div
            className={`transition-all duration-700 ${
              stage >= 1 ? 'opacity-100 scale-100' : 'opacity-0 scale-75'
            }`}
          >
            <NexusEmblem size="hero" active={stage >= 2} />
          </div>
          <div className="max-w-xl">
            <div
              className={`text-xs font-mono uppercase tracking-[0.2em] text-teal-400 transition-all duration-500 ${
                stage >= 2 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
              }`}
            >
              NEXUS AI · UNIVERSAL INTELLIGENCE ENGINE
            </div>
            <h1
              className={`mt-2.5 font-display text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.12] text-white transition-all duration-700 ${
                stage >= 3 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
              }`}
            >
              Understand, decompose, verify, and ship engineering-grade work.
            </h1>
            <p
              className={`mt-3 text-sm text-neutral-300 leading-relaxed transition-all duration-700 ${
                stage >= 4 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
              }`}
            >
              Multi-agent problem solving with differential code fuzzing, symbolic math and unit checks, real binary PDF export, structured prompt architecture, and isolated application building.
            </p>
          </div>
        </div>
        <div
          className={`shrink-0 transition-all duration-700 ${
            stage >= 4 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
};
