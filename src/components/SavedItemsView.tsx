import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  ExternalLink,
  Globe,
  Hammer,
  Image as ImageIcon,
  MessageSquare,
  Pin,
  Share2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ConversationItem, WorkspaceView } from '../types';

interface SavedPayload {
  pinnedConversations: ConversationItem[];
  sharedConversations: ConversationItem[];
  researchReports: Array<{
    id: number;
    query: string;
    durationMs: number;
    createdAt: string;
  }>;
  savedApps: Array<{
    id: number;
    name: string;
    description: string;
    lastBuildStatus: string;
    updatedAt: string;
  }>;
  savedImages: Array<{
    id: number;
    prompt: string;
    model: string;
    aspectRatio: string;
    createdAt: string;
  }>;
  memories: Array<{
    id: number;
    category: string;
    content: string;
    updatedAt: string;
  }>;
}

export const SavedItemsView: React.FC<{
  onOpenConversation: (id: number) => void;
  onNavigate: (view: WorkspaceView) => void;
}> = ({ onOpenConversation, onNavigate }) => {
  const { apiFetch } = useAuth();
  const [data, setData] = useState<SavedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSaved = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/saved');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load saved items.');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load saved items.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-neutral-500">
        Loading saved items...
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Saved Items</h1>
            <p className="text-xs text-neutral-500 mt-1">
              Quick access to pinned chats, shared snapshots, research reports, built apps, studio images, and memories.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSaved()}
            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            Refresh
          </button>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {error}
          </div>
        )}

        {data && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Pinned Conversations */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Pin className="w-4 h-4 text-teal-500" />
                  Pinned Conversations ({data.pinnedConversations.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('chat')}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Open Chat
                </button>
              </div>
              {data.pinnedConversations.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  Pin conversations from the sidebar to keep important threads here.
                </p>
              ) : (
                <div className="space-y-2">
                  {data.pinnedConversations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onOpenConversation(c.id)}
                      className="w-full text-left p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          <span className="truncate">{c.title}</span>
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">{c.model}</div>
                      </div>
                      <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                        {new Date(c.updatedAt).toLocaleDateString()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Shared Conversations */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-teal-500" />
                  Shared Snapshots ({data.sharedConversations.length})
                </h2>
              </div>
              {data.sharedConversations.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  No publicly shared conversation links active.
                </p>
              ) : (
                <div className="space-y-2">
                  {data.sharedConversations.map((c) => (
                    <div
                      key={c.id}
                      className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenConversation(c.id)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-xs font-medium truncate hover:text-teal-500">
                          {c.title}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">{c.model}</div>
                      </button>
                      {c.shareToken && (
                        <a
                          href={`/?share=${c.shareToken}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-teal-600 dark:text-teal-400 hover:underline shrink-0"
                        >
                          <span>Snapshot</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Saved Research Reports */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Globe className="w-4 h-4 text-teal-500" />
                  Research Reports ({data.researchReports.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('research')}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Open Live Search
                </button>
              </div>
              {data.researchReports.length === 0 ? (
                <p className="text-xs text-neutral-500">No deep research reports saved yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.researchReports.slice(0, 6).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onNavigate('research')}
                      className="w-full text-left p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span className="text-xs font-medium truncate">{r.query}</span>
                      <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                        {(r.durationMs / 1000).toFixed(1)}s
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Saved App Builder Projects */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Hammer className="w-4 h-4 text-teal-500" />
                  Built Applications ({data.savedApps.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('builder')}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Open App Builder
                </button>
              </div>
              {data.savedApps.length === 0 ? (
                <p className="text-xs text-neutral-500">No App Builder projects created yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.savedApps.slice(0, 6).map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => onNavigate('builder')}
                      className="w-full text-left p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{app.name}</div>
                        <div className="text-[11px] text-neutral-500 truncate">
                          {app.description || 'React + TypeScript workspace'}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          app.lastBuildStatus === 'passed' ? 'text-emerald-500' : 'text-amber-500'
                        }`}
                      >
                        {app.lastBuildStatus}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Saved Studio Images */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-teal-500" />
                  Image Studio History ({data.savedImages.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('images')}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Open Image Studio
                </button>
              </div>
              {data.savedImages.length === 0 ? (
                <p className="text-xs text-neutral-500">No generated images saved yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.savedImages.slice(0, 5).map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => onNavigate('images')}
                      className="w-full text-left p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span className="text-xs truncate">{img.prompt}</span>
                      <span className="text-[11px] text-neutral-500 shrink-0">
                        {img.aspectRatio}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Saved Memories */}
            <section className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Brain className="w-4 h-4 text-teal-500" />
                  Active Memories ({data.memories.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('memory')}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Manage Memory
                </button>
              </div>
              {data.memories.length === 0 ? (
                <p className="text-xs text-neutral-500">No saved memories yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.memories.slice(0, 6).map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                    >
                      <span className="font-medium text-teal-600 dark:text-teal-400 mr-2">
                        [{m.category}]
                      </span>
                      <span>{m.content}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
