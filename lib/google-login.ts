// When a web page needs a Google login (locking records, opening locked ones), the app opens a browser tab
// (Custom Tab) for it and hands the result back to the page.
// It can't be done inside the WebView: Google's policy forbids it, and the sign-in popup lands in the external
// browser, which has no way to return the result.
// The other half lives in the website, Arknights-Global-Gacha-Analyze: views/partials/google-login.ejs and
// views/app_login.ejs. Change both together.
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

const SITE_ORIGIN = 'https://arknights-gacha.web.app';
// Must be firebaseapp.com: the redirect login only returns a result on the same domain as Firebase's sign-in handler
const LOGIN_PAGE = 'https://arknights-gacha.firebaseapp.com/app-login';
const RETURN_URL = 'gachaappglobal://google-login';

type Reply = { started: true } | { idToken: string } | { cancelled: true } | { error: string };

// pageUrl is the page that sent the message; inject runs a script in the same WebView
export async function googleLogin(state: unknown, pageUrl: string, inject: (script: string) => void) {
  // Only log in on behalf of our own site; the WebView may be showing another one
  if (pageUrl !== SITE_ORIGIN && !pageUrl.startsWith(`${SITE_ORIGIN}/`)) return;
  if (typeof state !== 'string' || !/^[0-9a-f]{32}$/.test(state)) return;

  // The page may have changed during the login, so the script checks the origin again before handing anything over
  const reply = (r: Reply) =>
    inject(`if (location.origin === '${SITE_ORIGIN}' && window.onAppGoogleLogin) window.onAppGoogleLogin(${JSON.stringify(r)}); true;`);

  reply({ started: true });
  try {
    // createTask: false keeps the tab on top of the app: it survives switching to another app for a verification code,
    // and closes by itself when the login returns to the app
    const result = await WebBrowser.openAuthSessionAsync(`${LOGIN_PAGE}?state=${state}`, RETURN_URL, { createTask: false });
    if (result.type !== 'success') {
      reply({ cancelled: true });
      return;
    }
    // A different state means this result is not from this login (any web page can open gachaappglobal://)
    const { queryParams } = Linking.parse(result.url);
    if (queryParams?.state !== state || typeof queryParams.idToken !== 'string') {
      reply({ error: 'The login result did not match. Please try again.' });
      return;
    }
    reply({ idToken: queryParams.idToken });
  } catch (e) {
    reply({ error: String(e) });
  }
}
