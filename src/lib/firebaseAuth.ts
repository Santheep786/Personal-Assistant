import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Default Google OAuth 2.0 Web Client ID provisioned for this applet
export const DEFAULT_GOOGLE_OAUTH_CLIENT_ID = String(firebaseConfig?.oAuthClientId || '').trim();

const LEGACY_BROKEN_CLIENT_ID = '268317691803-ucr4tm8s5mb6im0b4kt9mna4qd9k0i5t.apps.googleusercontent.com';
const CUSTOM_CLIENT_ID_STORAGE_KEY = 'ledger-google-oauth-client-id-v1';

export function getGoogleOAuthClientId(): string {
  try {
    const saved = localStorage.getItem(CUSTOM_CLIENT_ID_STORAGE_KEY)?.trim();
    if (saved === LEGACY_BROKEN_CLIENT_ID) {
      localStorage.removeItem(CUSTOM_CLIENT_ID_STORAGE_KEY);
    } else if (saved) {
      return saved;
    }
  } catch {
    // ignore storage access issues
  }
  return (import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || DEFAULT_GOOGLE_OAUTH_CLIENT_ID).trim();
}

export function setCustomGoogleOAuthClientId(clientId: string): string {
  const clean = clientId.trim();
  try {
    if (clean && clean !== DEFAULT_GOOGLE_OAUTH_CLIENT_ID) {
      localStorage.setItem(CUSTOM_CLIENT_ID_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(CUSTOM_CLIENT_ID_STORAGE_KEY);
    }
  } catch {
    // ignore storage access issues
  }
  gisTokenClient = null;
  gisClientIdUsed = '';
  return getGoogleOAuthClientId();
}

export const GOOGLE_OAUTH_CLIENT_ID = getGoogleOAuthClientId();

const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
] as const;

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
  error_uri?: string;
}

interface GisError {
  type?: 'popup_failed_to_open' | 'popup_closed' | 'unknown' | string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: GisError) => void;
  }) => GisTokenClient;
  revoke?: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

export interface AuthUser {
  email: string;
  displayName?: string;
}

export interface AuthSession {
  user: AuthUser;
  accessToken: string | null;
  provider?: 'gis' | 'firebase';
}

// Strict in-memory token cache — never persisted to localStorage or sessionStorage
let cachedAccessToken: string | null = null;
let cachedUserEmail: string | null = null;
let cachedGrantedScopeStr = '';
let tokenExpiresAt = 0;
let needsConsentRetry = false;
let gisTokenClient: GisTokenClient | null = null;
let gisClientIdUsed = '';
let gisScriptPromise: Promise<void> | null = null;
let isSigningInFirebase = false;

let pendingAuth: {
  resolve: (response: GisTokenResponse) => void;
  reject: (error: Error) => void;
} | null = null;

const authListeners = new Set<{
  onSignedIn: (session: AuthSession) => void;
  onSignedOut: () => void;
}>();

function hasValidFirebaseConfig(): boolean {
  return Boolean(firebaseConfig?.apiKey && firebaseConfig?.authDomain && firebaseConfig?.projectId);
}

let firebaseAuthInstance: Auth | null = null;
let firebaseAuthUnsub: (() => void) | null = null;

function getFirebaseAuthInstance(): Auth | null {
  if (!hasValidFirebaseConfig()) return null;
  if (firebaseAuthInstance) return firebaseAuthInstance;
  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    firebaseAuthInstance = getAuth(app);
    return firebaseAuthInstance;
  } catch {
    return null;
  }
}

function notifySignedIn(session: AuthSession): void {
  authListeners.forEach((listener) => {
    listener.onSignedIn(session);
  });
}

function notifySignedOut(): void {
  authListeners.forEach((listener) => {
    listener.onSignedOut();
  });
}

