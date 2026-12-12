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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { googleOAuthClientId } from '../lib/firebase';
import { NexusEmblem, NexusLoginHero } from './NexusEmblem';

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

export const AuthGate: React.FC = () => {
  const { signInWithGoogle, signInWithGoogleIdToken, signingIn, authError } = useAuth();
  const gsiBtnRef = useRef<HTMLDivElement | null>(null);
  const [gsiReady, setGsiReady] = useState(false);

  useEffect(() => {
    if (!googleOAuthClientId || typeof window === 'undefined') return;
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
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
        });
        setGsiReady(true);
      } catch {
        // Fallback to standard signInWithPopup button
      }
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existingScript) {
      existingScript.addEventListener('load', initGsi);
      return () => {
        cancelled = true;
        existingScript.removeEventListener('load', initGsi);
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
  }, [signInWithGoogleIdToken]);

  const pillars = [
    {
      icon: Layers,
      title: 'Universal & Multi-Model Reasoning',
      desc: 'Route across 24 domains & 11 specialist engines with Gemini 4, OpenAI, Anthropic, xAI, and Ollama.',
    },
    {
      icon: Globe,
      title: 'Live Search & Deep Research',
      desc: 'Multi-step web retrieval with domain reliability tiers, page inspection, and clickable citations.',
    },
    {
      icon: ImageIcon,
      title: 'Image Studio & Real PDF Export',
      desc: 'Studio image/video generation plus validated binary .pdf report, table, and invoice creation.',
    },
    {
      icon: Code2,
      title: 'Extreme Coding & App Builder',
      desc: '10-step algorithmic solver with differential brute-force fuzzing plus isolated React workspace builder.',
    },
    {
      icon: FileSearch,
      title: 'Document, Data & Prompt Studio',
      desc: 'Extract PDF/DOCX/XLSX/CSV, run statistical checks, and engineer 8-field verified prompts.',
    },
    {
      icon: Mic,
      title: 'Live Voice & Transcription',
      desc: 'Real-time duplex WebSocket audio sessions separated cleanly from batch transcription and TTS.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#0D0E12] text-[#F2F2F0] flex flex-col justify-between px-6 py-8">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <NexusEmblem size="sm" />
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            NEXUS AI
          </span>
        </div>
        <button
          type="button"
          onClick={signInWithGoogle}
          disabled={signingIn}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
        </button>
      </header>

      <main className="max-w-6xl w-full mx-auto my-8 space-y-8">
        <NexusLoginHero>
          <div className="flex flex-col gap-3 min-w-[240px]">
            <button
              type="button"
              onClick={signInWithGoogle}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {signingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
              <span>{signingIn ? 'Opening Google Sign-In...' : 'Continue with Google'}</span>
            </button>
            <div
              ref={gsiBtnRef}
              className={gsiReady ? 'inline-flex items-center justify-center' : 'hidden'}
              aria-label="Google Identity Sign-In"
            />
            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-700 hover:bg-neutral-800/70 text-xs font-medium text-neutral-200 whitespace-nowrap"
              title="If an embedded browser frame blocks sign-in popups, open NEXUS AI in a standalone tab"
            >
              <ExternalLink className="w-3.5 h-3.5 text-teal-400" />
              <span>Open in new tab</span>
            </a>
            <div className="inline-flex items-center justify-center gap-1.5 text-[11px] text-neutral-400">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
              <span>Encrypted BYOK · Isolated Workspace</span>
            </div>
          </div>
        </NexusLoginHero>

        {authError && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-300 space-y-2.5">
            <p>{authError}</p>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-teal-300 hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open app in a new tab</span>
              </a>
            </div>
          </div>
        )}

        <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="p-5 rounded-xl border border-neutral-800/90 bg-[#14151A] hover:border-neutral-700 transition-colors"
              >
                <Icon className="w-5 h-5 text-teal-400 mb-3" />
                <h2 className="font-display text-sm font-semibold text-neutral-100">{item.title}</h2>
                <p className="mt-1.5 text-xs text-neutral-400 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-xs text-neutral-500 flex items-center justify-between border-t border-neutral-800/80 pt-5">
        <span>NEXUS AI Platform</span>
        <span>PostgreSQL + Multi-Provider Architecture</span>
      </footer>
    </div>
  );
};
