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
  const px = size === 'hero' ? 96 : size === 'md' ? 42 : 28;
  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 100 100" width={px} height={px} className="overflow-visible">
        <defs>
          <linearGradient id="nexus-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#14B8A6" />
            <stop offset="50%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
          <radialGradient id="nexus-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.95" />
            <stop offset="55%" stopColor="#14B8A6" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle
          cx="50"
          cy="50"
          r="44"
          fill="none"
          stroke="url(#nexus-ring-grad)"
          strokeWidth={size === 'hero' ? '1.8' : '2.5'}
          strokeDasharray="20 9 5 9"
          className={
            active
              ? 'origin-center animate-[spin_3.6s_linear_infinite] motion-reduce:animate-none'
              : 'origin-center animate-[spin_24s_linear_infinite] motion-reduce:animate-none'
          }
          opacity={active ? 0.95 : 0.72}
        />

        <polygon
          points="50,12 83,31 83,69 50,88 17,69 17,31"
          fill="none"
          stroke="url(#nexus-ring-grad)"
          strokeWidth={size === 'hero' ? '1.6' : '2.2'}
          opacity="0.82"
        />

        <path
          d="M50 18 L50 82 M22 34 L78 66 M78 34 L22 66"
          stroke="#2DD4BF"
          strokeWidth={size === 'hero' ? '1.5' : '2'}
          strokeLinecap="round"
          opacity="0.6"
        />

        <polygon
          points="50,31 69,50 50,69 31,50"
          fill="rgba(20, 184, 166, 0.16)"
          stroke="#5EEAD4"
          strokeWidth={size === 'hero' ? '1.8' : '2.3'}
        />

        <circle
          cx="50"
          cy="50"
          r={active ? 15 : 11}
          fill="url(#nexus-core-glow)"
          className="transition-all duration-300"
        />
        <circle cx="50" cy="50" r="4.5" fill="#F8FAFC" />

        <g
          className={
            active
              ? 'origin-center animate-[spin_2.1s_linear_infinite] motion-reduce:animate-none'
              : 'origin-center animate-[spin_9s_linear_infinite] motion-reduce:animate-none'
          }
        >
          <circle cx="50" cy="6" r={size === 'hero' ? 3.2 : 4} fill="#38BDF8" />
        </g>
      </svg>
    </div>
  );
};

