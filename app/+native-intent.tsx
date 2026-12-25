// gachaappglobal:// is only used to bring a Google login back from the browser tab (lib/google-login.ts listens for it).
// Swallow it here, otherwise expo-router treats it as a screen to open and the page in the WebView is lost.
export function redirectSystemPath({ initial }: { path: string; initial: boolean }) {
  return initial ? '/' : '';
}
