// Reads the WebView's cookies from native code. Scripts injected into a page can't see httpOnly cookies
// such as Yostar's YSSID, but the app owns the WebView's cookie store and can.
import { requireOptionalNativeModule } from 'expo';

// null in Expo Go, which can't load our native code
const native = requireOptionalNativeModule<{ get(url: string): string | null }>('WebviewCookies');

export function getWebviewCookie(url: string, name: string): string | null {
  for (const pair of (native?.get(url) ?? '').split(';')) {
    const i = pair.indexOf('=');
    if (i > 0 && pair.slice(0, i).trim() === name) return pair.slice(i + 1).trim();
  }
  return null;
}
