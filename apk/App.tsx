import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView as RNWebView } from 'react-native-webview';

// Paketin tür tanımları React 19 ile uyumsuz; çalışma zamanını etkilemez
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const WebView = RNWebView as unknown as React.ComponentType<any>;
type Nav = { canGoBack: boolean };
type Ev<T> = { nativeEvent: T };

// Oyun bu adresten yüklenir; sitede yapılan güncellemeler APK'yı yeniden kurmadan gelir.
const SITE = 'https://ahmet46demirad-blip.github.io/Tavla-/';
const isSite = (url: string) =>
  url.startsWith(SITE) || url.startsWith(SITE.slice(0, -1)) || url.startsWith('about:') || url.startsWith('blob:') || url.startsWith('data:');

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={s.root} edges={['top', 'bottom', 'left', 'right']}>
        <Game />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Game() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ref = useRef<any>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [canBack, setCanBack] = useState(false);
  const [failed, setFailed] = useState(false);

  // Davet bağlantısıyla açıldıysa (…/Tavla-/?masa=KOD) doğrudan o masaya git
  useEffect(() => {
    Linking.getInitialURL()
      .then((u) => setUri(u && isSite(u) ? u : SITE))
      .catch(() => setUri(SITE));
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (isSite(url)) { setFailed(false); setUri(url); }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canBack) { ref.current?.goBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [canBack]);

  const openOutside = (url: string) => { Linking.openURL(url).catch(() => {}); };

  if (!uri) return <Loading />;

  if (failed) {
    return (
      <View style={s.center}>
        <Text style={s.title}>Bağlantı yok</Text>
        <Text style={s.text}>Tavla internetten yükleniyor. Bağlantını kontrol edip tekrar dene.</Text>
        <Pressable style={s.btn} onPress={() => { setFailed(false); ref.current?.reload(); }}>
          <Text style={s.btnText}>Tekrar dene</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <WebView
      ref={ref}
      source={{ uri }}
      style={s.web}
      originWhitelist={['*']}
      javaScriptEnabled
      domStorageEnabled
      cacheMode="LOAD_NO_CACHE"
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      mediaCapturePermissionGrantType="grant"
      setSupportMultipleWindows
      startInLoadingState
      renderLoading={() => <Loading />}
      overScrollMode="never"
      onNavigationStateChange={(n: Nav) => setCanBack(n.canGoBack)}
      onShouldStartLoadWithRequest={(r: { url: string }) => {
        if (isSite(r.url)) return true;
        openOutside(r.url); // WhatsApp ve diğer bağlantılar telefonun kendi uygulamasında açılır
        return false;
      }}
      onOpenWindow={(e: Ev<{ targetUrl: string }>) => openOutside(e.nativeEvent.targetUrl)}
      onMessage={(e: Ev<{ data: string }>) => {
        try {
          const m = JSON.parse(e.nativeEvent.data);
          if (m && m.type === 'share') Share.share({ message: `${m.text}\n${m.url}` });
        } catch {
          // yoksay
        }
      }}
      onError={() => setFailed(true)}
      onHttpError={(e: Ev<{ statusCode: number }>) => { if (e.nativeEvent.statusCode >= 500) setFailed(true); }}
    />
  );
}

function Loading() {
  return (
    <View style={s.center}>
      <ActivityIndicator size="large" color="#e0b04a" />
      <Text style={[s.text, { marginTop: 12 }]}>Tavla yükleniyor…</Text>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#16100c' },
  web: { flex: 1, backgroundColor: '#16100c' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#16100c' },
  title: { color: '#f1e6d4', fontSize: 22, fontWeight: '700', marginBottom: 8 },
  text: { color: '#b5a28f', fontSize: 15, textAlign: 'center' },
  btn: { marginTop: 18, backgroundColor: '#e0b04a', borderRadius: 12, paddingHorizontal: 22, paddingVertical: 12 },
  btnText: { color: '#2a1d14', fontWeight: '700', fontSize: 16 },
});
