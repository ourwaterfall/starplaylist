/**
 * DEV-ONLY harness helper (`vite --mode harness`, /?harness=app): provides a minimal local User
 * stub so the studio layout can be previewed without signing in. Excluded from production builds
 * by the `import.meta.env.MODE === 'harness'` guard in App.tsx.
 */
import type { User } from 'firebase/auth';
import { auth } from '../firebase';

/**
 * `/?harness=app&cloud=1`: also makes the stub user the Firebase `auth.currentUser`, so the app's
 * /api/public-media calls (upload, HEAD content check, download) run; a Playwright route stands in
 * for the server (see the audio switching repro). Dev-only like the rest of this file.
 */
export function installHarnessCloudUser(user: User): void {
  if (new URLSearchParams(location.search).get('cloud') !== '1') return;
  Object.defineProperty(auth, 'currentUser', { get: () => user, configurable: true });
}

export function harnessUser(): User {
  return {
    uid: 'harness-local-user',
    email: 'harness@local.dev',
    emailVerified: true,
    isAnonymous: false,
    displayName: 'Studio Harness',
    photoURL: null,
    phoneNumber: null,
    providerId: 'local',
    tenantId: null,
    metadata: {
      creationTime: undefined,
      lastSignInTime: undefined,
    },
    providerData: [],
    refreshToken: '',
    delete: async () => undefined,
    getIdToken: async () => 'harness-token',
    getIdTokenResult: async () => ({
      authTime: '',
      expirationTime: '',
      issuedAtTime: '',
      signInProvider: null,
      signInSecondFactor: null,
      token: '',
      claims: {},
    }),
    reload: async () => undefined,
    toJSON: () => ({ uid: 'harness-local-user', email: 'harness@local.dev' }),
  } as User;
}
