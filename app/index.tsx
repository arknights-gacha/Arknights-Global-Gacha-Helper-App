import React, { useRef, useState, useEffect } from 'react';
import { StyleSheet, Alert, BackHandler, View, Text, TouchableOpacity, Linking, Modal } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { checkForUpdate, AvailableUpdate } from '../lib/update-check';
import { googleLogin } from '../lib/google-login';
import { getWebviewCookie } from '../modules/webview-cookies';

const ENDPOINT_URL = 'https://arknights-gacha.web.app/login';
const WEB_URL = 'https://arknights-gacha.web.app/';

const SERVER_MAP: Record<string, string> = {
  jp: 'https://account.yostar.co.jp',
  en: 'https://account.yo-star.com',
  kr: 'https://account.yostar.kr'
};

// Value of the `lang` header the official API expects for each server
const API_LANG: Record<string, string> = { jp: 'ja', en: 'en', kr: 'kr' };

const serverLabel = (server: string) => `${server.toUpperCase()} — ${SERVER_MAP[server].replace('https://', '')}`;

export default function Index() {
  const webviewRef = useRef<any>(null);
  const [hasIntercepted, setHasIntercepted] = useState(false);
  const [currentScreen, setCurrentScreen] = useState<'Home' | 'Capture' | 'Website' | 'Official'>('Home');
  const [selectedServer, setSelectedServer] = useState<string>('jp');
  const [serverListOpen, setServerListOpen] = useState(false);
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);

  // Check GitHub Releases once on launch; if there is a newer version, show a download button on the home screen
  useEffect(() => {
    let cancelled = false;
    checkForUpdate().then((u) => {
      if (!cancelled) setUpdate(u);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const backAction = () => {
      if (currentScreen !== 'Home') {
        setCurrentScreen('Home');
        return true;
      }
      return false;
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction
    );

    return () => backHandler.remove();
  }, [currentScreen]);

  const injectedJavascript = `
    true;
  `;

  // Ask the official API whether the login is valid; the cookies may be left over from an expired one.
  // The page switches between /login and /user without reloading, so allow another check after a failed one.
  const checkLoginScript = `
    if (location.origin === '${SERVER_MAP[selectedServer]}' && !window.__login_check) {
      window.__login_check = true;
      fetch('/api/user/game-list', { headers: { 'lang': '${API_LANG[selectedServer]}' } })
        .then(function(res) { return res.json(); })
        .then(function(data) {
          if (data.code !== 0) throw new Error('Not logged in');
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOGGED_IN' }));
        })
        .catch(function(e) {
          window.__login_check = false;
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Error: ' + e.message }));
        });
    }
    true;
  `;

  const onNavigationStateChange = (navState: any) => {
    if (currentScreen !== 'Capture' || hasIntercepted) return;
    if (navState.url.includes('/user')) webviewRef.current?.injectJavaScript(checkLoginScript);
  };

  // Fallback for when the login cookies can't be read (Expo Go can't load our native module): fetch the records
  // inside the page and upload them. Remove it once cookie logins have proven reliable.
  const fetchInPage = () => {
    const targetLang = API_LANG[selectedServer];
    webviewRef.current?.injectJavaScript(`
        if (!window.__extraction_started) {
          window.__extraction_started = true;
          (async function() {
            try {
              const reqHeaders = { 'lang': '${targetLang}' };
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Checking login status...' }));
            const res = await fetch('/api/user/game-list', { headers: reqHeaders });
            if (!res.ok) throw new Error('API fetch failed');
            const data = await res.json();
            if (data.code !== 0) throw new Error('Not logged in or API code != 0');
            
            const ark = data.data.find(g => g.key === 'ark');
            if (!ark || !ark.playerInfo) throw new Error('No Arknights data found');
            const uid = ark.playerInfo.uid;
            
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Logged in! UID: ' + uid + '. Fetching gacha types...' }));
            
            const typeRes = await fetch('/api/game/gacha-types?key=ark', { headers: reqHeaders });
            const typeData = await typeRes.json();
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'typeData: ' + JSON.stringify(typeData) }));
            if (typeData.code !== 0) throw new Error('Failed to get gacha types');
            const types = typeData.data.types || [];
            
            let allLogs = [];
            
            for (let type of types) {
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Fetching pool type: ' + type }));
              let index = 1;
              let fetchedCount = 0;
              while (true) {
                const typeEncoded = encodeURIComponent(type);
                const pRes = await fetch('/api/game/gachas?key=ark&index=' + index + '&size=100&type=' + typeEncoded, { headers: reqHeaders });
                const pData = await pRes.json();
                if (pData.code !== 0) break;
                
                const rows = pData.data.rows || [];
                if (rows.length === 0) break;
                
                for (let item of rows) { item.time = item.atStr; }
                allLogs = allLogs.concat(rows);
                fetchedCount += rows.length;
                
                if (fetchedCount >= pData.data.count) break;
                index++;
                await new Promise(r => setTimeout(r, 200));
              }
              await new Promise(r => setTimeout(r, 200));
            }
            
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Successfully fetched ' + allLogs.length + ' logs!' }));
            
            window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'LOGS_FETCHED',
                uid: uid,
                logs: allLogs
            }));
            
          } catch(e) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOG', message: 'Error: ' + e.message }));
          }
        })();
        }
        true;
    `);
  };

  // Submit a hidden form to the analyzer from the official page, like the browser extension does.
  // The origin check keeps the login cookies away from any other page the WebView might be showing by now.
  const submitToAnalyzer = (fields: Record<string, string>) => {
    // The analyzer keeps the chosen language in a cookie that Firebase Hosting doesn't pass on, so send it as a field
    const lang = getWebviewCookie(WEB_URL, 'lang');
    webviewRef.current?.injectJavaScript(`
      if (location.origin === '${SERVER_MAP[selectedServer]}') {
        (function(fields) {
          var form = document.createElement('form');
          form.method = 'POST';
          form.action = '${ENDPOINT_URL}';
          Object.keys(fields).forEach(function(name) {
            var input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = fields[name];
            form.appendChild(input);
          });
          document.body.appendChild(form);
          form.submit();
        })(${JSON.stringify(lang ? { ...fields, lang } : fields)});
      }
      true;
    `);
  };

  const onMessage = (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'GOOGLE_LOGIN') {
        googleLogin(data.state, event.nativeEvent.url, (script) => webviewRef.current?.injectJavaScript(script));
        return;
      }
      if (currentScreen !== 'Capture') return;

      if (data.type === 'LOG') {
        console.log('[WebView Log]:', data.message);
        return;
      }

      // Hand the login over to the server, which fetches the records the same way as for the browser extension
      if (data.type === 'LOGGED_IN' && !hasIntercepted) {
        const yssid = getWebviewCookie(SERVER_MAP[selectedServer], 'YSSID');
        const yssidSig = getWebviewCookie(SERVER_MAP[selectedServer], 'YSSID.sig');
        if (!yssid || !yssidSig) {
          fetchInPage();
          return;
        }
        setHasIntercepted(true);
        Alert.alert('Success', 'Login detected! Redirecting to analyzer...');
        submitToAnalyzer({ method: 'cookie', server: selectedServer, yssid, yssidSig });
        return;
      }

      if (data.type === 'LOGS_FETCHED' && !hasIntercepted) {
        console.log('Got logs:', data.logs.length);
        setHasIntercepted(true);
        Alert.alert('Success', 'Extracted ' + data.logs.length + ' logs! Redirecting to analyzer...');
        submitToAnalyzer({ method: 'app_sync', uid: String(data.uid), logs: JSON.stringify(data.logs) });
      }
    } catch (e) {
      console.error(e);
    }
  };

  const startCapture = () => {
    setHasIntercepted(false);
    setCurrentScreen('Capture');
  };

  const renderHome = () => {
    return (
      <View style={styles.homeContainer}>
        <View style={styles.titleWrapper}>
          <Text style={styles.titleText}>Arknights Global Gacha Analyzer</Text>
        </View>

        <View style={styles.buttonContainer}>
          {update && (
            <TouchableOpacity
              style={styles.updateButton}
              onPress={() => Linking.openURL(update.url)}
            >
              <Text style={styles.updateButtonText}>New version v{update.version} — Download</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={styles.select} onPress={() => setServerListOpen(true)}>
            <Text style={styles.selectText}>{serverLabel(selectedServer)}</Text>
            <Text style={styles.selectText}>▼</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.primaryButton} onPress={startCapture}>
            <Text style={styles.primaryButtonText}>Start Capture</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity 
            style={styles.secondaryButton}
            onPress={() => setCurrentScreen('Website')}
          >
            <Text style={styles.secondaryButtonText}>Go to Analyzer Website</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => setCurrentScreen('Official')}
          >
            <Text style={styles.secondaryButtonText}>Go to Official Website</Text>
          </TouchableOpacity>
        </View>

        <Modal
          visible={serverListOpen}
          transparent
          statusBarTranslucent
          navigationBarTranslucent
          animationType="fade"
          onRequestClose={() => setServerListOpen(false)}
        >
          <TouchableOpacity style={styles.selectBackdrop} activeOpacity={1} onPress={() => setServerListOpen(false)}>
            <View style={styles.selectList}>
              {Object.keys(SERVER_MAP).map((server) => (
                <TouchableOpacity
                  key={server}
                  style={styles.selectItem}
                  onPress={() => {
                    setSelectedServer(server);
                    setServerListOpen(false);
                  }}
                >
                  <Text style={[styles.selectText, server === selectedServer && styles.selectedText]}>{serverLabel(server)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </TouchableOpacity>
        </Modal>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {currentScreen === 'Home' && renderHome()}

      {currentScreen === 'Capture' && (
        <WebView 
          ref={webviewRef}
          source={{ uri: SERVER_MAP[selectedServer] }} 
          style={styles.webview}
          injectedJavaScript={injectedJavascript}
          onMessage={onMessage}
          onNavigationStateChange={onNavigationStateChange}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}

      {currentScreen === 'Website' && (
        <WebView
          ref={webviewRef}
          source={{ uri: WEB_URL }}
          style={styles.webview}
          onMessage={onMessage}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}

      {/* Same page as capture, but nothing is fetched or sent. Users switching accounts log out here via the Yostar header. */}
      {currentScreen === 'Official' && (
        <WebView
          source={{ uri: SERVER_MAP[selectedServer] }}
          style={styles.webview}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  homeContainer: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 25,
  },
  titleWrapper: {
    marginVertical: 45,
    paddingVertical: 35,
    paddingHorizontal: 20,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 6,
    borderTopColor: '#1bd1fe',
    borderBottomColor: '#1bd1fe',
    backgroundColor: 'rgba(10, 10, 10, 0.6)',
  },
  titleText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '500',
    textAlign: 'center',
    letterSpacing: 1.2,
  },
  buttonContainer: {
    width: '100%',
    maxWidth: 320,
    gap: 15,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    marginVertical: 10,
  },
  primaryButton: {
    backgroundColor: '#1bd1fe',
    paddingVertical: 16,
    borderRadius: 6,
    alignItems: 'center',
    shadowColor: '#1bd1fe',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 3,
  },
  primaryButtonText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  secondaryButton: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: '#1bd1fe',
    paddingVertical: 16,
    borderRadius: 6,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1bd1fe',
    fontSize: 16,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  select: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 6,
  },
  selectText: {
    color: '#ffffff',
    fontSize: 15,
    letterSpacing: 0.5,
  },
  selectedText: {
    color: '#1bd1fe',
    fontWeight: 'bold',
  },
  selectBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 25,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  selectList: {
    width: '100%',
    maxWidth: 320,
    borderRadius: 6,
    backgroundColor: '#1a1a1a',
  },
  selectItem: {
    paddingVertical: 18,
    paddingHorizontal: 16,
  },
  updateButton: {
    backgroundColor: 'rgba(255, 204, 51, 0.12)',
    borderWidth: 1.5,
    borderColor: '#ffcc33',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  updateButtonText: {
    color: '#ffcc33',
    fontSize: 15,
    fontWeight: 'bold',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000000',
  },
});

