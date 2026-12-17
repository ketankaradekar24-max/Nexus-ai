import React, { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { ShowcaseMediaItem } from '../data/mediaShowcase';

// Coordinates simultaneous active <video> playback across the viewport
// so mobile and desktop devices stay smooth and memory-light.
const activePlaybackIds = new Set<string>();
const subscribers = new Set<() => void>();

function getConcurrencyLimit(): number {
  if (typeof window === 'undefined') return 4;
  return window.innerWidth < 768 ? 2 : window.innerWidth < 1024 ? 3 : 4;
}

function claimPlaybackSlot(id: string): boolean {
  if (activePlaybackIds.has(id)) return true;
  if (activePlaybackIds.size >= getConcurrencyLimit()) {
    return false;
  }
  activePlaybackIds.add(id);
  return true;
}

function releasePlaybackSlot(id: string): void {
  if (activePlaybackIds.delete(id)) {
    subscribers.forEach((cb) => cb());
  }
}

function prioritizePlaybackSlot(id: string): void {
  if (activePlaybackIds.has(id)) return;
  const limit = getConcurrencyLimit();
  while (activePlaybackIds.size >= limit) {
    const oldest = activePlaybackIds.values().next().value;
    if (!oldest) break;
    activePlaybackIds.delete(oldest);
  }
  activePlaybackIds.add(id);
  subscribers.forEach((cb) => cb());
}

function shouldUseLowResVideo(): { skipVideo: boolean; lowRes: boolean } {
  if (typeof window === 'undefined') return { skipVideo: false, lowRes: false };
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return { skipVideo: true, lowRes: true };
  }
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const conn = nav.connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
    return { skipVideo: true, lowRes: true };
  }
  const lowRes = window.innerWidth < 768 || conn?.effectiveType === '3g';
  return { skipVideo: false, lowRes };
}

interface SmartVideoCardProps {
  item: ShowcaseMediaItem;
  instanceId: string;
  forceShowPosterOnly?: boolean;
  priority?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export const SmartVideoCard: React.FC<SmartVideoCardProps> = ({
  item,
  instanceId,
  forceShowPosterOnly = false,
  priority = false,
  className = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [tabVisible, setTabVisible] = useState(
    typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true,
  );
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [slotEpoch, setSlotEpoch] = useState(0);
  const [netPolicy, setNetPolicy] = useState(shouldUseLowResVideo);

  useEffect(() => {
    const onResize = () => setNetPolicy(shouldUseLowResVideo());
    const onVis = () => setTabVisible(document.visibilityState !== 'hidden');
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    const cb = () => setSlotEpoch((n) => n + 1);
    subscribers.add(cb);
    return () => {
      subscribers.delete(cb);
      releasePlaybackSlot(instanceId);
    };
  }, [instanceId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setInView(Boolean(entry?.isIntersecting));
      },
      { rootMargin: '80px', threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canStream = !forceShowPosterOnly && !netPolicy.skipVideo && (inView || hovered);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!canStream || !tabVisible) {
      video.pause();
      releasePlaybackSlot(instanceId);
      return;
    }

    const granted = hovered || priority
      ? (prioritizePlaybackSlot(instanceId), true)
      : claimPlaybackSlot(instanceId);

    if (!granted) {
      video.pause();
      return;
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setAutoplayBlocked(true);
      });
    }
  }, [canStream, tabVisible, hovered, priority, instanceId, slotEpoch]);

  const videoSrc = netPolicy.lowRes ? item.lowResVideoUrl : item.videoUrl;

  const handleManualPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    prioritizePlaybackSlot(instanceId);
    video
      .play()
      .then(() => setAutoplayBlocked(false))
      .catch(() => {});
  };

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative overflow-hidden bg-[#0E1117] select-none ${className}`}
    >
      {/* Always-available crisp poster frame */}
      <img
        src={item.posterUrl}
        alt={item.title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover transition-transform duration-700"
      />

      {/* Lazy-mounted looping MP4 stream */}
      {canStream && (
        <video
          ref={videoRef}
          src={videoSrc}
          poster={item.posterUrl}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          onCanPlay={() => setVideoReady(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle contrast vignette for foreground labels */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent"
        aria-hidden="true"
      />

      {autoplayBlocked && (
        <button
          type="button"
          onClick={handleManualPlay}
          aria-label={`Play preview: ${item.title}`}
          className="absolute top-2.5 right-2.5 z-20 p-1.5 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/20 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
        </button>
      )}

      {children}
    </div>
  );
};
