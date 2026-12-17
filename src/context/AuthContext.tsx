import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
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
  clearAuthError: () => void;
  signInWithGoogle: (forceSelectAccount?: boolean) => Promise<void>;
  signInWithGoogleIdToken: (idToken: string) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  createAccountWithEmail: (name: string, email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  getFreshToken: () => Promise<string | null>;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  refreshProfile: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshCapabilities: () => Promise<void>;
  setThemeLocal: (theme: 'dark' | 'light') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before completing login. Please try again or open the app in a new tab.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the sign-in popup. Allow popups or open the app in a new tab and try again.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Previous sign-in popup was superseded. Click once and wait for the popup.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain "${window.location.hostname}" is not authorized for Firebase sign-in.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/password sign-in is not enabled on this Firebase project yet. Use Continue with Google below.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Switch to Login instead.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network request to Firebase Authentication failed. Check your connection or open in a new tab.';
  }
  return err instanceof Error ? err.message : 'Authentication failed.';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [models, setModels] = useState<ModelSpec[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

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

  const signInWithGoogle = useCallback(
    async (forceSelectAccount = false) => {
      if (signingIn) return;
      setAuthError(null);
      setSigningIn(true);
      try {
        const provider = forceSelectAccount ? new GoogleAuthProvider() : googleAuthProvider;
        if (forceSelectAccount) {
          provider.setCustomParameters({ prompt: 'select_account' });
        }
        await signInWithPopup(auth, provider);
      } catch (err) {
        setAuthError(mapFirebaseAuthError(err));
      } finally {
        setSigningIn(false);
      }
    },
    [signingIn],
  );

  const signInWithGoogleIdToken = useCallback(async (idToken: string) => {
    setAuthError(null);
    setSigningIn(true);
    try {
      const credential = GoogleAuthProvider.credential(idToken);
      await signInWithCredential(auth, credential);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      if (signingIn) return false;
      setAuthError(null);
      setSigningIn(true);
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        return true;
      } catch (err) {
        setAuthError(mapFirebaseAuthError(err));
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [signingIn],
  );

  const createAccountWithEmail = useCallback(
    async (name: string, email: string, password: string): Promise<boolean> => {
      if (signingIn) return false;
      setAuthError(null);
      setSigningIn(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        return true;
      } catch (err) {
        setAuthError(mapFirebaseAuthError(err));
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [signingIn],
  );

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
        clearAuthError,
        signInWithGoogle,
        signInWithGoogleIdToken,
        signInWithEmail,
        createAccountWithEmail,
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
