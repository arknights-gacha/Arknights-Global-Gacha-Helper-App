// Checks GitHub Releases on launch for a version newer than this one.
// The app is installed from an APK on GitHub Releases, so no store tells users about updates;
// without this check they stay on an old version forever.
// Our own version comes from the bundled app.json. The android-release workflow rejects tags that
// don't match app.json, otherwise the app would always think an update is available.
import appJson from '../app.json';

const LATEST_RELEASE_API = 'https://api.github.com/repos/arknights-gacha/Arknights-Global-Gacha-Helper-App/releases/latest';

export const APP_VERSION: string = appJson.expo.version;

export type AvailableUpdate = { version: string; url: string };

// 'v1.0.3' or '1.0.3' → [1, 0, 3]; null if the format is wrong
function parseVersion(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Returns null when offline, not found, or rate-limited by GitHub (60 requests per IP per hour),
// so the user is never bothered. This API only returns full releases; drafts and prereleases don't count.
export async function checkForUpdate(current: string = APP_VERSION): Promise<AvailableUpdate | null> {
  try {
    const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const release = await res.json();
    const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
    const url = typeof release.html_url === 'string' ? release.html_url : '';
    if (!url.startsWith('https://github.com/') || !isNewerVersion(tag, current)) return null;
    return { version: tag.replace(/^v/, ''), url };
  } catch {
    return null;
  }
}
