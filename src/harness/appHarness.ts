/**
 * DEV-ONLY harness helper (`vite --mode harness`, /?harness=app): provides a minimal local User
 * stub so the studio layout can be previewed without signing in. Excluded from production builds
 * by the `import.meta.env.MODE === 'harness'` guard in App.tsx.
 */
import type { User } from 'firebase/auth';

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
    getIdToken: async () => '',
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