// 6-stage cinematic NEXUS symbol formation sequence:
// 1. Light particles gather -> 2. Symbol forms -> 3. Illuminated ring appears ->
// 4. Light travels around symbol -> 5. Gentle pulse -> 6. Wordmark fades in.
export const NexusBrandReveal: React.FC<{
  onStageComplete?: () => void;
}> = ({ onStageComplete }) => {
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stage, setStage] = useState(0);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setStage(6);
      onStageComplete?.();
      return;
    }

    const timers = [
      setTimeout(() => setStage(1), 60),
      setTimeout(() => setStage(2), 480),
      setTimeout(() => setStage(3), 880),
      setTimeout(() => setStage(4), 1180),
      setTimeout(() => setStage(5), 1420),
      setTimeout(() => {
        setStage(6);
        onStageComplete?.();
      }, 1580),
    ];
    return () => timers.forEach(clearTimeout);
  }, [onStageComplete]);

  // Stage 1: Particle convergence Canvas around the symbol core
  useEffect(() => {
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 180;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const dots = Array.from({ length: 28 }, (_, i) => {
      const angle = (i / 28) * Math.PI * 2 + (i % 3) * 0.2;
      const startRadius = 62 + (i % 4) * 10;
      const hue = i % 3 === 0 ? '94,234,212' : i % 3 === 1 ? '56,189,248' : '245,158,11';
      return { angle, startRadius, hue, r: 1.4 + (i % 3) * 0.55 };
    });

    if (reduced) {
      ctx.clearRect(0, 0, size, size);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / 950);
      const eased = 1 - Math.pow(1 - progress, 3);
      ctx.clearRect(0, 0, size, size);

      const fadeOut = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1;
      for (const d of dots) {
        const radius = d.startRadius * (1 - eased * 0.78);
        const angle = d.angle + eased * 1.1;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        ctx.fillStyle = `rgba(${d.hue}, ${(0.85 * fadeOut).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, size, size);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative w-28 h-28 flex items-center justify-center">
        {/* Multi-spectrum soft ambient aura behind symbol */}
        <div
          className={`pointer-events-none absolute -inset-4 rounded-full blur-2xl transition-all duration-1000 ${
            stage >= 3 ? 'opacity-80 scale-100' : 'opacity-0 scale-50'
          }`}
          style={{
            background:
              'radial-gradient(circle at 35% 35%, rgba(56,189,248,0.42), rgba(20,184,166,0.34) 48%, rgba(245,158,11,0.22) 78%, transparent 100%)',
          }}
          aria-hidden="true"
        />

        {/* Gathering particles Canvas */}
        <canvas
          ref={particleCanvasRef}
          className="pointer-events-none absolute inset-0 w-full h-full scale-[1.55]"
          aria-hidden="true"
        />

        {/* Stage 2-5 Geometric Symbol & Illuminated Orbital Light */}
        <div
          className={`relative z-10 transition-all duration-700 ${
            stage >= 5 ? 'animate-[nexus-breathe_4.5s_ease-in-out_infinite] motion-reduce:animate-none' : ''
          }`}
        >
          <svg viewBox="0 0 120 120" className="w-24 h-24 overflow-visible">
            <defs>
              <linearGradient id="nexus-hero-prism" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="50%" stopColor="#2DD4BF" />
                <stop offset="100%" stopColor="#F59E0B" />
              </linearGradient>
              <radialGradient id="nexus-hero-core" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
                <stop offset="45%" stopColor="#5EEAD4" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#14B8A6" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Stage 3: Illuminated Ring */}
            <circle
              cx="60"
              cy="60"
              r="51"
              fill="none"
              stroke="url(#nexus-hero-prism)"
              strokeWidth="1.75"
              className={`transition-all duration-700 ${
                stage >= 3 ? 'opacity-85 scale-100' : 'opacity-0 scale-75'
              }`}
              style={{ transformOrigin: '60px 60px' }}
            />

            {/* Stage 2: Hexagonal NEXUS Lattice draws in */}
            <polygon
              points="60,15 99,37.5 99,82.5 60,105 21,82.5 21,37.5"
              fill="rgba(13, 18, 28, 0.72)"
              stroke="url(#nexus-hero-prism)"
              strokeWidth="2.1"
              strokeDasharray="280"
              strokeDashoffset={stage >= 2 ? 0 : 280}
              className="transition-[stroke-dashoffset] duration-700 ease-out"
            />

            <path
              d="M60 22 L60 98 M27 41 L93 79 M93 41 L27 79"
              stroke="#2DD4BF"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeDasharray="160"
              strokeDashoffset={stage >= 2 ? 0 : 160}
              opacity="0.7"
              className="transition-[stroke-dashoffset] duration-700 delay-100 ease-out"
            />

            {/* Inner Diamond Prism */}
            <polygon
              points="60,38 82,60 60,82 38,60"
              fill="rgba(20, 184, 166, 0.16)"
              stroke="#5EEAD4"
              strokeWidth="2"
              className={`transition-all duration-500 ${
                stage >= 2 ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
              }`}
              style={{ transformOrigin: '60px 60px' }}
            />

            {/* Core Glow */}
            <circle
              cx="60"
              cy="60"
              r="14"
              fill="url(#nexus-hero-core)"
              className={`transition-opacity duration-500 ${
                stage >= 3 ? 'opacity-100' : 'opacity-0'
              }`}
            />
            <circle
              cx="60"
              cy="60"
              r="4.5"
              fill="#FFFFFF"
              className={`transition-opacity duration-300 ${
                stage >= 2 ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Stage 4: Light traveling continuously around the orbital path */}
            {stage >= 4 && (
              <g
                className="origin-center animate-[spin_4.2s_linear_infinite] motion-reduce:animate-none"
                style={{ transformOrigin: '60px 60px' }}
              >
                <path
                  d="M60 9 A51 51 0 0 1 94 22"
                  fill="none"
                  stroke="#E0F2FE"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <circle cx="60" cy="9" r="3.2" fill="#38BDF8" />
              </g>
            )}
          </svg>
        </div>
      </div>

      {/* Stage 6: NEXUS AI Wordmark Fades In */}
      <div
        className={`flex items-center gap-2 transition-all duration-700 ${
          stage >= 6 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
        }`}
      >
        <span className="font-display text-sm font-semibold tracking-[0.26em] text-neutral-200 uppercase">
          NEXUS AI
        </span>
      </div>
    </div>
  );
};

// Dynamic AI Processing Visualization for active generation / reasoning streams
export const NexusAiVisualizer: React.FC<{
  label?: string;
  sublabel?: string;
}> = ({ label = 'Processing request', sublabel }) => (
  <div className="flex items-center gap-3.5 px-4 py-2.5 rounded-xl border border-teal-500/30 bg-teal-500/8 dark:bg-teal-500/10">
    <NexusEmblem size="sm" active />
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-neutral-900 dark:text-neutral-100 truncate">
          {label}
        </span>
      </div>
      {sublabel && (
        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
          {sublabel}
        </div>
      )}
    </div>
    <div className="flex items-end gap-1 h-4 shrink-0" aria-hidden="true">
      <span className="w-1 rounded-full bg-teal-500 animate-[nexus-wave_1s_ease-in-out_infinite] motion-reduce:animate-none h-2" />
      <span className="w-1 rounded-full bg-sky-400 animate-[nexus-wave_1s_ease-in-out_0.2s_infinite] motion-reduce:animate-none h-4" />
      <span className="w-1 rounded-full bg-teal-400 animate-[nexus-wave_1s_ease-in-out_0.4s_infinite] motion-reduce:animate-none h-3" />
      <span className="w-1 rounded-full bg-amber-400 animate-[nexus-wave_1s_ease-in-out_0.6s_infinite] motion-reduce:animate-none h-2.5" />
    </div>
  </div>
);
