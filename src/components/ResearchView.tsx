import React, { useCallback, useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ResearchRunItem, ResearchSource } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

interface PlaceSearchPin {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  rating?: number;
  googleMapsUri?: string;
}

interface GroundedMapsPlace {
  title: string;
  uri: string;
  placeId: string;
}

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

const MapsPlacesInner: React.FC<{
  query: string;
  searchTrigger: number;
  onPlacesLoaded: (places: PlaceSearchPin[]) => void;
  onError: (msg: string | null) => void;
}> = ({ query, searchTrigger, onPlacesLoaded, onError }) => {
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  const [places, setPlaces] = useState<PlaceSearchPin[]>([]);
  const [selectedPin, setSelectedPin] = useState<PlaceSearchPin | null>(null);

  useEffect(() => {
    if (!searchTrigger || !query.trim() || !placesLib) return;
    let cancelled = false;

    (async () => {
      try {
        onError(null);
        const { places: found } = await placesLib.Place.searchByText({
          textQuery: query.trim(),
          fields: ['id', 'displayName', 'formattedAddress', 'location', 'rating', 'googleMapsURI'],
          maxResultCount: 10,
        });
        if (cancelled) return;

        const mapped: PlaceSearchPin[] = [];
        for (const p of found || []) {
          const loc = p.location;
          if (!loc) continue;
          const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
          const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          mapped.push({
            id: p.id || `${lat},${lng}`,
            name: p.displayName || 'Place',
            address: p.formattedAddress || '',
            lat,
            lng,
            rating: p.rating ?? undefined,
            googleMapsUri: p.googleMapsURI ?? undefined,
          });
        }
        setPlaces(mapped);
        onPlacesLoaded(mapped);
        if (mapped[0]) {
          setSelectedPin(mapped[0]);
          map?.panTo({ lat: mapped[0].lat, lng: mapped[0].lng });
          map?.setZoom(13);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err || '');
        if (/quota|429|RESOURCE_EXHAUSTED|REQUEST_DENIED/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onError(msg || 'Google Places search could not complete.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchTrigger, query, placesLib, map, onError, onPlacesLoaded]);

  return (
    <>
      {places.map((p) => (
        <AdvancedMarker
          key={p.id}
          position={{ lat: p.lat, lng: p.lng }}
          title={p.name}
          onClick={() => setSelectedPin(p)}
        >
          <Pin background="#0d9488" borderColor="#ffffff" glyphColor="#ffffff" />
        </AdvancedMarker>
      ))}
      {selectedPin && (
        <InfoWindow
          position={{ lat: selectedPin.lat, lng: selectedPin.lng }}
          onCloseClick={() => setSelectedPin(null)}
        >
          <div className="p-1 text-neutral-900 max-w-[240px] space-y-1">
            <div className="font-semibold text-xs">{selectedPin.name}</div>
            {selectedPin.address && (
              <div className="text-[11px] text-neutral-600">{selectedPin.address}</div>
            )}
            {typeof selectedPin.rating === 'number' && (
              <div className="text-[11px] text-amber-600 font-medium">
                Rating: {selectedPin.rating.toFixed(1)} / 5
              </div>
            )}
            {selectedPin.googleMapsUri && (
              <a
                href={selectedPin.googleMapsUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline pt-0.5"
              >
                <span>View on Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const ResearchView: React.FC = () => {
  const { apiFetch } = useAuth();
  const [mode, setMode] = useState<'deep' | 'quick' | 'maps'>('deep');
  const [deepEngine, setDeepEngine] = useState<'standard' | 'deep_agent'>('standard');
  const [query, setQuery] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [steps, setSteps] = useState<Array<{ step: string; detail: string }>>([]);
  const [liveSources, setLiveSources] = useState<ResearchSource[]>([]);
  const [quickSummary, setQuickSummary] = useState('');

  // Maps & Grounding State
  const [mapsSearchTrigger, setMapsSearchTrigger] = useState(0);
  const [mapsPlacesPins, setMapsPlacesPins] = useState<PlaceSearchPin[]>([]);
  const [mapsGroundedSummary, setMapsGroundedSummary] = useState('');
  const [mapsGroundedLinks, setMapsGroundedLinks] = useState<GroundedMapsPlace[]>([]);
  const [mapsCenter, setMapsCenter] = useState<{ lat: number; lng: number }>({
    lat: 37.7749,
    lng: -122.4194,
  });

  const [history, setHistory] = useState<ResearchRunItem[]>([]);
  const [activeRun, setActiveRun] = useState<ResearchRunItem | null>(null);

  const loadHistory = useCallback(async () => {
    const res = await apiFetch('/api/research/runs');
    if (res.ok) {
      const data = await res.json();
      setHistory(data.runs || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handlePlacesLoaded = useCallback((pins: PlaceSearchPin[]) => {
    setMapsPlacesPins(pins);
    if (pins[0]) {
      setMapsCenter({ lat: pins[0].lat, lng: pins[0].lng });
    }
  }, []);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    setSteps([]);
    setLiveSources([]);
    setQuickSummary('');
    setActiveRun(null);

    try {
      if (mode === 'maps') {
        setMapsSearchTrigger((t) => t + 1);
        const res = await apiFetch('/api/research/maps', {
          method: 'POST',
          body: JSON.stringify({
            query: query.trim(),
            lat: mapsCenter.lat,
            lng: mapsCenter.lng,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Maps grounding failed.');
        setMapsGroundedSummary(data.summary || '');
        setMapsGroundedLinks(data.places || []);
        return;
      }

      if (mode === 'quick') {
        const res = await apiFetch(`/api/research/search?q=${encodeURIComponent(query.trim())}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed.');
        setQuickSummary(data.summary || '');
        setLiveSources(data.sources || []);
        return;
      }

      const res = await apiFetch('/api/research/deep', {
        method: 'POST',
        body: JSON.stringify({ query: query.trim(), engine: deepEngine }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Deep research failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let evt = 'message';
          let dataStr = '';
          for (const l of lines) {
            if (l.startsWith('event:')) evt = l.slice(6).trim();
            if (l.startsWith('data:')) dataStr += l.slice(5).trim();
          }
          if (!dataStr) continue;
          const parsed = JSON.parse(dataStr);
          if (evt === 'step') {
            setSteps((prev) => [...prev, { step: parsed.step, detail: parsed.detail }]);
          } else if (evt === 'sources') {
            setLiveSources(parsed.sources || []);
          } else if (evt === 'done') {
            setActiveRun(parsed.run);
            await loadHistory();
          } else if (evt === 'error') {
            setErrorMsg(parsed.message || 'Research error');
          }
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Research request failed.');
    } finally {
      setRunning(false);
    }
  };

  const downloadReport = (run: ResearchRunItem) => {
    const md = `# Deep Research: ${run.query}\n\n${run.reportMarkdown}\n\n## Sources\n${(run.sourcesJson || [])
      .map((s, i) => `${i + 1}. [${s.title}](${s.url}) (${s.reliabilityTier})`)
      .join('\n')}`;
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-ai-research-${run.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const displayedSources = activeRun ? activeRun.sourcesJson : liveSources;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">
              Live Search, Deep Research &amp; Google Maps
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Grounded web research with verified citations, plus interactive Google Maps Places discovery and geospatial grounding.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-[#181A20]">
            <button
              type="button"
              onClick={() => setMode('deep')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'deep'
                  ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Deep Research
            </button>
            <button
              type="button"
              onClick={() => setMode('quick')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'quick'
                  ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Quick Web Search
            </button>
            <button
              type="button"
              onClick={() => setMode('maps')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'maps'
                  ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <MapPin className="w-3.5 h-3.5 text-teal-500" />
              <span>Maps &amp; Places</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === 'maps'
                  ? 'Search places, neighborhoods, or ask local questions (e.g. "Specialty coffee roasters in San Francisco")...'
                  : mode === 'deep'
                    ? 'Enter a complex research topic for multi-query investigation...'
                    : 'Search current events, documentation, or live facts...'
              }
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] text-sm focus:outline-none focus:ring-1 focus:ring-teal-500"
            />
          </div>
          {mode === 'deep' && (
            <select
              value={deepEngine}
              onChange={(e) => setDeepEngine(e.target.value as 'standard' | 'deep_agent')}
              className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
            >
              <option value="standard">Standard Pipeline (Hydrogen)</option>
              <option value="deep_agent">Deep Research Agent (Billing)</option>
            </select>
          )}
          <button
            type="submit"
            disabled={running || !query.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : mode === 'maps' ? (
              <MapPin className="w-4 h-4" />
            ) : (
              <Globe className="w-4 h-4" />
            )}
            <span>
              {running
                ? 'Searching...'
                : mode === 'maps'
                  ? 'Explore Maps'
                  : mode === 'deep'
                    ? 'Run Deep Research'
                    : 'Search Web'}
            </span>
          </button>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {mode === 'maps' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              {MAPS_API_KEY ? (
                <div className="h-[460px] rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-[#14151A]">
                  <APIProvider apiKey={MAPS_API_KEY}>
                    <GoogleMap
                      defaultCenter={mapsCenter}
                      defaultZoom={12}
                      mapId="DEMO_MAP_ID"
                      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                      gestureHandling="greedy"
                      style={{ width: '100%', height: '100%' }}
                    >
                      <MapsPlacesInner
                        query={query}
                        searchTrigger={mapsSearchTrigger}
                        onPlacesLoaded={handlePlacesLoaded}
                        onError={setErrorMsg}
                      />
                    </GoogleMap>
                  </APIProvider>
                </div>
              ) : (
                <div className="p-8 rounded-2xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-600 dark:text-amber-300">
                  Google Maps API key (`VITE_GOOGLE_MAPS_API_KEY`) is not configured in this environment.
                </div>
              )}

              {mapsPlacesPins.length > 0 && (
                <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-2">
                  <h3 className="font-display text-sm font-semibold">
                    Places Results ({mapsPlacesPins.length})
                  </h3>
                  <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {mapsPlacesPins.map((p) => (
                      <div key={p.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{p.name}</div>
                          <div className="text-[11px] text-neutral-500 truncate">{p.address}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {typeof p.rating === 'number' && (
                            <span className="inline-flex items-center gap-1 text-amber-500 font-medium">
                              <Star className="w-3 h-3" />
                              {p.rating.toFixed(1)}
                            </span>
                          )}
                          {p.googleMapsUri && (
                            <a
                              href={p.googleMapsUri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                            >
                              <span>Maps</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                <h2 className="font-display text-sm font-semibold">
                  Gemini Maps Grounding Insights
                </h2>
                {mapsGroundedSummary ? (
                  <MarkdownRenderer content={mapsGroundedSummary} />
                ) : (
                  <p className="text-xs text-neutral-500">
                    Search any place, neighborhood, or itinerary query to view interactive Google Maps pins alongside Gemini Maps Grounding insights and verified place links.
                  </p>
                )}

                {mapsGroundedLinks.length > 0 && (
                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                    <div className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">
                      Google Maps Grounding Links
                    </div>
                    {mapsGroundedLinks.map((pl, idx) => (
                      <a
                        key={idx}
                        href={pl.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs text-teal-600 dark:text-teal-400"
                      >
                        <span className="truncate">{pl.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            {steps.length > 0 && (
              <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-2">
                <div className="text-xs font-semibold">Research Pipeline Progress</div>
                {steps.map((s, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    <div>
                      <span className="font-medium text-neutral-900 dark:text-neutral-200">{s.step}: </span>
                      <span>{s.detail}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-5">
                {activeRun ? (
                  <div className="p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]">
                    <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-neutral-200 dark:border-neutral-800">
                      <div>
                        <h2 className="font-display text-lg font-semibold">{activeRun.query}</h2>
                        <div className="text-xs text-neutral-500 mt-1 tabular-nums">
                          {(activeRun.sourcesJson || []).length} sources · {(activeRun.durationMs / 1000).toFixed(1)}s
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadReport(activeRun)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export MD</span>
                      </button>
                    </div>
                    <MarkdownRenderer content={activeRun.reportMarkdown} />
                  </div>
                ) : quickSummary ? (
                  <div className="p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]">
                    <h2 className="font-display text-base font-semibold mb-3">Grounded Search Summary</h2>
                    <MarkdownRenderer content={quickSummary} />
                  </div>
                ) : (
                  <div className="p-10 text-center rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-xs text-neutral-500">
                    Run a Deep Research query or select a previous report from the right panel.
                  </div>
                )}

                {displayedSources.length > 0 && (
                  <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]">
                    <h3 className="font-display text-sm font-semibold mb-3">
                      Verified Retrieved Sources ({displayedSources.length})
                    </h3>
                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      {displayedSources.map((s, idx) => (
                        <div key={idx} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                          <div className="min-w-0">
                            <a
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1 truncate max-w-full"
                            >
                              <span>[{idx + 1}] {s.title}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                            <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                              {s.domain} · {s.provider} · {new Date(s.retrievedAt).toLocaleTimeString()}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-medium shrink-0 ${
                              s.reliabilityTier === 'high'
                                ? 'text-emerald-500'
                                : s.reliabilityTier === 'unverified'
                                  ? 'text-amber-500'
                                  : 'text-neutral-500'
                            }`}
                          >
                            {s.reliabilityTier}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Saved Reports History */}
              <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] h-fit">
                <h3 className="font-display text-sm font-semibold mb-3">Saved Reports</h3>
                {history.length === 0 ? (
                  <p className="text-xs text-neutral-500">No saved research reports yet.</p>
                ) : (
                  <div className="space-y-2">
                    {history.map((r) => (
                      <div
                        key={r.id}
                        className={`p-3 rounded-xl border transition-colors flex items-start justify-between gap-2 ${
                          activeRun?.id === r.id
                            ? 'border-teal-500 bg-teal-500/10'
                            : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveRun(r)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="text-xs font-medium truncate">{r.query}</div>
                          <div className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                            {(r.sourcesJson || []).length} sources · {new Date(r.createdAt).toLocaleDateString()}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/research/runs/${r.id}`, { method: 'DELETE' });
                            setHistory((p) => p.filter((x) => x.id !== r.id));
                            if (activeRun?.id === r.id) setActiveRun(null);
                          }}
                          className="text-neutral-400 hover:text-red-500 p-1 cursor-pointer"
                          title="Delete report"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
