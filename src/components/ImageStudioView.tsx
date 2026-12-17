import React, { useCallback, useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { GoogleGenAI } from '@google/genai';
import {
  ArrowDown,
  ArrowUp,
  Compass,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderPlus,
  Gamepad2,
  ImagePlus,
  Layers,
  Music,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { GeneratedImageItem, ProjectItem } from '../types';

interface SvgLayerItem {
  index: number;
  id: string;
  label: string;
  visible: boolean;
  fill: string;
  textContent: string | null;
}

type GenieKeyInput =
  | 'key_w'
  | 'key_a'
  | 'key_s'
  | 'key_d'
  | 'arrow_up'
  | 'arrow_down'
  | 'arrow_left'
  | 'arrow_right';

interface ActiveGenieSession {
  sendKey: (action: 'key_down' | 'key_up', input: GenieKeyInput) => Promise<void>;
  steerWorld: (text: string) => Promise<void>;
  stop: () => Promise<void>;
}

const AuthImage: React.FC<{ imageId: number; alt: string; className?: string }> = ({
  imageId,
  alt,
  className,
}) => {
  const { apiFetch } = useAuth();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    apiFetch(`/api/images/${imageId}/file`)
      .then(async (r) => {
        if (!r.ok) return null;
        return r.blob();
      })
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiFetch, imageId]);

  if (!src) {
    return (
      <div
        className={`flex items-center justify-center bg-neutral-200 dark:bg-neutral-900 text-xs text-neutral-500 ${className || ''}`}
      >
        Loading image...
      </div>
    );
  }
  return <img src={src} alt={alt} referrerPolicy="no-referrer" className={className} />;
};

function sanitizeSvgMarkup(rawSvg: string): string {
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true },
  });
}

function inspectSvgLayers(svgMarkup: string): SvgLayerItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const root = doc.querySelector('svg');
  if (!root) return [];

  const groups = Array.from(root.children).filter(
    (el) => el.tagName.toLowerCase() === 'g',
  );

  return groups.map((g, index) => {
    const id = g.getAttribute('id') || `layer-${index + 1}`;
    const label = g.getAttribute('data-layer-name') || id;
    const style = g.getAttribute('style') || '';
    const displayAttr = g.getAttribute('display');
    const visible = displayAttr !== 'none' && !style.includes('display: none');

    const fillHost =
      (g.getAttribute('fill') && g.getAttribute('fill') !== 'none' ? g : null) ||
      Array.from(g.querySelectorAll('[fill]')).find((n) => {
        const f = n.getAttribute('fill') || '';
        return f.startsWith('#');
      });
    const rawFill = fillHost?.getAttribute('fill') || '#14b8a6';
    const fill = /^#[0-9a-fA-F]{6}$/.test(rawFill) ? rawFill : '#14b8a6';

    const textEl = g.querySelector('text');
    const textContent = textEl ? textEl.textContent ?? '' : null;

    return { index, id, label, visible, fill, textContent };
  });
}

function mutateSvgDocument(
  svgMarkup: string,
  mutator: (root: SVGSVGElement, groups: Element[]) => void,
): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const root = doc.querySelector('svg');
  if (!root) return svgMarkup;
  const groups = Array.from(root.children).filter(
    (el) => el.tagName.toLowerCase() === 'g',
  );
  mutator(root, groups);
  const serialized = new XMLSerializer().serializeToString(root);
  return sanitizeSvgMarkup(serialized);
}

