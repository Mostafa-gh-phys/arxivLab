import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

function createGoogleDriveProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
  });
  return provider;
}

function extractAccessTokenFromResult(result: UserCredential): string | null {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    return credential.accessToken;
  }
  const internalToken = (
    result as UserCredential & {
      _tokenResponse?: { oauthAccessToken?: string };
    }
  )?._tokenResponse?.oauthAccessToken;
  return internalToken || null;
}

export function isLocalOriginHost(hostname?: string): boolean {
  const host =
    hostname ??
    (typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '');
  const protocol = typeof window !== 'undefined' ? window.location.protocol : '';
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    protocol === 'file:' ||
    protocol === 'capacitor:'
  );
}

export function formatGoogleAuthError(err: unknown): string {
  const anyErr = err as { code?: string; message?: string } | null;
  const code = anyErr?.code || '';
  const rawMessage = anyErr?.message || '';
  const combined = `${code} ${rawMessage}`.toLowerCase();

  if (combined.includes('unauthorized-domain')) {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'this domain';
    return `Google sign-in is blocked for "${origin}" (auth/unauthorized-domain). Add "${
      typeof window !== 'undefined' ? window.location.hostname : 'localhost'
    }" to Firebase Authentication Authorized Domains in project ${firebaseConfig.projectId}, or open the hosted arXivLab web app.`;
  }
  if (combined.includes('popup-blocked')) {
    return 'Browser blocked the Google sign-in popup window. Allow popups for this site or use "Redirect Sign-In".';
  }
  if (combined.includes('popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing authorization. Try again or use "Redirect Sign-In".';
  }
  if (combined.includes('cancelled-popup-request')) {
    return 'Previous sign-in window was superseded. Please click "Sign in with Google" once more.';
  }
  if (combined.includes('network-request-failed')) {
    return 'Network request to Google Authentication failed. Check your internet/DNS connection and retry.';
  }
  if (combined.includes('operation-not-supported-in-this-environment')) {
    return 'This browser environment blocks Firebase popup storage. Try opening arXivLab in your main browser tab or use Redirect Sign-In.';
  }

  return rawMessage || 'Google sign-in failed. Please try again.';
}

// Keep access token strictly in memory — never in localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function initDriveAuth(
  onSignedIn?: (user: User, token: string | null) => void,
  onSignedOut?: () => void,
  onAuthError?: (message: string) => void
): () => void {
  let active = true;

  getRedirectResult(auth)
    .then((result) => {
      if (!active || !result) return;
      const accessToken = extractAccessTokenFromResult(result);
      if (accessToken) {
        cachedAccessToken = accessToken;
        onSignedIn?.(result.user, cachedAccessToken);
      } else {
        onAuthError?.(
          'Google sign-in returned without a Drive access token. Click "Sign in with Google" and grant Google Drive access.'
        );
      }
    })
    .catch((err) => {
      if (!active) return;
      onAuthError?.(formatGoogleAuthError(err));
    });

  const unsub = onAuthStateChanged(auth, (user) => {
    if (!active) return;
    if (user) {
      if (cachedAccessToken) {
        onSignedIn?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        onSignedIn?.(user, null);
      }
    } else {
      cachedAccessToken = null;
      onSignedOut?.();
    }
  });

  return () => {
    active = false;
    unsub();
  };
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  const provider = createGoogleDriveProvider();
  try {
    const result = await signInWithPopup(auth, provider);
    const accessToken = extractAccessTokenFromResult(result);
    if (!accessToken) {
      throw new Error(
        'Google Drive access token was not returned. Please grant Drive permission when prompted.'
      );
    }
    cachedAccessToken = accessToken;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    throw new Error(formatGoogleAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function signInWithGoogleDriveRedirect(): Promise<void> {
  isSigningIn = true;
  const provider = createGoogleDriveProvider();
  try {
    await signInWithRedirect(auth, provider);
  } catch (err) {
    isSigningIn = false;
    throw new Error(formatGoogleAuthError(err));
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedAccessToken = null;
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  await signOut(auth);
}