function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const waitForGlobal = () => {
      if (window.google?.accounts?.oauth2) {
        resolve();
        return;
      }
      if (Date.now() - start > 10000) {
        gisScriptPromise = null;
        reject(
          new Error(
            'Could not load Google Sign-In script (accounts.google.com/gsi/client). Check your internet connection or ad blocker, or use Built-in Google Sign-In.'
          )
        );
        return;
      }
      window.setTimeout(waitForGlobal, 60);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://accounts.google.com/gsi/client"]'
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        gisScriptPromise = null;
        reject(
          new Error(
            'Failed to load Google Sign-In (accounts.google.com/gsi/client). Disable script blockers or use Built-in Google Sign-In.'
          )
        );
      };
      document.head.appendChild(script);
    }

    waitForGlobal();
  });

  return gisScriptPromise;
}

export function initGoogleAuthListener(
  onSignedIn: (session: AuthSession) => void,
  onSignedOut: () => void
): () => void {
  const listener = { onSignedIn, onSignedOut };
  authListeners.add(listener);

  // Preload GIS script immediately so requestAccessToken runs synchronously inside click gestures
  void loadGoogleIdentityScript().catch(() => {});

  // Keep Firebase Auth state in sync when Built-in Workspace Auth is used
  const fbAuth = getFirebaseAuthInstance();
  if (fbAuth && !firebaseAuthUnsub) {
    firebaseAuthUnsub = onAuthStateChanged(fbAuth, (fbUser) => {
      if (!fbUser && !isSigningInFirebase && cachedAccessToken && gisClientIdUsed === 'firebase') {
        cachedAccessToken = null;
        cachedUserEmail = null;
        tokenExpiresAt = 0;
        notifySignedOut();
      }
    });
  }

  const token = getWorkspaceAccessToken();
  if (token) {
    onSignedIn({ user: { email: cachedUserEmail || '' }, accessToken: token });
  } else {
    onSignedOut();
  }

  return () => {
    authListeners.delete(listener);
  };
}

function getOrCreateTokenClient(clientId: string): GisTokenClient {
  if (gisTokenClient && gisClientIdUsed === clientId) return gisTokenClient;
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services is not ready yet. Please try again.');
  }

  gisClientIdUsed = clientId;
  gisTokenClient = oauth2.initTokenClient({
    client_id: clientId,
    scope: WORKSPACE_SCOPES.join(' '),
    include_granted_scopes: true,
    callback: (response) => {
      const active = pendingAuth;
      pendingAuth = null;
      if (!active) return;

      if (response.error) {
        const detail = response.error_description || response.error;
        if (response.error === 'access_denied') {
          needsConsentRetry = true;
          active.reject(
            new Error(
              'Google Sign-In permission was denied. Click Connect Sheets and approve access to Google Sheets & Drive.'
            )
          );
          return;
        }
        active.reject(
          new Error(
            `Google OAuth error (${detail}). Make sure ${window.location.origin} is added under Authorized JavaScript origins for Client ID ${clientId}, or use Built-in Google Sign-In.`
          )
        );
        return;
      }

      if (!response.access_token) {
        needsConsentRetry = true;
        active.reject(
          new Error(
            'Google sign-in completed, but no spreadsheet access token was returned. Please grant Sheets & Drive permissions and try again.'
          )
        );
        return;
      }

      active.resolve(response);
    },
    error_callback: (err) => {
      const active = pendingAuth;
      pendingAuth = null;
      if (!active) return;

      if (err.type === 'popup_failed_to_open') {
        active.reject(
          new Error(
            'Google sign-in popup was blocked by your browser. Allow popups for this site and try again.'
          )
        );
        return;
      }
      if (err.type === 'popup_closed') {
        active.reject(
          new Error(
            `Google sign-in popup was closed before completing login. If Google showed an origin/400 error, add ${window.location.origin} to Authorized JavaScript origins for Client ID ${clientId}, or click "Use Built-in Google Sign-In".`
          )
        );
        return;
      }
      active.reject(
        new Error(
          err.message ||
            `Google Sign-In could not complete (${err.type || 'unknown error'}). Check popups and Authorized JavaScript origins, or try Built-in Google Sign-In.`
        )
      );
    },
  });

  return gisTokenClient;
}