export const ImageStudioView: React.FC<{
  initialTab?: 'generate' | 'svg-layers' | 'media-worlds' | 'vision';
}> = ({ initialTab }) => {
  const { apiFetch } = useAuth();
  const [tab, setTab] = useState<'generate' | 'svg-layers' | 'media-worlds' | 'vision'>(
    initialTab || 'generate',
  );

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Raster Generate & Edit state
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [model, setModel] = useState<'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-3'>(
    'gemini-3.1-flash-lite-image',
  );
  const [aspectRatio, setAspectRatio] = useState('1:1');
  const [resolution, setResolution] = useState<'1K' | '2K' | '4K'>('1K');
  const [stylePreset, setStylePreset] = useState('none');
  const [variations, setVariations] = useState(1);
  const [refImage, setRefImage] = useState<{ mimeType: string; base64Data: string; name: string } | null>(
    null,
  );

  const [generating, setGenerating] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [lightboxImg, setLightboxImg] = useState<GeneratedImageItem | null>(null);

  // Editable SVG Layers state
  const [svgPrompt, setSvgPrompt] = useState(
    'Isometric SaaS telemetry diagram with layered cloud nodes, data pipelines, glowing connectors, and crisp labels',
  );
  const [svgEngine, setSvgEngine] = useState<'vector_composer' | 'nano_banana_svg'>('vector_composer');
  const [svgAspectRatio, setSvgAspectRatio] = useState<'16:9' | '1:1' | '4:3' | '3:4'>('16:9');
  const [svgRefImage, setSvgRefImage] = useState<{ mimeType: string; base64Data: string; name: string } | null>(
    null,
  );
  const [svgGenerating, setSvgGenerating] = useState(false);
  const [svgMarkup, setSvgMarkup] = useState('');
  const [svgLayers, setSvgLayers] = useState<SvgLayerItem[]>([]);
  const [svgMeta, setSvgMeta] = useState<{ model: string; engine: string; latencyMs: number } | null>(null);

  // Music Studio (Lyria 3) state
  const [musicPrompt, setMusicPrompt] = useState(
    'Upbeat futuristic synthwave instrumental with punchy analog bass, shimmering arpeggios, 118 BPM',
  );
  const [musicModel, setMusicModel] = useState<'lyria-3-clip-preview' | 'lyria-3-pro-preview'>(
    'lyria-3-clip-preview',
  );
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicResult, setMusicResult] = useState<{
    audioDataUrl: string;
    lyrics: string;
    model: string;
    latencyMs: number;
  } | null>(null);

  // Video Studio (Omni 1.2 Flash) state
  const [videoPrompt, setVideoPrompt] = useState(
    'Smooth cinematic drone flythrough above a sunlit glass research campus surrounded by pine trees, crisp morning light',
  );
  const [videoAspect, setVideoAspect] = useState<'16:9' | '9:16'>('16:9');
  const [videoRefImage, setVideoRefImage] = useState<{ mimeType: string; base64Data: string; name: string } | null>(
    null,
  );
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoResult, setVideoResult] = useState<{
    videoDataUrl: string;
    model: string;
    latencyMs: number;
  } | null>(null);

  // Genie 4 Interactive World state
  const [worldPrompt, setWorldPrompt] = useState(
    'Continuous first-person POV walking along a mist-covered basalt canyon walkway beside cascading waterfalls, realistic footstep audio, morning sunlight',
  );
  const [worldSteerText, setWorldSteerText] = useState('');
  const [worldStatus, setWorldStatus] = useState<'idle' | 'connecting' | 'live' | 'ended'>('idle');
  const [worldError, setWorldError] = useState<string | null>(null);
  const genieVideoRef = useRef<HTMLVideoElement | null>(null);
  const genieSessionRef = useRef<ActiveGenieSession | null>(null);

  // Vision Q&A state
  const [visionImage, setVisionImage] = useState<{
    mimeType: string;
    base64Data: string;
    previewUrl: string;
  } | null>(null);
  const [visionQuestion, setVisionQuestion] = useState('');
  const [visionAnswer, setVisionAnswer] = useState('');
  const [analyzing, setAnalyzing] = useState(false);

  const loadGallery = useCallback(async () => {
    const [imgRes, projRes] = await Promise.all([apiFetch('/api/images'), apiFetch('/api/projects')]);
    if (imgRes.ok) {
      const data = await imgRes.json();
      setGallery(data.images || []);
    }
    if (projRes.ok) {
      const pData = await projRes.json();
      setProjects(pData.projects || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  // Ensure Genie 4 WebRTC session stops cleanly on component unmount
  useEffect(() => {
    return () => {
      if (genieSessionRef.current) {
        const s = genieSessionRef.current;
        genieSessionRef.current = null;
        void s.stop();
      }
    };
  }, []);

  // Keyboard navigation while Genie 4 world is live
  useEffect(() => {
    if (worldStatus !== 'live') return;
    const keyMap: Record<string, GenieKeyInput> = {
      w: 'key_w',
      a: 'key_a',
      s: 'key_s',
      d: 'key_d',
      arrowup: 'arrow_up',
      arrowdown: 'arrow_down',
      arrowleft: 'arrow_left',
      arrowright: 'arrow_right',
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      const mapped = keyMap[e.key.toLowerCase()];
      if (mapped && genieSessionRef.current) {
        e.preventDefault();
        void genieSessionRef.current.sendKey('key_down', mapped);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = keyMap[e.key.toLowerCase()];
      if (mapped && genieSessionRef.current) {
        void genieSessionRef.current.sendKey('key_up', mapped);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [worldStatus]);

  const handleEnhancePrompt = async () => {
    if (!prompt.trim() || enhancing) return;
    setEnhancing(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/images/enhance-prompt', {
        method: 'POST',
        body: JSON.stringify({ prompt, stylePreset }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Prompt enhancement failed.');
      setPrompt(data.enhancedPrompt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Enhancement failed.');
    } finally {
      setEnhancing(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/images/generate', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          negativePrompt,
          model,
          aspectRatio,
          resolution,
          stylePreset,
          variations,
          referenceImage: refImage
            ? { mimeType: refImage.mimeType, base64Data: refImage.base64Data }
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image generation failed.');
      await loadGallery();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Image generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (img: GeneratedImageItem) => {
    const res = await apiFetch(`/api/images/${img.id}/file`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-ai-image-${img.id}.png`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/images/${id}`, { method: 'DELETE' });
    setGallery((p) => p.filter((x) => x.id !== id));
    if (lightboxImg?.id === id) setLightboxImg(null);
  };

  const handleSaveToProject = async (imageId: number, projectId: number | null) => {
    await apiFetch(`/api/images/${imageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ projectId }),
    });
    await loadGallery();
  };

  const handlePickBase64 = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: React.Dispatch<
      React.SetStateAction<{ mimeType: string; base64Data: string; name: string } | null>
    >,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      setter({
        name: file.name,
        mimeType: file.type || 'image/png',
        base64Data: res.split(',')[1] || '',
      });
    };
    reader.readAsDataURL(file);
  };

  const handleVisionUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      setVisionImage({
        mimeType: file.type || 'image/png',
        base64Data: res.split(',')[1] || '',
        previewUrl: res,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visionImage || !visionQuestion.trim()) return;
    setAnalyzing(true);
    setVisionAnswer('');
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/images/analyze', {
        method: 'POST',
        body: JSON.stringify({
          mimeType: visionImage.mimeType,
          base64Data: visionImage.base64Data,
          question: visionQuestion,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Visual Q&A failed.');
      setVisionAnswer(data.answer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  // SVG Layers handlers
  const handleGenerateSvg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!svgPrompt.trim() || svgGenerating) return;
    setSvgGenerating(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/images/svg-layers', {
        method: 'POST',
        body: JSON.stringify({
          prompt: svgPrompt,
          engine: svgEngine,
          aspectRatio: svgAspectRatio,
          referenceImage: svgRefImage
            ? { mimeType: svgRefImage.mimeType, base64Data: svgRefImage.base64Data }
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'SVG generation failed.');
      const cleanSvg = sanitizeSvgMarkup(data.svg || '');
      setSvgMarkup(cleanSvg);
      setSvgLayers(inspectSvgLayers(cleanSvg));
      setSvgMeta({ model: data.model, engine: data.engine, latencyMs: data.latencyMs });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'SVG layer generation failed.');
    } finally {
      setSvgGenerating(false);
    }
  };

  const applySvgChange = (mutator: (root: SVGSVGElement, groups: Element[]) => void) => {
    if (!svgMarkup) return;
    const nextSvg = mutateSvgDocument(svgMarkup, mutator);
    setSvgMarkup(nextSvg);
    setSvgLayers(inspectSvgLayers(nextSvg));
  };

  const handleToggleSvgLayer = (index: number) => {
    applySvgChange((_root, groups) => {
      const g = groups[index];
      if (!g) return;
      const hidden = g.getAttribute('display') === 'none';
      if (hidden) g.removeAttribute('display');
      else g.setAttribute('display', 'none');
    });
  };

  const handleMoveSvgLayer = (index: number, delta: -1 | 1) => {
    applySvgChange((root, groups) => {
      const targetIdx = index + delta;
      if (targetIdx < 0 || targetIdx >= groups.length) return;
      const current = groups[index];
      const sibling = groups[targetIdx];
      if (delta === -1) {
        root.insertBefore(current, sibling);
      } else {
        root.insertBefore(sibling, current);
      }
    });
  };

  const handleChangeLayerFill = (index: number, color: string) => {
    applySvgChange((_root, groups) => {
      const g = groups[index];
      if (!g) return;
      const shapes = Array.from(g.querySelectorAll('path, rect, circle, polygon, ellipse'));
      if (shapes.length > 0) {
        shapes.forEach((s) => {
          const cur = s.getAttribute('fill');
          if (cur !== 'none') s.setAttribute('fill', color);
        });
      } else {
        g.setAttribute('fill', color);
      }
    });
  };

  const handleChangeLayerText = (index: number, value: string) => {
    applySvgChange((_root, groups) => {
      const g = groups[index];
      if (!g) return;
      const textEl = g.querySelector('text');
      if (textEl) textEl.textContent = value;
    });
  };

  const handleDownloadSvg = () => {
    if (!svgMarkup) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-vector-${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Music Studio handler
  const handleGenerateMusic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!musicPrompt.trim() || musicLoading) return;
    setMusicLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/media/music', {
        method: 'POST',
        body: JSON.stringify({ prompt: musicPrompt, model: musicModel }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Music generation failed.');
      setMusicResult({
        audioDataUrl: data.audioDataUrl,
        lyrics: data.lyrics || '',
        model: data.model,
        latencyMs: data.latencyMs || 0,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Music generation failed.');
    } finally {
      setMusicLoading(false);
    }
  };

  // Video Studio handler
  const handleGenerateVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoPrompt.trim() || videoLoading) return;
    setVideoLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/media/video', {
        method: 'POST',
        body: JSON.stringify({
          prompt: videoPrompt,
          aspectRatio: videoAspect,
          referenceImage: videoRefImage
            ? { mimeType: videoRefImage.mimeType, base64Data: videoRefImage.base64Data }
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Video generation failed.');
      setVideoResult({
        videoDataUrl: data.videoDataUrl,
        model: data.model,
        latencyMs: data.latencyMs || 0,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video generation failed.');
    } finally {
      setVideoLoading(false);
    }
  };

  // Genie 4 Playable Worlds handlers
  const handleLaunchWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!worldPrompt.trim() || worldStatus === 'connecting' || worldStatus === 'live') return;
    setWorldError(null);
    setWorldStatus('connecting');

    try {
      const res = await apiFetch('/api/worlds/session', {
        method: 'POST',
        body: JSON.stringify({ prompt: worldPrompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to launch Genie 4 world session.');

      const videoEl = genieVideoRef.current;
      if (!videoEl) throw new Error('World video canvas is not ready.');

      const clientAi = new GoogleGenAI({
        apiKey: data.authToken,
        apiVersion: 'v1beta',
      });

      const session = await clientAi.interactions.connect(data.interactionId, {
        transport: 'webrtc',
      });
      session.transport.setVideoElement(videoEl);

      const endedPromise = (async () => {
        try {
          for await (const event of session.receive()) {
            const ev = event as { event_type?: string; error?: { message?: string } };
            if (ev.event_type === 'error') {
              setWorldError(ev.error?.message || 'Genie 4 runtime error.');
            } else if (ev.event_type === 'interaction.completed') {
              setWorldStatus('ended');
            }
          }
        } catch (err) {
          setWorldError(err instanceof Error ? err.message : 'World connection interrupted.');
        }
      })();

      await session.send({
        event_type: 'world_setup',
        world_prompt: { text: data.worldPrompt || worldPrompt.trim() },
      });

      let cooldownUntil = 0;
      genieSessionRef.current = {
        sendKey: async (action, input) => {
          await session.send({ event_type: 'user_action', action, input });
        },
        steerWorld: async (text) => {
          if (Date.now() < cooldownUntil) return;
          cooldownUntil = Date.now() + 2000;
          for (let i = 0; i < 10; i++) {
            await session.send(text);
            await new Promise((r) => setTimeout(r, 150));
          }
        },
        stop: async () => {
          try {
            await session.complete();
            await endedPromise;
          } catch {
            session.detach();
          }
        },
      };

      setWorldStatus('live');
    } catch (err) {
      setWorldError(err instanceof Error ? err.message : 'Failed to start Genie 4 world.');
      setWorldStatus('idle');
    }
  };

  const handleStopWorld = async () => {
    const active = genieSessionRef.current;
    genieSessionRef.current = null;
    if (active) {
      await active.stop();
    }
    setWorldStatus('ended');
  };

  const handleSteerWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!worldSteerText.trim() || !genieSessionRef.current) return;
    const text = worldSteerText.trim();
    setWorldSteerText('');
    await genieSessionRef.current.steerWorld(text);
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Creative &amp; Visual Studio</h1>
            <p className="text-xs text-neutral-500 mt-1">
              Raster generation (Nano Banana 3), editable multi-layer SVG composer, Vision Q&amp;A, Lyria music, Omni video, and Genie 4 live worlds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-[#181A20]">
            {[
              { id: 'generate', label: 'Images' },
              { id: 'svg-layers', label: 'SVG Layers' },
              { id: 'media-worlds', label: 'Video, Music & Worlds' },
              { id: 'vision', label: 'Visual Q&A' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  tab === item.id
                    ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {tab === 'generate' && (
          <>
            <form
              onSubmit={handleGenerate}
              className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Image Prompt {refImage ? '(Editing / Image-to-Image mode active)' : ''}
                  </label>
                  <button
                    type="button"
                    onClick={handleEnhancePrompt}
                    disabled={enhancing || !prompt.trim()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-600 dark:text-teal-400 hover:opacity-80 disabled:opacity-40 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{enhancing ? 'Enhancing...' : 'Enhance Prompt'}</span>
                  </button>
                </div>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  placeholder="Describe the scene, lighting, subject, lens, or edit instructions..."
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-sm focus:outline-none focus:ring-1 focus:ring-teal-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs text-neutral-500 mb-1">Model</label>
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value as typeof model)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="gemini-3.1-flash-lite-image">Nano Banana Lite</option>
                    <option value="gemini-nano-banana-3">Nano Banana 3 (1K–4K)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-neutral-500 mb-1">Aspect Ratio</label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="1:1">1:1 Square</option>
                    <option value="16:9">16:9 Landscape</option>
                    <option value="9:16">9:16 Vertical</option>
                    <option value="4:3">4:3 Editorial</option>
                    <option value="3:4">3:4 Portrait</option>
                    {model === 'gemini-nano-banana-3' && (
                      <>
                        <option value="4:1">4:1 Panoramic</option>
                        <option value="1:4">1:4 Banner</option>
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-neutral-500 mb-1">Resolution</label>
                  <select
                    value={resolution}
                    disabled={model !== 'gemini-nano-banana-3'}
                    onChange={(e) => setResolution(e.target.value as typeof resolution)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] disabled:opacity-40"
                  >
                    <option value="1K">1K Standard</option>
                    <option value="2K">2K High</option>
                    <option value="4K">4K Ultra</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-neutral-500 mb-1">Style Preset</label>
                  <select
                    value={stylePreset}
                    onChange={(e) => setStylePreset(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="none">None (Prompt Driven)</option>
                    <option value="photorealistic documentary photography, natural shadows">
                      Documentary Photo
                    </option>
                    <option value="minimalist studio product photography on travertine">
                      Minimalist Studio
                    </option>
                    <option value="architectural editorial wide shot, golden hour">
                      Architectural
                    </option>
                    <option value="clean technical isometric illustration, crisp lighting">
                      Technical Isometric
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-neutral-500 mb-1">Variations</label>
                  <select
                    value={variations}
                    onChange={(e) => setVariations(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value={1}>1 Image</option>
                    <option value={2}>2 Variations</option>
                    <option value={3}>3 Variations</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{refImage ? refImage.name : 'Reference Image (Edit / Img2Img)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handlePickBase64(e, setRefImage)}
                      className="hidden"
                    />
                  </label>
                  {refImage && (
                    <button
                      type="button"
                      onClick={() => setRefImage(null)}
                      className="text-xs text-red-500 cursor-pointer"
                    >
                      Clear reference
                    </button>
                  )}
                  <input
                    type="text"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    placeholder="Optional things to avoid..."
                    className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] w-56"
                  />
                </div>

                <button
                  type="submit"
                  disabled={generating || !prompt.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>{generating ? 'Generating...' : 'Generate Image'}</span>
                </button>
              </div>
            </form>

            {/* Gallery */}
            <div>
              <h2 className="font-display text-sm font-semibold mb-3">
                Generated Gallery ({gallery.length})
              </h2>
              {gallery.length === 0 ? (
                <div className="p-10 text-center rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-xs text-neutral-500">
                  Generated images are saved securely in your private gallery. Create your first image above.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {gallery.map((img) => (
                    <div
                      key={img.id}
                      className="rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-col"
                    >
                      <div
                        onClick={() => setLightboxImg(img)}
                        className="aspect-square bg-neutral-100 dark:bg-[#0D0E12] cursor-pointer overflow-hidden"
                      >
                        <AuthImage
                          imageId={img.id}
                          alt={img.prompt}
                          className="w-full h-full object-cover hover:scale-[1.02] transition-transform"
                        />
                      </div>
                      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div>
                          <p className="text-xs line-clamp-2 leading-relaxed">{img.prompt}</p>
                          <div className="mt-1.5 text-[11px] text-neutral-500 flex items-center gap-1.5">
                            <span>{img.aspectRatio}</span>
                            <span>·</span>
                            <span>{img.resolution}</span>
                            <span>·</span>
                            <span className="truncate">{img.model}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                          <select
                            value={img.projectId ?? ''}
                            onChange={(e) =>
                              handleSaveToProject(
                                img.id,
                                e.target.value ? Number(e.target.value) : null,
                              )
                            }
                            aria-label="Assign image to project"
                            className="text-[11px] px-2 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-transparent max-w-[125px]"
                          >
                            <option value="">No project</option>
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPrompt(img.prompt)}
                              className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 cursor-pointer"
                              title="Reuse prompt"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setLightboxImg(img)}
                              className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 cursor-pointer"
                              title="Preview"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownload(img)}
                              className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 cursor-pointer"
                              title="Download"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(img.id)}
                              className="p-1.5 rounded hover:bg-red-500/10 text-neutral-500 hover:text-red-500 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'svg-layers' && (
          <div className="space-y-5">
            <form
              onSubmit={handleGenerateSvg}
              className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-teal-500" />
                  <span>Editable Multi-Layer SVG Studio</span>
                </h2>
                {svgMeta && (
                  <span className="text-[11px] font-mono text-neutral-500">
                    {svgMeta.model} · {svgMeta.latencyMs}ms
                  </span>
                )}
              </div>

              <textarea
                value={svgPrompt}
                onChange={(e) => setSvgPrompt(e.target.value)}
                rows={3}
                placeholder="Describe an architecture diagram, icon system, hero illustration, or brand graphic with distinct semantic layers..."
                className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-sm focus:outline-none focus:ring-1 focus:ring-teal-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={svgEngine}
                    onChange={(e) => setSvgEngine(e.target.value as typeof svgEngine)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="vector_composer">Vector Composer (Gemini 4 Standard Tier)</option>
                    <option value="nano_banana_svg">Nano Banana 3 SVG Layering (Billing Key)</option>
                  </select>

                  <select
                    value={svgAspectRatio}
                    onChange={(e) => setSvgAspectRatio(e.target.value as typeof svgAspectRatio)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="16:9">16:9 Wide</option>
                    <option value="1:1">1:1 Square</option>
                    <option value="4:3">4:3 Diagram</option>
                    <option value="3:4">3:4 Poster</option>
                  </select>

                  {svgEngine === 'nano_banana_svg' && (
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{svgRefImage ? svgRefImage.name : 'Optional Reference Image'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handlePickBase64(e, setSvgRefImage)}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {svgMarkup && (
                    <button
                      type="button"
                      onClick={handleDownloadSvg}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export SVG</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={svgGenerating || !svgPrompt.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Layers className="w-4 h-4" />
                    <span>{svgGenerating ? 'Composing SVG...' : 'Generate SVG Layers'}</span>
                  </button>
                </div>
              </div>
            </form>

            {svgMarkup ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-8 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex items-center justify-center min-h-[380px] overflow-hidden">
                  <div
                    className="w-full [&>svg]:w-full [&>svg]:h-auto [&>svg]:max-h-[480px]"
                    dangerouslySetInnerHTML={{ __html: svgMarkup }}
                  />
                </div>

                <div className="lg:col-span-4 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                  <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    Detected Layers ({svgLayers.length})
                  </h3>
                  {svgLayers.length === 0 ? (
                    <p className="text-xs text-neutral-500">
                      No top-level &lt;g&gt; layer groups detected in this SVG, but you can still export the vector file.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
                      {svgLayers.map((layer) => (
                        <div
                          key={`${layer.id}-${layer.index}`}
                          className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium truncate">{layer.label}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <input
                                type="color"
                                value={layer.fill}
                                onChange={(e) => handleChangeLayerFill(layer.index, e.target.value)}
                                title="Edit layer fill"
                                className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent"
                              />
                              <button
                                type="button"
                                onClick={() => handleMoveSvgLayer(layer.index, -1)}
                                disabled={layer.index === 0}
                                className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-30 cursor-pointer"
                                title="Move layer down (back)"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveSvgLayer(layer.index, 1)}
                                disabled={layer.index === svgLayers.length - 1}
                                className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-30 cursor-pointer"
                                title="Move layer up (front)"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleSvgLayer(layer.index)}
                                className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                                title={layer.visible ? 'Hide layer' : 'Show layer'}
                              >
                                {layer.visible ? (
                                  <Eye className="w-3.5 h-3.5 text-teal-500" />
                                ) : (
                                  <EyeOff className="w-3.5 h-3.5 text-neutral-400" />
                                )}
                              </button>
                            </div>
                          </div>
                          {layer.textContent !== null && (
                            <input
                              type="text"
                              value={layer.textContent}
                              onChange={(e) => handleChangeLayerText(layer.index, e.target.value)}
                              aria-label={`Edit text for ${layer.label}`}
                              className="w-full px-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-10 text-center rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-xs text-neutral-500">
                Generate an SVG composition above to toggle layers, reorder z-index, tweak fills, edit vector text labels, and export clean SVG code.
              </div>
            )}
          </div>
        )}

        {tab === 'media-worlds' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Music Generation (Lyria 3) */}
              <form
                onSubmit={handleGenerateMusic}
                className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                    <Music className="w-4 h-4 text-teal-500" />
                    <span>Music Composer (Lyria 3)</span>
                  </h2>
                  <select
                    value={musicModel}
                    onChange={(e) => setMusicModel(e.target.value as typeof musicModel)}
                    className="px-2.5 py-1 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="lyria-3-clip-preview">Lyria 3 Clip (30s)</option>
                    <option value="lyria-3-pro-preview">Lyria 3 Pro (Full Track)</option>
                  </select>
                </div>

                <textarea
                  value={musicPrompt}
                  onChange={(e) => setMusicPrompt(e.target.value)}
                  rows={3}
                  placeholder="Describe genre, instruments, BPM, mood, or vocal lyrics..."
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                />

                <button
                  type="submit"
                  disabled={musicLoading || !musicPrompt.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Music className="w-3.5 h-3.5" />
                  <span>{musicLoading ? 'Composing Audio...' : 'Generate Music'}</span>
                </button>

                {musicResult && (
                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                    <audio controls src={musicResult.audioDataUrl} className="w-full" />
                    {musicResult.lyrics && (
                      <div className="p-3 rounded-lg bg-neutral-50 dark:bg-[#0D0E12] text-xs whitespace-pre-wrap text-neutral-600 dark:text-neutral-300 max-h-36 overflow-y-auto">
                        {musicResult.lyrics}
                      </div>
                    )}
                  </div>
                )}
              </form>

              {/* Video Generation (Gemini Omni 1.2 Flash) */}
              <form
                onSubmit={handleGenerateVideo}
                className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                    <Film className="w-4 h-4 text-teal-500" />
                    <span>Video Studio (Gemini Omni 1.2 Flash)</span>
                  </h2>
                  <select
                    value={videoAspect}
                    onChange={(e) => setVideoAspect(e.target.value as typeof videoAspect)}
                    className="px-2.5 py-1 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <option value="16:9">16:9 Widescreen</option>
                    <option value="9:16">9:16 Vertical</option>
                  </select>
                </div>

                <textarea
                  value={videoPrompt}
                  onChange={(e) => setVideoPrompt(e.target.value)}
                  rows={3}
                  placeholder="Describe camera movement, subject motion, lighting, and atmosphere..."
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{videoRefImage ? videoRefImage.name : 'Optional Start Frame'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handlePickBase64(e, setVideoRefImage)}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={videoLoading || !videoPrompt.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>{videoLoading ? 'Rendering Video...' : 'Generate Video'}</span>
                  </button>
                </div>

                {videoResult && (
                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800">
                    <video
                      controls
                      src={videoResult.videoDataUrl}
                      className="w-full rounded-xl bg-black max-h-64"
                    />
                  </div>
                )}
              </form>
            </div>

            {/* Playable Interactive Worlds (Genie 4 WebRTC) */}
            <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-teal-500" />
                    <span>Playable World Simulation (Genie 4 · 720p WebRTC)</span>
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Ephemeral auth token minted server-side; steer with WASD / Arrow keys or live director prompts (120s max).
                  </p>
                </div>
                <span className="text-xs font-mono px-2.5 py-1 rounded bg-neutral-100 dark:bg-[#0D0E12] text-neutral-600 dark:text-neutral-300">
                  Status: {worldStatus.toUpperCase()}
                </span>
              </div>

              {worldError && (
                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
                  {worldError}
                </div>
              )}

              <form onSubmit={handleLaunchWorld} className="space-y-3">
                <textarea
                  value={worldPrompt}
                  onChange={(e) => setWorldPrompt(e.target.value)}
                  rows={2}
                  disabled={worldStatus === 'live' || worldStatus === 'connecting'}
                  placeholder="Describe first-person POV world physics, environment, and continuous motion..."
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={
                      !worldPrompt.trim() || worldStatus === 'connecting' || worldStatus === 'live'
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>{worldStatus === 'connecting' ? 'Connecting WebRTC...' : 'Launch World'}</span>
                  </button>
                  {worldStatus === 'live' && (
                    <button
                      type="button"
                      onClick={handleStopWorld}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop Session</span>
                    </button>
                  )}
                </div>
              </form>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-8 rounded-xl overflow-hidden bg-black aspect-video border border-neutral-800">
                  <video
                    ref={genieVideoRef}
                    autoPlay
                    playsInline
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="lg:col-span-4 space-y-3">
                  <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] space-y-2">
                    <div className="text-xs font-semibold text-neutral-500">Movement Controls (WASD / Arrows)</div>
                    <div className="grid grid-cols-3 gap-1.5 max-w-[180px] mx-auto">
                      <div />
                      <button
                        type="button"
                        disabled={worldStatus !== 'live'}
                        onMouseDown={() => void genieSessionRef.current?.sendKey('key_down', 'key_w')}
                        onMouseUp={() => void genieSessionRef.current?.sendKey('key_up', 'key_w')}
                        onMouseLeave={() => void genieSessionRef.current?.sendKey('key_up', 'key_w')}
                        className="px-2 py-2 rounded bg-white dark:bg-[#181A20] border border-neutral-300 dark:border-neutral-700 text-xs font-mono disabled:opacity-40 cursor-pointer"
                      >
                        W
                      </button>
                      <div />
                      <button
                        type="button"
                        disabled={worldStatus !== 'live'}
                        onMouseDown={() => void genieSessionRef.current?.sendKey('key_down', 'key_a')}
                        onMouseUp={() => void genieSessionRef.current?.sendKey('key_up', 'key_a')}
                        onMouseLeave={() => void genieSessionRef.current?.sendKey('key_up', 'key_a')}
                        className="px-2 py-2 rounded bg-white dark:bg-[#181A20] border border-neutral-300 dark:border-neutral-700 text-xs font-mono disabled:opacity-40 cursor-pointer"
                      >
                        A
                      </button>
                      <button
                        type="button"
                        disabled={worldStatus !== 'live'}
                        onMouseDown={() => void genieSessionRef.current?.sendKey('key_down', 'key_s')}
                        onMouseUp={() => void genieSessionRef.current?.sendKey('key_up', 'key_s')}
                        onMouseLeave={() => void genieSessionRef.current?.sendKey('key_up', 'key_s')}
                        className="px-2 py-2 rounded bg-white dark:bg-[#181A20] border border-neutral-300 dark:border-neutral-700 text-xs font-mono disabled:opacity-40 cursor-pointer"
                      >
                        S
                      </button>
                      <button
                        type="button"
                        disabled={worldStatus !== 'live'}
                        onMouseDown={() => void genieSessionRef.current?.sendKey('key_down', 'key_d')}
                        onMouseUp={() => void genieSessionRef.current?.sendKey('key_up', 'key_d')}
                        onMouseLeave={() => void genieSessionRef.current?.sendKey('key_up', 'key_d')}
                        className="px-2 py-2 rounded bg-white dark:bg-[#181A20] border border-neutral-300 dark:border-neutral-700 text-xs font-mono disabled:opacity-40 cursor-pointer"
                      >
                        D
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleSteerWorld} className="space-y-2">
                    <label className="block text-xs font-medium text-neutral-500">
                      Mid-Session Scene Steering
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={worldSteerText}
                        onChange={(e) => setWorldSteerText(e.target.value)}
                        disabled={worldStatus !== 'live'}
                        placeholder="e.g. Heavy rain starts falling"
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] disabled:opacity-40"
                      />
                      <button
                        type="submit"
                        disabled={worldStatus !== 'live' || !worldSteerText.trim()}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs disabled:opacity-40 cursor-pointer"
                        title="Steer world"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'vision' && (
          <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
            <h2 className="font-display text-base font-semibold">
              Visual Question Answering &amp; Image Understanding
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <label className="block p-6 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-center cursor-pointer hover:border-teal-500">
                  <FolderPlus className="w-6 h-6 mx-auto mb-2 text-neutral-400" />
                  <span className="text-xs text-neutral-500">
                    Click to upload an image for inspection (PNG, JPG, WebP)
                  </span>
                  <input type="file" accept="image/*" onChange={handleVisionUpload} className="hidden" />
                </label>
                {visionImage && (
                  <img
                    src={visionImage.previewUrl}
                    alt="Uploaded for visual Q&A"
                    className="w-full max-h-72 object-contain rounded-xl border border-neutral-200 dark:border-neutral-800"
                  />
                )}
              </div>
              <form onSubmit={handleAnalyzeImage} className="space-y-3">
                <textarea
                  value={visionQuestion}
                  onChange={(e) => setVisionQuestion(e.target.value)}
                  rows={4}
                  placeholder="Ask anything about this image: extract text, explain charts, inspect UI layout, identify objects..."
                  className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-sm"
                />
                <button
                  type="submit"
                  disabled={!visionImage || !visionQuestion.trim() || analyzing}
                  className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {analyzing ? 'Analyzing...' : 'Analyze Image'}
                </button>
                {visionAnswer && (
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-sm whitespace-pre-wrap leading-relaxed">
                    {visionAnswer}
                  </div>
                )}
              </form>
            </div>
          </div>
        )}
      </div>

      {lightboxImg && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
          <div className="max-w-4xl w-full rounded-2xl bg-[#14151A] border border-neutral-800 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-800">
              <span className="text-xs text-neutral-300 truncate">{lightboxImg.prompt}</span>
              <button
                type="button"
                onClick={() => setLightboxImg(null)}
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex justify-center bg-black/40">
              <AuthImage
                imageId={lightboxImg.id}
                alt={lightboxImg.prompt}
                className="max-h-[72vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
