/**
 * DEV-ONLY harness (`vite build --mode harness`, open /?harness=app[&signedOut=1][&style=kenn-v1][&theme=amber][&empty=1]): the full app with a stand-in account and a local demo
 * project, so every screen can be screenshotted at phone and desktop sizes without signing in.
 * Cloud calls are left to fail (the page is offline in the screenshot script). Never in production.
 */
import type { User } from 'firebase/auth';
import { createDemoProject } from '../data/presets';
import { switchProjectStyle } from '../utils/styleSettings';
import type { LyricAnimationStyle } from '../types/studio';
import { DEFAULT_LYRICS } from '../../scripts/style-frames/lyrics';

const UID = 'harness_user';

export function harnessUser(): User | null {
  const q = new URLSearchParams(location.search);
  if (q.get('signedOut')) return null;
  const key = `cadence_projects_v3_${UID}`;
  if (!localStorage.getItem(key)) {
    let project = createDemoProject(UID);
    const style = q.get('style') as LyricAnimationStyle | null;
    if (style) project = switchProjectStyle(project, style);
    if (!q.get('empty')) project = { ...project, title: 'Midnight Drive', artist: 'Demo Artist', lyrics: DEFAULT_LYRICS.map((l, i) => ({ ...l, id: `demo_${i}` })) };
    localStorage.setItem(key, JSON.stringify([project]));
  }
  const theme = q.get('theme');
  if (theme) localStorage.setItem(`cadence_preferences_v3_${UID}`, JSON.stringify({ theme }));
  return {
    uid: UID,
    displayName: 'Sandra Cullen',
    email: 'harness@example.com',
    photoURL: null,
    emailVerified: true,
    isAnonymous: false,
    providerData: [],
    getIdToken: async () => 'harness',
  } as unknown as User;
}
