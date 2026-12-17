import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  ArchiveRestore,
  Bookmark,
  BookMarked,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Cpu,
  FileBadge,
  FileSpreadsheet,
  FolderKanban,
  Globe,
  Hammer,
  Image as ImageIcon,
  Layers,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  Trophy,
  Wand2,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthGate } from './components/AuthGate';
import { NexusEmblem } from './components/NexusEmblem';
import { ChatWorkspace } from './components/ChatWorkspace';
import { UniversalSolverView } from './components/UniversalSolverView';
import { PdfStudioView } from './components/PdfStudioView';
import { PromptStudioView } from './components/PromptStudioView';
import { ImageStudioView } from './components/ImageStudioView';
import { ResearchView } from './components/ResearchView';
import { AppBuilderView } from './components/AppBuilderView';
import { VoiceStudioView } from './components/VoiceStudioView';
import { DocsAndDataView } from './components/DocsAndDataView';
import { CodingView } from './components/CodingView';
import { ProjectsView, MemoryView } from './components/ProjectsAndMemoryView';
import { OrchestratorView } from './components/OrchestratorView';
import { ChallengeView } from './components/ChallengeView';
import { SavedItemsView } from './components/SavedItemsView';
import {
  ExploreModelsView,
  UsageAndEvalsView,
  SettingsView,
} from './components/UsageEvalSettingsView';
import { MarkdownRenderer } from './components/MarkdownRenderer';
import type { ChatSource, ConversationItem, WorkspaceView } from './types';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class WorkspaceErrorBoundary extends Component<
  { children: React.ReactNode; onReset: () => void },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected workspace rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] p-6 space-y-3">
            <h2 className="font-display text-lg font-semibold">Workspace Recovered</h2>
            <p className="text-xs text-neutral-500 leading-relaxed">{this.state.message}</p>
            <button
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                this.props.onReset();
              }}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer"
            >
              Return to Chat
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const SharedConversationView: React.FC<{ token: string }> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    title: string;
    model: string;
    createdAt: string;
    messages: Array<{
      id: number;
      role: string;
      content: string;
      model: string;
      sourcesJson?: ChatSource[];
      createdAt: string;
    }>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/shared/${encodeURIComponent(token)}`);
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Shared conversation unavailable.');
        }
        if (active) setData(json);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load shared thread.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="min-h-screen bg-[#F8F8F7] dark:bg-[#0D0E12] text-neutral-900 dark:text-neutral-100">
      <header className="border-b border-neutral-200 dark:border-neutral-800 bg-white/90 dark:bg-[#14151A]/90 backdrop-blur px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <NexusEmblem size="sm" />
          <span className="font-display font-semibold text-sm tracking-tight">NEXUS AI</span>
          <span className="text-xs text-neutral-500">Shared Snapshot</span>
        </div>
        <a
          href="/"
          className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium whitespace-nowrap"
        >
          Open NEXUS AI
        </a>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8">
        {loading && (
          <div className="text-sm text-neutral-500 py-12 text-center">Loading shared thread...</div>
        )}
        {error && (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-600 dark:text-red-400">
            {error}
          </div>
        )}
        {data && (
          <div className="space-y-6">
            <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4">
              <h1 className="font-display text-2xl font-semibold">{data.title}</h1>
              <p className="text-xs text-neutral-500 mt-1">
                Model: {data.model} · Shared {new Date(data.createdAt).toLocaleDateString()}
              </p>
            </div>
            <div className="space-y-5">
              {data.messages.map((m) => (
                <div
                  key={m.id}
                  className={
                    m.role === 'user'
                      ? 'ml-auto max-w-[85%] rounded-2xl bg-neutral-200/80 dark:bg-neutral-800 px-4 py-3 text-sm'
                      : 'rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] px-5 py-4'
                  }
                >
                  <div className="text-[11px] font-medium text-neutral-500 mb-1.5">
                    {m.role === 'user' ? 'User' : `Assistant (${m.model || data.model})`}
                  </div>
                  {m.role === 'user' ? (
                    <div className="whitespace-pre-wrap leading-relaxed">{m.content}</div>
                  ) : (
                    <MarkdownRenderer content={m.content} />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

interface NavItem {
  id: WorkspaceView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exploreFocus?: 'explore' | 'models';
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'universal', label: 'Universal Solver', icon: Orbit },
  { id: 'orchestrator', label: 'Agent Orchestrator', icon: Bot },
  { id: 'challenges', label: 'Challenge Lab', icon: Trophy },
  { id: 'explore', label: 'Explore', icon: Compass, exploreFocus: 'explore' },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
];

const WORKSPACE_NAV: NavItem[] = [
  { id: 'research', label: 'Live Search', icon: Globe },
  { id: 'images', label: 'Image Studio', icon: ImageIcon },
  { id: 'builder', label: 'App Builder', icon: Hammer },
  { id: 'voice', label: 'Voice Studio', icon: Mic },
  { id: 'docs-data', label: 'Docs & Data', icon: FileSpreadsheet },
  { id: 'pdf-studio', label: 'PDF Creator', icon: FileBadge },
  { id: 'prompt-studio', label: 'Prompt Studio', icon: Wand2 },
  { id: 'coding', label: 'Coding Lab', icon: Code2 },
];

const PERSONAL_NAV: NavItem[] = [
  { id: 'saved', label: 'Saved Items', icon: Bookmark },
  { id: 'memory', label: 'Memory', icon: Brain },
];

const PLATFORM_NAV: NavItem[] = [
  { id: 'explore', label: 'Models', icon: Cpu, exploreFocus: 'models' },
  { id: 'usage-evals', label: 'Usage & Analytics', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ALL_NAV_ITEMS = [...PRIMARY_NAV, ...WORKSPACE_NAV, ...PERSONAL_NAV, ...PLATFORM_NAV];

const WorkspaceShell: React.FC = () => {
  const {
    firebaseUser,
    profile,
    loading,
    signOut,
    apiFetch,
    refreshProfile,
    setThemeLocal,
  } = useAuth();

  const [view, setView] = useState<WorkspaceView>('chat');
  const [builderPreset, setBuilderPreset] = useState<'auto' | 'saas' | 'landing'>('auto');
  const [imageStudioTab, setImageStudioTab] = useState<'generate' | 'media-worlds'>('generate');
  const [exploreFocus, setExploreFocus] = useState<'explore' | 'models'>('explore');
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const handleNavigateFeature = useCallback(
    (
      nextView: WorkspaceView,
      subMode?: 'landing' | 'saas' | 'generate' | 'media-worlds' | 'focus-chat',
    ) => {
      if (subMode === 'landing' || subMode === 'saas') {
        setBuilderPreset(subMode);
      }
      if (subMode === 'generate' || subMode === 'media-worlds') {
        setImageStudioTab(subMode);
      }
      setView(nextView);
      setMobileDrawerOpen(false);
    },
    [],
  );

  const [workspacesOpen, setWorkspacesOpen] = useState(true);
  const [personalOpen, setPersonalOpen] = useState(true);

  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editingConvId, setEditingConvId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const loadConversations = useCallback(async () => {
    if (!firebaseUser) return;
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (showArchived) params.set('archived', 'true');
    const res = await apiFetch(`/api/conversations?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setConversations(data.conversations || []);
    }
  }, [apiFetch, firebaseUser, searchQuery, showArchived]);

  useEffect(() => {
    if (firebaseUser) {
      const timer = setTimeout(() => {
        void loadConversations();
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [firebaseUser, loadConversations]);

  const startNewChat = useCallback((projectId: number | null = null) => {
    setActiveProjectId(projectId);
    setActiveConversationId(null);
    setView('chat');
    setMobileDrawerOpen(false);
  }, []);

  const navigateTo = useCallback((item: NavItem) => {
    if (item.exploreFocus) {
      setExploreFocus(item.exploreFocus);
    }
    setView(item.id);
    setMobileDrawerOpen(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSidebarExpanded(true);
        setMobileDrawerOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 40);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        startNewChat(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startNewChat]);

  const toggleTheme = async () => {
    const next = profile?.theme === 'light' ? 'dark' : 'light';
    setThemeLocal(next);
    await apiFetch('/api/account/me', {
      method: 'PATCH',
      body: JSON.stringify({ theme: next }),
    });
  };

  const handleRenameSubmit = async (id: number) => {
    const clean = editingTitle.trim();
    setEditingConvId(null);
    if (!clean) return;
    await apiFetch(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: clean }),
    });
    await loadConversations();
  };

  const handleTogglePin = async (conv: ConversationItem) => {
    await apiFetch(`/api/conversations/${conv.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !conv.pinned }),
    });
    await loadConversations();
  };

  const handleToggleArchive = async (conv: ConversationItem) => {
    await apiFetch(`/api/conversations/${conv.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: !conv.archived }),
    });
    if (activeConversationId === conv.id && !conv.archived) {
      setActiveConversationId(null);
    }
    await loadConversations();
  };

  const handleDeleteConversation = async (id: number) => {
    await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
    if (activeConversationId === id) {
      setActiveConversationId(null);
    }
    await loadConversations();
  };

  const handleTryModel = async (modelId: string) => {
    await apiFetch('/api/account/me', {
      method: 'PATCH',
      body: JSON.stringify({ preferredModel: modelId }),
    });
    await refreshProfile();
    startNewChat(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F8F7] dark:bg-[#0D0E12] text-neutral-500 text-sm">
        Initializing NEXUS AI workspace...
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthGate />;
  }

  const activeNav =
    ALL_NAV_ITEMS.find(
      (n) => n.id === view && (n.id !== 'explore' || n.exploreFocus === exploreFocus),
    ) || ALL_NAV_ITEMS[0];

  const renderNavButton = (item: NavItem, collapsed: boolean) => {
    const Icon = item.icon;
    const isExplore = item.id === 'explore';
    const active = view === item.id && (!isExplore || item.exploreFocus === exploreFocus);
    return (
      <button
        key={`${item.id}-${item.label}`}
        type="button"
        onClick={() => navigateTo(item)}
        title={collapsed ? item.label : undefined}
        className={`w-full flex items-center ${
          collapsed ? 'justify-center px-2 py-2' : 'gap-2.5 px-2.5 py-1.5'
        } rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
          active
            ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
            : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex flex-col h-full bg-white dark:bg-[#14151A] border-r border-neutral-200 dark:border-neutral-800">
      {/* Brand + New Chat */}
      <div className="h-14 px-3 flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 shrink-0">
        <div className={`flex items-center gap-2.5 min-w-0 ${collapsed ? 'mx-auto' : ''}`}>
          <NexusEmblem size="sm" active className="shrink-0" />
          {!collapsed && (
            <span className="font-display font-bold text-sm tracking-tight truncate">
              NEXUS AI
            </span>
          )}
        </div>
        {!collapsed && (
          <button
            type="button"
            onClick={() => startNewChat(null)}
            title="New Chat (Ctrl+Shift+N)"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        )}
      </div>

      {collapsed && (
        <div className="p-2 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
          <button
            type="button"
            onClick={() => startNewChat(null)}
            title="New Chat (Ctrl+Shift+N)"
            className="w-full flex items-center justify-center py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Sections */}
      <div className="p-2 space-y-3 border-b border-neutral-200 dark:border-neutral-800 overflow-y-auto shrink-0 max-h-[58vh]">
        {/* Primary */}
        <div className="space-y-0.5">
          {PRIMARY_NAV.map((item) => renderNavButton(item, collapsed))}
        </div>

        {/* AI Workspaces Accordion */}
        <div>
          {!collapsed ? (
            <button
              type="button"
              onClick={() => setWorkspacesOpen((o) => !o)}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Layers className="w-3 h-3" />
                <span>AI Workspaces</span>
              </span>
              {workspacesOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <div className="border-t border-neutral-200 dark:border-neutral-800 my-1.5" />
          )}
          {(workspacesOpen || collapsed) && (
            <div className="mt-0.5 space-y-0.5">
              {WORKSPACE_NAV.map((item) => renderNavButton(item, collapsed))}
            </div>
          )}
        </div>

        {/* Personal Accordion */}
        <div>
          {!collapsed ? (
            <button
              type="button"
              onClick={() => setPersonalOpen((o) => !o)}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              <span>Personal</span>
              {personalOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <div className="border-t border-neutral-200 dark:border-neutral-800 my-1.5" />
          )}
          {(personalOpen || collapsed) && (
            <div className="mt-0.5 space-y-0.5">
              {PERSONAL_NAV.map((item) => renderNavButton(item, collapsed))}
            </div>
          )}
        </div>

        {/* Platform */}
        <div>
          {!collapsed ? (
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Platform
            </div>
          ) : (
            <div className="border-t border-neutral-200 dark:border-neutral-800 my-1.5" />
          )}
          <div className="mt-0.5 space-y-0.5">
            {PLATFORM_NAV.map((item) => renderNavButton(item, collapsed))}
          </div>
        </div>
      </div>

      {/* Conversation History (Expanded Sidebar Only) */}
      {!collapsed ? (
        <>
          <div className="px-3 pt-2.5 pb-1.5 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search history (Ctrl+K)"
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs outline-none focus:border-teal-500"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-neutral-500 px-0.5">
              <span className="font-medium uppercase tracking-wider">
                {showArchived ? 'Archived' : 'History'}
              </span>
              <button
                type="button"
                onClick={() => setShowArchived((s) => !s)}
                className="inline-flex items-center gap-1 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
              >
                {showArchived ? (
                  <>
                    <BookMarked className="w-3 h-3" /> Active
                  </>
                ) : (
                  <>
                    <Bookmark className="w-3 h-3" /> Archived
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
            {conversations.length === 0 ? (
              <div className="text-[11px] text-neutral-500 px-2 py-4 text-center">
                {searchQuery
                  ? 'No matching conversations.'
                  : showArchived
                    ? 'No archived conversations.'
                    : 'Start a conversation to build history.'}
              </div>
            ) : (
              conversations.map((conv) => {
                const isSelected = view === 'chat' && activeConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-900 dark:text-white'
                        : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    {editingConvId === conv.id ? (
                      <div className="flex items-center gap-1 w-full">
                        <input
                          autoFocus
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSubmit(conv.id);
                            if (e.key === 'Escape') setEditingConvId(null);
                          }}
                          className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-white dark:bg-[#0D0E12] border border-teal-500 text-xs outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameSubmit(conv.id)}
                          className="text-teal-500 p-0.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveConversationId(conv.id);
                            setActiveProjectId(conv.projectId);
                            setView('chat');
                            setMobileDrawerOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left flex items-center gap-1.5 truncate cursor-pointer"
                        >
                          {conv.pinned && <Pin className="w-3 h-3 text-teal-500 shrink-0" />}
                          <span className="truncate">{conv.title}</span>
                        </button>
                        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingConvId(conv.id);
                              setEditingTitle(conv.title);
                            }}
                            title="Rename"
                            className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(conv)}
                            title={conv.pinned ? 'Unpin' : 'Pin'}
                            className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 cursor-pointer"
                          >
                            {conv.pinned ? (
                              <PinOff className="w-3 h-3" />
                            ) : (
                              <Pin className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleArchive(conv)}
                            title={conv.archived ? 'Restore' : 'Archive'}
                            className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 cursor-pointer"
                          >
                            {conv.archived ? (
                              <ArchiveRestore className="w-3 h-3" />
                            ) : (
                              <Archive className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteConversation(conv.id)}
                            title="Delete"
                            className="p-1 rounded hover:bg-red-500/15 text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="flex-1" />
      )}

      {/* User Footer */}
      <div
        className={`p-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center ${
          collapsed ? 'justify-center' : 'justify-between gap-2'
        } shrink-0`}
      >
        {!collapsed && (
          <div className="flex items-center gap-2.5 min-w-0">
            {profile?.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName || 'User'}
                className="w-7 h-7 rounded-full object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-teal-600/20 text-teal-600 dark:text-teal-300 flex items-center justify-center text-xs font-semibold shrink-0">
                {(profile?.displayName || firebaseUser.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium truncate">
                {profile?.displayName || firebaseUser.displayName || 'Workspace User'}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">{profile?.email}</div>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => void signOut()}
          title="Sign out"
          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#F8F8F7] dark:bg-[#0D0E12] text-neutral-900 dark:text-neutral-100">
      {/* Desktop Collapsible Sidebar (Expanded w-[268px] / Icon Rail w-16) */}
      <aside
        className={`hidden md:block shrink-0 h-full transition-[width] duration-200 ${
          sidebarExpanded ? 'w-[268px]' : 'w-16'
        }`}
      >
        {renderSidebarContent(!sidebarExpanded)}
      </aside>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-[276px] h-full shadow-2xl">{renderSidebarContent(false)}</div>
          <div
            className="flex-1 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        <header className="h-14 px-4 border-b border-neutral-200 dark:border-neutral-800 bg-white/85 dark:bg-[#14151A]/85 backdrop-blur flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 768) {
                  setMobileDrawerOpen((o) => !o);
                } else {
                  setSidebarExpanded((o) => !o);
                }
              }}
              aria-label="Toggle navigation sidebar"
              className="p-2 rounded-lg text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
            >
              <span className="md:hidden">
                {mobileDrawerOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </span>
              <span className="hidden md:inline">
                {sidebarExpanded ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <activeNav.icon className="w-4 h-4 text-teal-500 shrink-0" />
              <span className="font-display font-semibold text-sm truncate whitespace-nowrap">
                {activeNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void toggleTheme()}
              title="Toggle Dark / Light Theme"
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
            >
              {profile?.theme === 'light' ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => startNewChat(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          </div>
        </header>

        {gmpQuotaExceeded && (
          <div className="sticky top-0 z-50 px-4 py-2.5 bg-amber-500/15 border-b border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-3">
            <span>
              Google Maps Platform demo key quota has been reached. To continue using full interactive maps and Places search, switch to your own Google Cloud API key.
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline hover:opacity-80 whitespace-nowrap"
              >
                Quota Upgrade Guide
              </a>
              <button
                type="button"
                onClick={() => setGmpQuotaExceeded(false)}
                className="px-2 py-0.5 rounded border border-amber-500/40 hover:bg-amber-500/20 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 min-h-0 overflow-hidden">
          <WorkspaceErrorBoundary onReset={() => setView('chat')}>
            {view === 'chat' && (
              <ChatWorkspace
                conversationId={activeConversationId}
                projectId={activeProjectId}
                onSelectConversation={(id) => setActiveConversationId(id)}
                onConversationsChanged={() => void loadConversations()}
                onNavigateFeature={handleNavigateFeature}
              />
            )}
            {view === 'universal' && <UniversalSolverView />}
            {view === 'orchestrator' && <OrchestratorView />}
            {view === 'challenges' && <ChallengeView />}
            {view === 'research' && <ResearchView />}
            {view === 'images' && <ImageStudioView initialTab={imageStudioTab} />}
            {view === 'builder' && <AppBuilderView initialPreset={builderPreset} />}
            {view === 'voice' && <VoiceStudioView />}
            {view === 'docs-data' && <DocsAndDataView />}
            {view === 'pdf-studio' && <PdfStudioView />}
            {view === 'prompt-studio' && <PromptStudioView />}
            {view === 'coding' && <CodingView />}
            {view === 'projects' && (
              <ProjectsView
                onStartProjectChat={(projectId) => startNewChat(projectId)}
                onOpenConversation={(convId) => {
                  setActiveConversationId(convId);
                  setView('chat');
                }}
              />
            )}
            {view === 'memory' && <MemoryView />}
            {view === 'saved' && (
              <SavedItemsView
                onOpenConversation={(convId) => {
                  setActiveConversationId(convId);
                  setView('chat');
                }}
                onNavigate={(nextView) => setView(nextView)}
              />
            )}
            {view === 'explore' && (
              <ExploreModelsView
                focusSection={exploreFocus}
                onTryModel={(modelId) => void handleTryModel(modelId)}
                onNavigate={(nextView) => setView(nextView)}
              />
            )}
            {view === 'usage-evals' && <UsageAndEvalsView />}
            {view === 'settings' && <SettingsView />}
          </WorkspaceErrorBoundary>
        </main>
      </div>
    </div>
  );
};

export default function App() {
  const shareToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('share')
      : null;

  if (shareToken) {
    return <SharedConversationView token={shareToken} />;
  }

  return (
    <AuthProvider>
      <WorkspaceShell />
    </AuthProvider>
  );
}
