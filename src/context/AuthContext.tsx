import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithCredential,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { CapabilityItem, ModelSpec, UserProfile } from '../types';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  models: ModelSpec[];
  capabilities: CapabilityItem[];
  loading: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleIdToken: (idToken: string) => Promise<void>;
  signOut: () => Promise<void>;
  getFreshToken: () => Promise<string | null>;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  refreshProfile: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshCapabilities: () => Promise<void>;
  setThemeLocal: (theme: 'dark' | 'light') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [models, setModels] = useState<ModelSpec[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);

  const getFreshToken = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return null;
    const token = await user.getIdToken();
    tokenRef.current = token;
    return token;
  }, []);

  const apiFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const token = (await getFreshToken()) || tokenRef.current;
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...init, headers });
    },
    [getFreshToken],
  );

  const applyThemeDom = useCallback((theme: 'dark' | 'light') => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const res = await apiFetch('/api/account/me');
    if (res.ok) {
      const data = await res.json();
      setProfile(data.user);
      if (data.user?.theme === 'light' || data.user?.theme === 'dark') {
        applyThemeDom(data.user.theme);
      }
    }
  }, [apiFetch, applyThemeDom]);

  const refreshModels = useCallback(async () => {
    const res = await apiFetch('/api/models');
    if (res.ok) {
      const data = await res.json();
      setModels(data.models || []);
    }
  }, [apiFetch]);

  const refreshCapabilities = useCallback(async () => {
    const res = await apiFetch('/api/capabilities');
    if (res.ok) {
      const data = await res.json();
      setCapabilities(data.capabilities || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        tokenRef.current = null;
        setProfile(null);
        setModels([]);
        setCapabilities([]);
        setLoading(false);
        return;
      }
      try {
        const token = await user.getIdToken();
        tokenRef.current = token;
        await Promise.all([refreshProfile(), refreshModels(), refreshCapabilities()]);
        setAuthError(null);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to initialize session.');
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, [refreshCapabilities, refreshModels, refreshProfile]);

  const signInWithGoogle = useCallback(async () => {
    if (signingIn) return;
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError(
          'Google sign-in popup was closed before completing login. Please try again and complete sign-in in the popup, or open this app in a new browser tab if popups are restricted.',
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError(
          'Your browser blocked the Google sign-in popup. Allow popups for this site or open the app in a new tab and try again.',
        );
      } else if (code === 'auth/cancelled-popup-request') {
        setAuthError('Previous sign-in popup was superseded. Please click Sign in once and wait for the popup.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `Domain "${window.location.hostname}" is not authorized for Firebase sign-in. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains.`,
        );
      } else if (code === 'auth/network-request-failed') {
        setAuthError(
          'Network request to Firebase Authentication failed. Check your connection, disable any ad-blocker/tracking shield blocking googleapis.com or firebaseapp.com, or open the app in a new tab and try again.',
        );
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
      }
    } finally {
      setSigningIn(false);
    }
  }, [signingIn]);

  const signInWithGoogleIdToken = useCallback(async (idToken: string) => {
    setAuthError(null);
    setSigningIn(true);
    try {
      const credential = GoogleAuthProvider.credential(idToken);
      await signInWithCredential(auth, credential);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google credential sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
    tokenRef.current = null;
    setProfile(null);
  }, []);

  const setThemeLocal = useCallback(
    (theme: 'dark' | 'light') => {
      applyThemeDom(theme);
      setProfile((prev) => (prev ? { ...prev, theme } : prev));
    },
    [applyThemeDom],
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        models,
        capabilities,
        loading,
        signingIn,
        authError,
        signInWithGoogle,
        signInWithGoogleIdToken,
        signOut,
        getFreshToken,
        apiFetch,
        refreshProfile,
        refreshModels,
        refreshCapabilities,
        setThemeLocal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
