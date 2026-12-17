import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Code2,
  ExternalLink,
  FileSearch,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SHOWCASE_MEDIA_ITEMS, type ShowcaseMediaItem } from '../data/mediaShowcase';
import { googleOAuthClientId } from '../lib/firebase';
import { NexusBrandReveal, NexusEmblem } from './NexusEmblem';
import { SmartVideoCard } from './SmartVideoCard';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: { theme?: string; size?: string; text?: string; shape?: string },
          ) => void;
        };
      };
    };
  }
}

interface FloatingCardSlot {
  mediaIndex: number;
  positionClass: string;
  sizeClass: string;
  tier: 'all' | 'tablet-up' | 'laptop-up' | 'xl-only';
  entranceDelayMs: number;
}

// Perimeter orbital positions keep the central Login + Create Account focal block unobstructed.
const FLOATING_CARD_SLOTS: FloatingCardSlot[] = [
  {
    mediaIndex: 0, // Futuristic Architecture
    positionClass: 'top-[7%] left-[3%] lg:left-[4%]',
    sizeClass: 'w-44 sm:w-52 lg:w-60 aspect-[4/3]',
    tier: 'tablet-up',
    entranceDelayMs: 180,
  },
  {
    mediaIndex: 1, // AI Digital Art
    positionClass: 'top-[36%] left-[1.5%] xl:left-[3%]',
    sizeClass: 'w-36 lg:w-44 xl:w-48 aspect-[3/4]',
    tier: 'laptop-up',
    entranceDelayMs: 300,
  },
  {
    mediaIndex: 2, // 3D Spatial Geometry
    positionClass: 'bottom-[7%] left-[4%] lg:left-[7%]',
    sizeClass: 'w-44 sm:w-48 lg:w-56 aspect-[4/3]',
    tier: 'tablet-up',
    entranceDelayMs: 420,
  },
  {
    mediaIndex: 3, // Science & Technology
    positionClass: 'top-[8%] right-[3%] lg:right-[4%]',
    sizeClass: 'w-44 sm:w-52 lg:w-60 aspect-[4/3]',
    tier: 'tablet-up',
    entranceDelayMs: 240,
  },
  {
    mediaIndex: 4, // Nature & Landscapes
    positionClass: 'top-[37%] right-[1.5%] xl:right-[3%]',
    sizeClass: 'w-36 lg:w-44 xl:w-48 aspect-[3/4]',
    tier: 'laptop-up',
    entranceDelayMs: 360,
  },
  {
    mediaIndex: 5, // Abstract Simulation
    positionClass: 'bottom-[7%] right-[4%] lg:right-[7%]',
    sizeClass: 'w-44 sm:w-48 lg:w-56 aspect-[4/3]',
    tier: 'tablet-up',
    entranceDelayMs: 480,
  },
  {
    mediaIndex: 6, // Creative Product Design
    positionClass: 'top-[4%] left-[25%]',
    sizeClass: 'w-44 aspect-[4/3]',
    tier: 'xl-only',
    entranceDelayMs: 540,
  },
  {
    mediaIndex: 7, // Space & Cosmos
    positionClass: 'bottom-[5%] right-[25%]',
    sizeClass: 'w-36 aspect-[3/4]',
    tier: 'xl-only',
    entranceDelayMs: 600,
  },
];

function getTierVisibilityClass(tier: FloatingCardSlot['tier']): string {
  if (tier === 'xl-only') return 'hidden xl:block';
  if (tier === 'laptop-up') return 'hidden lg:block';
  if (tier === 'tablet-up') return 'hidden md:block';
  return 'block';
}