async function verifyGrantedSheetsScope(
  accessToken: string,
  responseScope?: string
): Promise<boolean> {
  if (responseScope && responseScope.trim()) {
    cachedGrantedScopeStr = responseScope.trim();
    return responseScope.includes('https://www.googleapis.com/auth/spreadsheets');
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      { signal: controller.signal }
    );
    if (!res.ok) return true;
    const info = (await res.json()) as { scope?: string };
    const granted = String(info.scope || '');
    if (granted) cachedGrantedScopeStr = granted;
    if (!granted) return true;
    return granted.includes('https://www.googleapis.com/auth/spreadsheets');
  } catch {
    return true;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function hasGrantedGmailScope(accessToken?: string | null): Promise<boolean> {
  const token = accessToken ?? cachedAccessToken;
  if (!token) return false;
  if (cachedGrantedScopeStr) {
    return cachedGrantedScopeStr.includes(GMAIL_READONLY_SCOPE);
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
      { signal: controller.signal }
    );
    if (!res.ok) return false;
    const info = (await res.json()) as { scope?: string };
    const granted = String(info.scope || '');
    if (granted) cachedGrantedScopeStr = granted;
    return granted.includes(GMAIL_READONLY_SCOPE);
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchGoogleUserProfile(accessToken: string): Promise<{ email: string; displayName: string }> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { email?: string; name?: string; given_name?: string };
      return {
        email: String(data.email || '').trim(),
        displayName: String(data.given_name || data.name || '').trim(),
      };
    }
  } catch {
    // fallback below
  }

  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (res.ok) {
      const data = (await res.json()) as { email?: string };
      if (data.email) return { email: String(data.email).trim(), displayName: '' };
    }
  } catch {
    // ignore
  }

  return { email: '', displayName: '' };
}

export async function signInWithFirebaseWorkspace(forceConsent = false): Promise<AuthSession> {
  const fbAuth = getFirebaseAuthInstance();
  if (!fbAuth) {
    throw new Error('Built-in Firebase Workspace Auth is not configured in this project.');
  }

  const provider = new GoogleAuthProvider();
  WORKSPACE_SCOPES.forEach((s) => provider.addScope(s));
  provider.setCustomParameters({
    prompt: forceConsent || needsConsentRetry ? 'consent' : 'select_account',
    include_granted_scopes: 'true',
  });

  isSigningInFirebase = true;
  try {
    const result = await signInWithPopup(fbAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken || '';
    if (!accessToken) {
      needsConsentRetry = true;
      throw new Error(
        'Google sign-in completed, but no Google Sheets access token was returned. Please approve Google Sheets permissions.'
      );
    }

    const hasSheetsScope = await verifyGrantedSheetsScope(accessToken);
    if (!hasSheetsScope) {
      cachedAccessToken = null;
      cachedUserEmail = null;
      tokenExpiresAt = 0;
      needsConsentRetry = true;
      throw new Error(
        'Google Sheets permission was not ticked during sign-in. Try again and check the Google Sheets & Drive permission boxes.'
      );
    }

    const profile = !result.user?.email || !result.user?.displayName
      ? await fetchGoogleUserProfile(accessToken)
      : { email: result.user.email, displayName: result.user.displayName };
    const email = result.user?.email || profile.email;
    const displayName = (result.user?.displayName || profile.displayName || '').trim();
    cachedAccessToken = accessToken;
    cachedUserEmail = email;
    tokenExpiresAt = Date.now() + 55 * 60 * 1000;
    gisClientIdUsed = 'firebase';
    needsConsentRetry = false;

    const session: AuthSession = {
      user: { email, displayName },
      accessToken: cachedAccessToken,
      provider: 'firebase',
    };
    notifySignedIn(session);
    return session;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-blocked') {
      throw new Error('Google sign-in popup was blocked by your browser. Allow popups for this site and try again.');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in popup was closed before finishing login.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        `Domain ${window.location.hostname} is not authorized in Firebase Authentication. Use your Custom OAuth Client ID instead.`
      );
    }
    throw err instanceof Error ? err : new Error('Built-in Google sign-in failed.');
  } finally {
    isSigningInFirebase = false;
  }
}

