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
      title: 'Multi-Model Reasoning',
      desc: 'Stream across Gemini 4, OpenAI, Anthropic, xAI, and local Ollama models with branching history.',
    },
    {
      icon: Globe,
      title: 'Live Search & Deep Research',
      desc: 'Multi-step web retrieval with domain reliability tiers, page inspection, and clickable citations.',
    },
    {
      icon: ImageIcon,
      title: 'Image Studio & Visual Q&A',
      desc: 'Text-to-image, reference editing, aspect presets, prompt enhancement, and visual inspection.',
    },
    {
      icon: Code2,
      title: 'Autonomous App Builder',
      desc: 'Generate runnable React + TypeScript workspaces with isolated bundling, checkpoints, and ZIP export.',
    },
    {
      icon: FileSearch,
      title: 'Document & Data Intelligence',
      desc: 'Extract PDF, DOCX, XLSX, CSV, PPTX, and code; profile datasets and chart trends safely.',
    },
    {
      icon: Mic,
      title: 'Live Voice & Transcription',
      desc: 'Real-time duplex WebSocket audio sessions separated cleanly from batch transcription and TTS.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8F8F7] dark:bg-[#0D0E12] text-[#14151A] dark:text-[#F2F2F0] flex flex-col justify-between px-6 py-10">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          NEXUS AI
        </span>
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

      <main className="max-w-5xl w-full mx-auto my-12">
        <div className="max-w-2xl">
          <p className="text-xs font-medium tracking-wide text-neutral-500 dark:text-neutral-400 mb-3">
            Independent Multi-Model AI Workspace
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.12] text-balance">
            Reason, research, design, and build software in one unified environment.
          </h1>
          <p className="mt-4 text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-xl">
            NEXUS AI brings together streaming multi-provider chat, autonomous tool calling, grounded web research, studio image generation, document analysis, live voice, and an isolated application builder backed by PostgreSQL persistence.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={signInWithGoogle}
              disabled={signingIn}
              className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
              className={gsiReady ? 'inline-flex items-center' : 'hidden'}
              aria-label="Google Identity Sign-In"
            />
            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800/70 text-xs font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap shrink-0"
              title="If an embedded browser frame blocks sign-in popups, open NEXUS AI in a standalone tab"
            >
              <ExternalLink className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Open in new tab</span>
            </a>
          </div>

          <div className="mt-3 inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Encrypted BYOK key vault · Per-user isolated workspace</span>
          </div>

          {authError && (
            <div className="mt-4 p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-700 dark:text-red-300 space-y-2.5">
              <p>{authError}</p>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-medium text-teal-700 dark:text-teal-300 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open app in a new tab</span>
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="mt-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#14151A]"
              >
                <Icon className="w-5 h-5 text-teal-600 dark:text-teal-400 mb-3" />
                <h2 className="font-display text-sm font-semibold">{item.title}</h2>
                <p className="mt-1.5 text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-xs text-neutral-500 dark:text-neutral-500 flex items-center justify-between border-t border-neutral-200 dark:border-neutral-800/80 pt-5">
        <span>NEXUS AI Platform</span>
        <span>PostgreSQL + Multi-Provider Architecture</span>
      </footer>
    </div>
  );
};