export const AuthGate: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithGoogleIdToken,
    signInWithEmail,
    createAccountWithEmail,
    signingIn,
    authError,
    clearAuthError,
  } = useAuth();

  const heroStageRef = useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gsiBtnRef = useRef<HTMLDivElement | null>(null);

  const [gsiReady, setGsiReady] = useState(false);
  const [entered, setEntered] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');

  // Staggered entrance trigger
  useEffect(() => {
    const t = setTimeout(() => setEntered(true), 80);
    return () => clearTimeout(t);
  }, []);

  // Subtle GPU-only pointer parallax using CSS custom properties (no state re-renders)
  useEffect(() => {
    const stage = heroStageRef.current;
    if (!stage) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let rafId = 0;
    let targetX = 0;
    let targetY = 0;

    const commit = () => {
      rafId = 0;
      stage.style.setProperty('--nexus-px', `${targetX.toFixed(2)}px`);
      stage.style.setProperty('--nexus-py', `${targetY.toFixed(2)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const rect = stage.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
      targetX = nx * 26;
      targetY = ny * 20;
      if (!rafId) rafId = requestAnimationFrame(commit);
    };

    const onPointerLeave = () => {
      targetX = 0;
      targetY = 0;
      if (!rafId) rafId = requestAnimationFrame(commit);
    };

    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerleave', onPointerLeave, { passive: true });
    return () => {
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerleave', onPointerLeave);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // Ambient deep-field starlight particle Canvas
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let rafId = 0;

    const stars = Array.from({ length: 56 }, (_, idx) => ({
      x: (idx * 73) % 1000 / 1000,
      y: (idx * 139) % 1000 / 1000,
      r: 0.7 + (idx % 3) * 0.55,
      speed: 0.00018 + (idx % 5) * 0.00008,
      alpha: 0.16 + (idx % 4) * 0.1,
      hue: idx % 4 === 0 ? '56,189,248' : idx % 3 === 0 ? '94,234,212' : '226,232,240',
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

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        if (!reduced) {
          s.y -= s.speed;
          if (s.y < 0) s.y = 1;
        }
        ctx.fillStyle = `rgba(${s.hue}, ${s.alpha})`;
        ctx.beginPath();
        ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // Google Identity Services fallback button when modal is open
  useEffect(() => {
    if (!authModalMode || !googleOAuthClientId || typeof window === 'undefined') return;
    let cancelled = false;

    const initGsi = () => {
      if (cancelled || !window.google?.accounts?.id || !gsiBtnRef.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: googleOAuthClientId,
          callback: (resp) => {
            if (resp.credential) {
              void signInWithGoogleIdToken(resp.credential);
            }
          },
          auto_select: false,
        });
        gsiBtnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(gsiBtnRef.current, {
          theme: 'filled_black',
          size: 'large',
          text: authModalMode === 'signup' ? 'signup_with' : 'signin_with',
          shape: 'pill',
        });
        setGsiReady(true);
      } catch {
        setGsiReady(false);
      }
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return () => {
        cancelled = true;
      };
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener('load', initGsi);
      return () => {
        cancelled = true;
        existing.removeEventListener('load', initGsi);
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGsi;
    document.head.appendChild(script);
    return () => {
      cancelled = true;
    };
  }, [authModalMode, signInWithGoogleIdToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAuthModalMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim() || !passwordInput) return;
    if (authModalMode === 'signup') {
      await createAccountWithEmail(nameInput, emailInput, passwordInput);
    } else {
      await signInWithEmail(emailInput, passwordInput);
    }
  };

  const openAuthModal = (mode: 'login' | 'signup') => {
    clearAuthError();
    setAuthModalMode(mode);
  };

  const capabilityPillars = [
    {
      icon: Layers,
      title: '01. Universal Multi-Agent Engine',
      desc: 'Automatically classifies across 24 domains and dispatches to 11 specialist solvers with verified math, unit, and logic checks.',
    },
    {
      icon: Code2,
      title: '02. Extreme Coding & Sandbox Fuzzing',
      desc: 'Compiles TypeScript and Python solutions alongside brute-force reference oracles to catch edge-case counterexamples.',
    },
    {
      icon: ImageIcon,
      title: '03. Media, Video & Vector Studio',
      desc: 'Generate images, Veo video clips, Lyria soundscapes, and interactive layer-editable SVGs inside one studio.',
    },
    {
      icon: FileSearch,
      title: '04. Binary PDF & Data Intelligence',
      desc: 'Extract page-indexed PDF tables and XLSX sheets or render validated multi-page PDF reports and invoices.',
    },
    {
      icon: Globe,
      title: '05. Grounded Web & Spatial Search',
      desc: 'Retrieve live web intelligence with source reliability tiers, webpage inspection, and Google Maps place grounding.',
    },
    {
      icon: Mic,
      title: '06. Live Audio & Prompt Studio',
      desc: 'Stream low-latency duplex voice sessions and engineer structured 8-section prompts saved to PostgreSQL.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#040508] text-[#F4F5F7] flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="sticky top-0 z-40 w-full border-b border-white/10 bg-[#040508]/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a href="#top" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <NexusEmblem size="sm" active />
            <span className="font-display text-base font-bold tracking-tight text-white">
              NEXUS AI
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-300">
            <a
              href="#showcase-grid"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Media Showcase
            </a>
            <a
              href="#capabilities"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#architecture"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              disabled={signingIn}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white text-[#040508] hover:bg-neutral-200 disabled:opacity-60 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {signingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Login</span>
            </button>
          </div>
        </div>
      </header>

      {/* Immersive Hero Stage with Floating Animated Video Cards */}
      <section
        id="top"
        ref={heroStageRef}
        style={
          {
            '--nexus-px': '0px',
            '--nexus-py': '0px',
          } as React.CSSProperties
        }
        className="relative flex-1 min-h-[calc(100vh-4rem)] w-full overflow-hidden flex flex-col items-center justify-center px-4 sm:px-8 py-14"
      >
        {/* Ambient Starlight Particles */}
        <canvas
          ref={bgCanvasRef}
          className="pointer-events-none absolute inset-0 w-full h-full"
          aria-hidden="true"
        />

        {/* Ambient Radial Lighting */}
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[560px] rounded-full blur-[120px] opacity-40"
          style={{
            background:
              'radial-gradient(circle, rgba(20,184,166,0.38) 0%, rgba(56,189,248,0.22) 45%, rgba(245,158,11,0.12) 72%, transparent 100%)',
          }}
          aria-hidden="true"
        />

        {/* Desktop & Tablet Perimeter Floating Video Cards */}
        <div className="pointer-events-none absolute inset-0 max-w-[1600px] mx-auto">
          {FLOATING_CARD_SLOTS.map((slot) => {
            const media: ShowcaseMediaItem = SHOWCASE_MEDIA_ITEMS[slot.mediaIndex];
            const tierVis = getTierVisibilityClass(slot.tier);
            return (
              <div
                key={media.id}
                className={`pointer-events-auto absolute ${slot.positionClass} ${slot.sizeClass} ${tierVis}`}
                style={{
                  transform: `translate3d(calc(var(--nexus-px) * ${media.depth}), calc(var(--nexus-py) * ${media.depth}), 0)`,
                  transition: 'transform 280ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                <div
                  className={`nexus-float-card w-full h-full transition-all duration-700 ${
                    entered ? 'opacity-100 scale-100' : 'opacity-0 scale-90'
                  }`}
                  style={{
                    transitionDelay: `${slot.entranceDelayMs}ms`,
                    animation: `nexus-float-drift ${media.floatDurationSec}s ease-in-out ${media.floatDelaySec}s infinite`,
                  }}
                >
                  <div
                    className="group w-full h-full rounded-2xl border border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.75)] overflow-hidden transition-transform duration-300 ease-out hover:scale-[1.045]"
                    style={{ transform: `rotate(${media.rotateDeg}deg)` }}
                  >
                    <SmartVideoCard
                      item={media}
                      instanceId={`hero-${media.id}`}
                      className="w-full h-full"
                    >
                      <div className="relative z-10 h-full flex flex-col justify-end p-3.5">
                        <div className="text-[10px] font-medium tracking-wide text-teal-300/95">
                          {media.category}
                        </div>
                        <div className="text-xs font-semibold text-white truncate mt-0.5">
                          {media.title}
                        </div>
                      </div>
                    </SmartVideoCard>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Central Safe-Zone Hero Composition */}
        <div className="relative z-20 max-w-xl w-full mx-auto text-center flex flex-col items-center px-5 py-8 rounded-3xl bg-[#040508]/68 backdrop-blur-md border border-white/8 shadow-[0_0_90px_rgba(4,5,8,0.95)]">
          <NexusBrandReveal />

          <h1
            className="mt-5 font-display font-semibold tracking-tight text-white leading-[1.08]"
            style={{ fontSize: 'clamp(2.25rem, 4.4vw, 3.65rem)' }}
          >
            Imagine. Create. Solve. Anything.
          </h1>

          <p className="mt-4 text-sm sm:text-base text-neutral-300 leading-relaxed max-w-md">
            Autonomous multi-agent reasoning, differential code verification, generative media studios, and binary PDF intelligence in one workspace.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3.5">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-7 py-2.5 rounded-full bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-[#031210] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {signingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
              <span>Login</span>
            </button>

            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 rounded-full border border-white/20 bg-white/5 hover:bg-white/12 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4 text-teal-300" />
              <span>Create Account</span>
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-[11px] text-neutral-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
              <span>Encrypted BYOK & Isolated Sandboxes</span>
            </span>
            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-neutral-300 hover:text-white underline underline-offset-4"
            >
              <span>Open in new tab</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {authError && !authModalMode && (
            <div className="mt-4 w-full p-3 rounded-xl border border-red-500/35 bg-red-500/10 text-xs text-red-200 text-left">
              {authError}
            </div>
          )}
        </div>

        {/* Mobile Simplified Floating Strip (<= 2 concurrent adaptive streams below hero CTA) */}
        <div className="md:hidden relative z-20 mt-8 w-full max-w-md grid grid-cols-2 gap-3">
          {[SHOWCASE_MEDIA_ITEMS[0], SHOWCASE_MEDIA_ITEMS[2]].map((media) => (
            <div
              key={`mob-${media.id}`}
              className="aspect-[4/3] rounded-2xl border border-white/12 overflow-hidden shadow-xl"
            >
              <SmartVideoCard
                item={media}
                instanceId={`mob-${media.id}`}
                className="w-full h-full"
              >
                <div className="relative z-10 h-full flex flex-col justify-end p-2.5">
                  <div className="text-[10px] text-teal-300">{media.category}</div>
                  <div className="text-xs font-semibold text-white truncate">{media.title}</div>
                </div>
              </SmartVideoCard>
            </div>
          ))}
        </div>
      </section>

      {/* Media Gallery Strip */}
      <section id="showcase-grid" className="border-t border-white/10 bg-[#07090E] py-16 px-5 sm:px-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                Visual & Spatial Intelligence Showcase
              </h2>
              <p className="mt-1.5 text-sm text-neutral-400 max-w-xl">
                Real-time generative media, 3D geometry, scientific visualization, and interactive workspace studios powered inside NEXUS AI.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="px-5 py-2 rounded-full border border-white/20 hover:border-teal-400 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              Launch Workspace
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SHOWCASE_MEDIA_ITEMS.slice(0, 4).map((media) => (
              <div
                key={`gallery-${media.id}`}
                className="group aspect-[4/3] rounded-2xl border border-white/10 overflow-hidden hover:border-teal-500/60 transition-colors"
              >
                <SmartVideoCard
                  item={media}
                  instanceId={`gallery-${media.id}`}
                  className="w-full h-full"
                >
                  <div className="relative z-10 h-full flex flex-col justify-end p-4">
                    <div className="text-[11px] text-teal-300">{media.category}</div>
                    <div className="text-sm font-semibold text-white mt-0.5">{media.title}</div>
                  </div>
                </SmartVideoCard>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities Section */}
      <section id="capabilities" className="border-t border-white/10 bg-[#050609] py-16 px-5 sm:px-8">
        <div className="max-w-7xl mx-auto space-y-8">
          <div id="architecture" className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Verified Intelligence Across Every Domain
            </h2>
            <p className="mt-2 text-sm text-neutral-400 leading-relaxed">
              Every module routes to dedicated reasoning, deterministic verification sandboxes, and persistent PostgreSQL storage.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {capabilityPillars.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="p-5 rounded-2xl border border-white/10 bg-[#0B0D13] hover:border-white/20 transition-colors"
                >
                  <Icon className="w-5 h-5 text-teal-400 mb-3" />
                  <h3 className="font-display text-sm font-semibold text-white">{item.title}</h3>
                  <p className="mt-1.5 text-xs text-neutral-400 leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="border-t border-white/10 bg-[#040508] py-6 px-5 sm:px-8">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-neutral-500">
          <span>NEXUS AI Platform</span>
          <span>PostgreSQL · Isolated Worker Sandboxes · Multi-Provider Routing</span>
        </div>
      </footer>

      {/* Login / Create Account Modal */}
      {authModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setAuthModalMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0C0F16] p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <NexusEmblem size="sm" active />
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    {authModalMode === 'signup' ? 'Create your NEXUS AI account' : 'Sign in to NEXUS AI'}
                  </h2>
                  <p className="text-xs text-neutral-400 mt-0.5">
                    Access multi-agent workspaces, media studios, and saved history.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalMode(null)}
                aria-label="Close sign-in dialog"
                className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  authModalMode === 'login'
                    ? 'bg-teal-500 text-[#031210]'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  authModalMode === 'signup'
                    ? 'bg-teal-500 text-[#031210]'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Primary Google Sign-In / Sign-Up */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void signInWithGoogle(authModalMode === 'signup')}
                disabled={signingIn}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-[#050609] hover:bg-neutral-200 disabled:opacity-60 text-sm font-semibold transition-colors cursor-pointer"
              >
                {signingIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                <span>
                  {authModalMode === 'signup'
                    ? 'Sign up with Google'
                    : 'Continue with Google'}
                </span>
              </button>

              <div
                ref={gsiBtnRef}
                className={gsiReady ? 'flex justify-center pt-1' : 'hidden'}
                aria-label="Google Identity Services Sign-In"
              />
            </div>

            <div className="flex items-center gap-3 text-[11px] text-neutral-500">
              <div className="h-px flex-1 bg-white/10" />
              <span>or with email</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>

            <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3">
              {authModalMode === 'signup' && (
                <div>
                  <label className="block text-xs text-neutral-300 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Ada Lovelace"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-white/12 bg-[#06080D] text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-teal-400"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-neutral-300 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-white/12 bg-[#06080D] text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-teal-400"
                />
              </div>

              <div>
                <label className="block text-xs text-neutral-300 mb-1">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-white/12 bg-[#06080D] text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-teal-400"
                />
              </div>

              {authError && (
                <div className="p-3 rounded-xl border border-red-500/35 bg-red-500/10 text-xs text-red-200 leading-relaxed">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={signingIn}
                className="w-full min-h-[44px] py-2.5 rounded-xl border border-teal-500/50 bg-teal-500/15 hover:bg-teal-500/25 disabled:opacity-60 text-teal-200 text-sm font-semibold transition-colors cursor-pointer"
              >
                {authModalMode === 'signup' ? 'Create Account with Email' : 'Sign In with Email'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