export async function signInWithGoogleWorkspace(
  forceConsent = false,
  mode: 'auto' | 'gis' | 'firebase' = 'auto'
): Promise<AuthSession> {
  const activeClientId = getGoogleOAuthClientId();
  const hasCustomClientId = Boolean(activeClientId && activeClientId !== DEFAULT_GOOGLE_OAUTH_CLIENT_ID);
  const resolvedMode: 'gis' | 'firebase' =
    mode === 'auto'
      ? hasCustomClientId || !hasValidFirebaseConfig()
        ? 'gis'
        : 'firebase'
      : mode;

  if (resolvedMode === 'firebase') {
    return signInWithFirebaseWorkspace(forceConsent);
  }

  // Trigger GIS synchronously when script is already loaded so browser popup blockers allow the window
  if (!window.google?.accounts?.oauth2) {
    await loadGoogleIdentityScript();
  }

  const client = getOrCreateTokenClient(activeClientId);

  if (pendingAuth) {
    pendingAuth.reject(new Error('Previous sign-in request was cancelled.'));
    pendingAuth = null;
  }

  const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
    pendingAuth = { resolve, reject };
    try {
      client.requestAccessToken({
        prompt: forceConsent || needsConsentRetry ? 'consent' : 'select_account',
      });
    } catch (err) {
      pendingAuth = null;
      reject(err instanceof Error ? err : new Error('Failed to open Google Sign-In popup.'));
    }
  });

  const accessToken = tokenResp.access_token || '';
  const hasSheetsScope = await verifyGrantedSheetsScope(accessToken, tokenResp.scope);
  if (!hasSheetsScope) {
    cachedAccessToken = null;
    cachedUserEmail = null;
    tokenExpiresAt = 0;
    needsConsentRetry = true;
    throw new Error(
      'Google Sheets permission was not ticked during sign-in. Click Connect Sheets again and check the Google Sheets & Drive permission boxes.'
    );
  }

  const profile = await fetchGoogleUserProfile(accessToken);
  const expiresInSec = Number(tokenResp.expires_in) || 3600;
  cachedAccessToken = accessToken;
  cachedUserEmail = profile.email;
  tokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 30) * 1000;
  needsConsentRetry = false;

  const session: AuthSession = {
    user: { email: profile.email, displayName: profile.displayName },
    accessToken: cachedAccessToken,
    provider: 'gis',
  };
  notifySignedIn(session);
  return session;
}

export function getAuthDiagnostics(): {
  origin: string;
  clientId: string;
  hasFirebaseFallback: boolean;
} {
  return {
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    clientId: getGoogleOAuthClientId(),
    hasFirebaseFallback: hasValidFirebaseConfig(),
  };
}

export function getWorkspaceAccessToken(): string | null {
  if (!cachedAccessToken) return null;
  if (tokenExpiresAt > 0 && Date.now() >= tokenExpiresAt) {
    cachedAccessToken = null;
    tokenExpiresAt = 0;
    return null;
  }
  return cachedAccessToken;
}

export function clearWorkspaceAccessToken(requireConsent = false): void {
  cachedAccessToken = null;
  cachedGrantedScopeStr = '';
  tokenExpiresAt = 0;
  if (requireConsent) {
    needsConsentRetry = true;
  }
}

export async function signOutGoogleWorkspace(): Promise<void> {
  const tokenToRevoke = cachedAccessToken;
  cachedAccessToken = null;
  cachedUserEmail = null;
  cachedGrantedScopeStr = '';
  tokenExpiresAt = 0;
  needsConsentRetry = false;

  if (tokenToRevoke) {
    try {
      window.google?.accounts?.oauth2?.revoke?.(tokenToRevoke);
    } catch {
      // ignore revoke errors
    }
  }
  const fbAuth = getFirebaseAuthInstance();
  if (fbAuth?.currentUser) {
    try {
      await fbAuth.signOut();
    } catch {
      // ignore sign-out errors
    }
  }
  notifySignedOut();
}
