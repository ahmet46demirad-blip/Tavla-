import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import { File, Paths } from 'expo-file-system';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEvent } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';

// ---------- tipler ----------
type Channel = { id: string; name: string; url: string; logo?: string; group: string; ua?: string; ref?: string };
type Playlist = { id: string; name: string; kind: 'm3u' | 'xtream'; url: string; server?: string; user?: string; pass?: string };

const FREE_TR = 'https://iptv-org.github.io/iptv/languages/tur.m3u';
const ALL = 'Tümü';
const FAV = '★ Favoriler';
const RECENT = '⏱ Son izlenen';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36';
const C = { bg: '#0f1115', card: '#181b22', line: '#262a33', text: '#eef1f6', dim: '#9aa3b2', acc: '#e5484d', acc2: '#2f6fed' };

// ---------- dosya saklama ----------
const f = (n: string) => new File(Paths.document, n);
async function readJSON<T>(name: string, def: T): Promise<T> {
  try { const x = f(name); if (!x.exists) return def; return JSON.parse(await x.text()) as T; } catch { return def; }
}
async function writeText(name: string, s: string) {
  try { const x = f(name); if (!x.exists) x.create(); await x.write(s); } catch {}
}
const writeJSON = (name: string, v: unknown) => writeText(name, JSON.stringify(v));

// ---------- M3U okuma ----------
function attr(line: string, key: string) {
  const m = line.match(new RegExp(key + '="([^"]*)"', 'i'));
  return m ? m[1].trim() : undefined;
}
export function parseM3U(text: string): Channel[] {
  const out: Channel[] = [];
  const lines = text.split(/\r?\n/);
  let info: Partial<Channel> | null = null;
  let grp: string | undefined;
  for (let raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const comma = line.indexOf(',', line.lastIndexOf('"') + 1);
      const name = (comma >= 0 ? line.slice(comma + 1) : '').trim() || attr(line, 'tvg-name') || 'Kanal';
      info = { name, logo: attr(line, 'tvg-logo') || undefined, group: attr(line, 'group-title') || undefined };
      grp = undefined;
    } else if (line.startsWith('#EXTGRP:')) {
      grp = line.slice(8).trim();
    } else if (line.startsWith('#EXTVLCOPT:')) {
      const o = line.slice(11);
      if (info) {
        if (/^http-user-agent=/i.test(o)) info.ua = o.split('=').slice(1).join('=');
        if (/^http-referrer=/i.test(o)) info.ref = o.split('=').slice(1).join('=');
      }
    } else if (!line.startsWith('#')) {
      if (!/^(https?|rtmp|rtsp|udp|rtp):\/\//i.test(line)) { info = null; continue; }
      const c = info || { name: line.split('/').pop() || 'Kanal' };
      out.push({
        id: String(out.length), name: c.name || 'Kanal', url: line, logo: c.logo,
        group: c.group || grp || 'Diğer', ua: c.ua, ref: c.ref,
      });
      info = null;
    }
  }
  return out;
}

function xtreamUrl(server: string, user: string, pass: string) {
  let s = server.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return `${s}/get.php?username=${encodeURIComponent(user.trim())}&password=${encodeURIComponent(pass.trim())}&type=m3u_plus&output=ts`;
}

const UAS = [UA, 'VLC/3.0.20 LibVLC/3.0.20', 'IPTVSmartersPro', 'okhttp/4.12.0'];
async function tryOnce(url: string, ua: string): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua, Accept: '*/*' }, signal: ctl.signal });
    if (!r.ok) throw new Error('Sunucu yanıtı: ' + r.status + (r.status === 401 || r.status === 403 ? ' (kullanıcı adı/şifre ya da üyelik geçersiz olabilir)' : ''));
    const txt = await r.text();
    if (!/#EXTINF/i.test(txt)) throw new Error(txt.trim() ? 'Sunucu kanal listesi yerine başka bir yanıt verdi: ' + txt.trim().slice(0, 80) : 'Sunucu boş liste döndürdü (üyelik bitmiş olabilir).');
    return txt;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Sunucu 45 saniyede yanıt vermedi.');
    throw e;
  } finally { clearTimeout(t); }
}
// Bazı sunucular https'te ya da tarayıcı kimliğiyle açılmıyor: farklı yolları sırayla dene
async function download(url: string): Promise<string> {
  const urls = [url];
  if (/^https:/i.test(url)) urls.push(url.replace(/^https:/i, 'http:'));
  else if (/^http:/i.test(url)) urls.push(url.replace(/^http:/i, 'https:'));
  let first: any = null;
  for (const u of urls) for (const ua of UAS) {
    try { return await tryOnce(u, ua); } catch (e: any) { if (!first) first = e; if (/kullanıcı adı|boş liste/.test(String(e?.message))) throw e; }
  }
  throw new Error(String(first?.message || first) + '\n\n(https/http ve farklı oynatıcı kimlikleriyle denendi.)');
}

// ---------- uygulama ----------
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const [ready, setReady] = useState(false);
  const [lists, setLists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [favs, setFavs] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [group, setGroup] = useState(ALL);
  const [q, setQ] = useState('');
  const [screen, setScreen] = useState<'list' | 'add' | 'manage'>('list');
  const [playing, setPlaying] = useState<Channel | null>(null);

  const active = lists.find((l) => l.id === activeId) || null;

  // açılışta kayıtları oku
  useEffect(() => {
    (async () => {
      const ls = await readJSON<Playlist[]>('playlists.json', []);
      const st = await readJSON<{ active?: string; favs?: string[]; recent?: string[] }>('state.json', {});
      setLists(ls);
      setFavs(st.favs || []);
      setRecent(st.recent || []);
      const a = ls.find((l) => l.id === st.active) || ls[0];
      if (a) setActiveId(a.id); else setScreen('add');
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    if (ready) writeJSON('state.json', { active: activeId, favs, recent });
  }, [ready, activeId, favs, recent]);

  const load = useCallback(async (p: Playlist, force = false) => {
    setErr(''); setGroup(ALL); setQ('');
    const cache = f(`pl_${p.id}.m3u`);
    if (!force && cache.exists) {
      try { const ch = parseM3U(await cache.text()); if (ch.length) { setChannels(ch); return; } } catch {}
    }
    setLoading(true); setChannels([]);
    try {
      const txt = await download(p.url);
      const ch = parseM3U(txt);
      if (!ch.length) throw new Error('Listede kanal bulunamadı. Linki ya da bilgileri kontrol et.');
      setChannels(ch);
      await writeText(`pl_${p.id}.m3u`, txt);
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) load(active); }, [activeId]); // eslint-disable-line

  // geri tuşu
  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (playing) { setPlaying(null); return true; }
      if (screen !== 'list' && lists.length) { setScreen('list'); return true; }
      if (q) { setQ(''); return true; }
      return false;
    });
    return () => h.remove();
  }, [playing, screen, q, lists.length]);

  const groups = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of channels) seen.set(c.group, (seen.get(c.group) || 0) + 1);
    return [ALL, FAV, RECENT, ...seen.keys()];
  }, [channels]);

  const favSet = useMemo(() => new Set(favs), [favs]);
  const shown = useMemo(() => {
    let arr: Channel[];
    if (group === FAV) arr = channels.filter((c) => favSet.has(c.url));
    else if (group === RECENT) arr = recent.map((u) => channels.find((c) => c.url === u)).filter(Boolean) as Channel[];
    else if (group === ALL) arr = channels;
    else arr = channels.filter((c) => c.group === group);
    const s = q.trim().toLocaleLowerCase('tr');
    if (s) arr = arr.filter((c) => c.name.toLocaleLowerCase('tr').includes(s));
    return arr;
  }, [channels, group, q, favSet, recent]);

  const toggleFav = (c: Channel) => setFavs((x) => (x.includes(c.url) ? x.filter((u) => u !== c.url) : [c.url, ...x]));
  const play = (c: Channel) => {
    setPlaying(c);
    setRecent((x) => [c.url, ...x.filter((u) => u !== c.url)].slice(0, 30));
  };

  const savePlaylist = async (p: Playlist) => {
    const next = [...lists.filter((l) => l.id !== p.id), p];
    setLists(next); await writeJSON('playlists.json', next);
    const old = f(`pl_${p.id}.m3u`); if (old.exists) try { old.delete(); } catch {}
    setScreen('list');
    if (activeId === p.id) load(p, true); else setActiveId(p.id);
  };
  const removePlaylist = (p: Playlist) => {
    Alert.alert('Listeyi sil', `"${p.name}" silinsin mi?`, [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil', style: 'destructive', onPress: async () => {
          const next = lists.filter((l) => l.id !== p.id);
          setLists(next); await writeJSON('playlists.json', next);
          const old = f(`pl_${p.id}.m3u`); if (old.exists) try { old.delete(); } catch {}
          if (activeId === p.id) { setChannels([]); setActiveId(next[0]?.id || null); }
          if (!next.length) setScreen('add');
        },
      },
    ]);
  };

  if (!ready) return <View style={[st.fill, st.center]}><ActivityIndicator color={C.acc} size="large" /></View>;

  if (playing) {
    const list = shown.length ? shown : channels;
    return (
      <Player
        key={playing.url} ch={playing} list={list} isFav={favSet.has(playing.url)}
        onFav={() => toggleFav(playing)} onPick={play} onClose={() => setPlaying(null)}
      />
    );
  }

  if (screen === 'add') return <AddList onSave={savePlaylist} onCancel={lists.length ? () => setScreen('list') : undefined} />;

  if (screen === 'manage') {
    return (
      <SafeAreaView style={st.fill}>
        <Header title="Listelerim" left="‹" onLeft={() => setScreen('list')} />
        <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
          {lists.map((l) => (
            <View key={l.id} style={[st.card, { flexDirection: 'row', alignItems: 'center' }]}>
              <Pressable style={{ flex: 1 }} onPress={() => { setActiveId(l.id); setScreen('list'); }}>
                <Text style={st.h2}>{l.id === activeId ? '● ' : ''}{l.name}</Text>
                <Text style={st.dim} numberOfLines={1}>{l.kind === 'xtream' ? `Xtream · ${l.server}` : l.url}</Text>
              </Pressable>
              <Pressable onPress={() => removePlaylist(l)} hitSlop={10}><Text style={{ color: C.acc, fontSize: 15 }}>Sil</Text></Pressable>
            </View>
          ))}
          <Btn label="+ Yeni liste ekle" onPress={() => setScreen('add')} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={st.fill}>
      <Header
        title={active?.name || 'IPTV'} sub={channels.length ? `${channels.length} kanal` : undefined}
        left="☰" onLeft={() => setScreen('manage')}
        right="⟳" onRight={() => active && load(active, true)}
      />
      <View style={st.search}>
        <TextInput
          value={q} onChangeText={setQ} placeholder="Kanal ara…" placeholderTextColor={C.dim}
          style={st.searchInput} returnKeyType="search" autoCorrect={false}
        />
        {!!q && <Pressable onPress={() => setQ('')} hitSlop={10}><Text style={st.dim}>✕</Text></Pressable>}
      </View>
      <FlatList
        horizontal data={groups} keyExtractor={(g) => g} showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 12, gap: 8, paddingBottom: 10 }}
        renderItem={({ item }) => (
          <Pressable onPress={() => setGroup(item)} style={[st.chip, item === group && st.chipOn]}>
            <Text style={[st.chipTxt, item === group && { color: '#fff' }]} numberOfLines={1}>{item}</Text>
          </Pressable>
        )}
      />
      {loading ? (
        <View style={[st.fill, st.center]}><ActivityIndicator color={C.acc} size="large" /><Text style={[st.dim, { marginTop: 12 }]}>Liste indiriliyor…</Text></View>
      ) : err ? (
        <View style={[st.fill, st.center, { padding: 24 }]}>
          <Text style={[st.h2, { textAlign: 'center' }]}>Liste açılamadı</Text>
          <Text style={[st.dim, { textAlign: 'center', marginVertical: 10 }]}>{err}</Text>
          {!!active && <Text selectable style={[st.dimSm, { textAlign: 'center', marginBottom: 12 }]} numberOfLines={3}>Denenen adres: {active.kind === 'xtream' ? active.server : active.url}</Text>}
          <Btn label="Tekrar dene" onPress={() => active && load(active, true)} />
        </View>
      ) : (
        <FlatList
          data={shown} keyExtractor={(c) => c.id}
          initialNumToRender={20} maxToRenderPerBatch={30} windowSize={11}
          getItemLayout={(_, i) => ({ length: 64, offset: 64 * i, index: i })}
          ListEmptyComponent={<Text style={[st.dim, { textAlign: 'center', marginTop: 40 }]}>
            {group === FAV ? 'Henüz favori yok. Kanalın yanındaki ☆ işaretine bas.' : 'Kanal bulunamadı.'}
          </Text>}
          renderItem={({ item }) => (
            <Row ch={item} fav={favSet.has(item.url)} onPress={() => play(item)} onFav={() => toggleFav(item)} />
          )}
        />
      )}
    </SafeAreaView>
  );
}

const Row = React.memo(function Row({ ch, fav, onPress, onFav }: { ch: Channel; fav: boolean; onPress: () => void; onFav: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.row, pressed && { backgroundColor: C.card }]}>
      <Logo uri={ch.logo} name={ch.name} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={st.rowTxt} numberOfLines={1}>{ch.name}</Text>
        <Text style={st.dimSm} numberOfLines={1}>{ch.group}</Text>
      </View>
      <Pressable onPress={onFav} hitSlop={12} style={{ padding: 8 }}>
        <Text style={{ fontSize: 22, color: fav ? '#f5b301' : C.dim }}>{fav ? '★' : '☆'}</Text>
      </Pressable>
    </Pressable>
  );
});

function Logo({ uri, name, size = 44 }: { uri?: string; name: string; size?: number }) {
  const [bad, setBad] = useState(false);
  const box = { width: size, height: size, borderRadius: 8, backgroundColor: '#222733' };
  if (!uri || bad) {
    return <View style={[box, st.center]}><Text style={{ color: C.dim, fontWeight: '700', fontSize: size * 0.38 }}>{name.slice(0, 2).toUpperCase()}</Text></View>;
  }
  return <Image source={{ uri }} style={box} contentFit="contain" cachePolicy="disk" onError={() => setBad(true)} recyclingKey={uri} />;
}

// ---------- oynatıcı ----------
function Player({ ch, list, isFav, onFav, onPick, onClose }: {
  ch: Channel; list: Channel[]; isFav: boolean; onFav: () => void; onPick: (c: Channel) => void; onClose: () => void;
}) {
  useKeepAwake();
  const src = useMemo(() => {
    const headers: Record<string, string> = { 'User-Agent': ch.ua || UA };
    if (ch.ref) headers.Referer = ch.ref;
    const hls = /\.m3u8(\?|$)/i.test(ch.url);
    return { uri: ch.url, headers, ...(hls ? { contentType: 'hls' as const } : {}) };
  }, [ch]);
  const player = useVideoPlayer(src, (p) => { p.play(); });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status });
  // açılmazsa bir kez http/https değiştirip dene
  const altTried = useRef(false);
  useEffect(() => {
    if (status !== 'error' || altTried.current || !/^https?:/i.test(ch.url)) return;
    altTried.current = true;
    const alt = /^https:/i.test(ch.url) ? ch.url.replace(/^https:/i, 'http:') : ch.url.replace(/^http:/i, 'https:');
    player.replace({ ...src, uri: alt }); player.play();
  }, [status]); // eslint-disable-line

  useEffect(() => {
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  const idx = list.findIndex((c) => c.url === ch.url);
  const go = (d: number) => { if (!list.length) return; const n = list[(idx + d + list.length) % list.length]; onPick(n); };
  const listRef = useRef<FlatList<Channel>>(null);

  return (
    <SafeAreaView style={st.fill} edges={['top', 'left', 'right']}>
      <View style={{ backgroundColor: '#000' }}>
        <VideoView
          key={ch.url} player={player} style={{ width: '100%', aspectRatio: 16 / 9 }}
          nativeControls contentFit="contain" fullscreenOptions={{ enable: true }}
        />
        {status === 'loading' && <View style={[StyleSheet.absoluteFill, st.center]} pointerEvents="none"><ActivityIndicator color="#fff" size="large" /></View>}
        {status === 'error' && altTried.current && (
          <View style={[StyleSheet.absoluteFill, st.center, { backgroundColor: '#000c', padding: 20 }]}>
            <Text style={[st.h2, { textAlign: 'center' }]}>Bu kanal açılamadı</Text>
            <Text style={[st.dimSm, { textAlign: 'center', marginTop: 6 }]} numberOfLines={3}>{error?.message || 'Yayın şu an kapalı olabilir.'}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Btn label="Tekrar dene" onPress={() => { player.replace(src); player.play(); }} />
              <Btn label="Sonraki ›" onPress={() => go(1)} ghost />
            </View>
          </View>
        )}
      </View>
      <View style={[st.row, { height: 72, borderBottomWidth: 1, borderColor: C.line }]}>
        <Pressable onPress={onClose} hitSlop={10} style={{ paddingRight: 12 }}><Text style={{ color: C.text, fontSize: 28 }}>‹</Text></Pressable>
        <Logo uri={ch.logo} name={ch.name} size={40} />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={st.h2} numberOfLines={1}>{ch.name}</Text>
          <Text style={st.dimSm} numberOfLines={1}>{ch.group}</Text>
        </View>
        <Pressable onPress={() => go(-1)} hitSlop={8} style={st.navBtn}><Text style={st.navTxt}>‹</Text></Pressable>
        <Pressable onPress={() => go(1)} hitSlop={8} style={st.navBtn}><Text style={st.navTxt}>›</Text></Pressable>
        <Pressable onPress={onFav} hitSlop={10} style={{ paddingLeft: 6 }}><Text style={{ fontSize: 24, color: isFav ? '#f5b301' : C.dim }}>{isFav ? '★' : '☆'}</Text></Pressable>
      </View>
      <FlatList
        ref={listRef} data={list} keyExtractor={(c) => c.id}
        getItemLayout={(_, i) => ({ length: 64, offset: 64 * i, index: i })}
        initialScrollIndex={idx > 2 ? idx - 2 : 0}
        renderItem={({ item }) => (
          <Pressable onPress={() => onPick(item)} style={[st.row, item.url === ch.url && { backgroundColor: '#1d2433' }]}>
            <Logo uri={item.logo} name={item.name} />
            <Text style={[st.rowTxt, { flex: 1, marginLeft: 12 }, item.url === ch.url && { color: '#fff', fontWeight: '700' }]} numberOfLines={1}>{item.name}</Text>
            {item.url === ch.url && <Text style={{ color: C.acc, fontWeight: '700' }}>● CANLI</Text>}
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

// ---------- liste ekleme ----------
function AddList({ onSave, onCancel }: { onSave: (p: Playlist) => void; onCancel?: () => void }) {
  const [kind, setKind] = useState<'m3u' | 'xtream'>('m3u');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [server, setServer] = useState('');
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');

  const save = () => {
    const id = Date.now().toString(36);
    if (kind === 'm3u') {
      let u = url.replace(/[\s\u200b-\u200f\u00a0]+/g, '').replace(/^(https?:\/\/)?/i, (m) => m.toLowerCase() || 'http://');
      if (!/^https?:\/\/[^/]+\.[^/]+/i.test(u)) return Alert.alert('Link hatalı', 'Geçerli bir M3U linki gir.');
      onSave({ id, kind, url: u, name: name.trim() || 'Listem' });
    } else {
      if (!server.trim() || !user.trim() || !pass.trim()) return Alert.alert('Eksik bilgi', 'Sunucu, kullanıcı adı ve şifreyi gir.');
      onSave({ id, kind, server: server.trim(), user: user.trim(), pass: pass.trim(), url: xtreamUrl(server, user, pass), name: name.trim() || 'Xtream' });
    }
  };

  return (
    <SafeAreaView style={st.fill}>
      <Header title="Liste ekle" left={onCancel ? '‹' : undefined} onLeft={onCancel} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Text style={st.dim}>IPTV sağlayıcından aldığın M3U linkini ya da Xtream bilgilerini gir.</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['m3u', 'xtream'] as const).map((k) => (
            <Pressable key={k} onPress={() => setKind(k)} style={[st.chip, { flex: 1, alignItems: 'center', paddingVertical: 12 }, kind === k && st.chipOn]}>
              <Text style={[st.chipTxt, kind === k && { color: '#fff' }]}>{k === 'm3u' ? 'M3U linki' : 'Xtream Codes'}</Text>
            </Pressable>
          ))}
        </View>
        <Field label="Liste adı (isteğe bağlı)" value={name} onChangeText={setName} placeholder="Örn. Evdeki liste" />
        {kind === 'm3u' ? (
          <Field label="M3U linki" value={url} onChangeText={setUrl} placeholder="http://…/liste.m3u" keyboardType="url" />
        ) : (
          <>
            <Field label="Sunucu adresi" value={server} onChangeText={setServer} placeholder="http://sunucu.com:8080" keyboardType="url" />
            <Field label="Kullanıcı adı" value={user} onChangeText={setUser} />
            <Field label="Şifre" value={pass} onChangeText={setPass} secureTextEntry />
          </>
        )}
        <Btn label="Kaydet ve aç" onPress={save} />
        <View style={{ height: 1, backgroundColor: C.line, marginVertical: 8 }} />
        <Text style={st.dim}>Listen yoksa: kanalların herkese açık yayınlarından oluşan ücretsiz Türkçe liste (iptv-org).</Text>
        <Btn label="Ücretsiz Türkçe kanalları ekle" ghost onPress={() => onSave({ id: Date.now().toString(36), kind: 'm3u', url: FREE_TR, name: 'Ücretsiz Türkçe' })} />
      </ScrollView>
    </SafeAreaView>
  );
}

// ---------- küçük parçalar ----------
function Field({ label, ...p }: { label: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <View>
      <Text style={[st.dimSm, { marginBottom: 6 }]}>{label}</Text>
      <TextInput {...p} autoCapitalize="none" autoCorrect={false} placeholderTextColor="#5d6573" style={st.input} />
    </View>
  );
}
function Btn({ label, onPress, ghost }: { label: string; onPress: () => void; ghost?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.btn, ghost && { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.dim }, pressed && { opacity: 0.7 }]}>
      <Text style={st.btnTxt}>{label}</Text>
    </Pressable>
  );
}
function Header({ title, sub, left, onLeft, right, onRight }: { title: string; sub?: string; left?: string; onLeft?: () => void; right?: string; onRight?: () => void }) {
  return (
    <View style={st.header}>
      {left ? <Pressable onPress={onLeft} hitSlop={12} style={st.hBtn}><Text style={st.hIcon}>{left}</Text></Pressable> : <View style={st.hBtn} />}
      <View style={{ flex: 1, alignItems: 'center' }}>
        <Text style={st.h1} numberOfLines={1}>{title}</Text>
        {!!sub && <Text style={st.dimSm}>{sub}</Text>}
      </View>
      {right ? <Pressable onPress={onRight} hitSlop={12} style={st.hBtn}><Text style={st.hIcon}>{right}</Text></Pressable> : <View style={st.hBtn} />}
    </View>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10 },
  hBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hIcon: { color: C.text, fontSize: 24 },
  h1: { color: C.text, fontSize: 19, fontWeight: '700' },
  h2: { color: C.text, fontSize: 16, fontWeight: '600' },
  dim: { color: C.dim, fontSize: 14 },
  dimSm: { color: C.dim, fontSize: 12 },
  search: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, marginBottom: 10, paddingHorizontal: 14, backgroundColor: C.card, borderRadius: 12, height: 46 },
  searchInput: { flex: 1, color: C.text, fontSize: 16 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: C.card, maxWidth: 220 },
  chipOn: { backgroundColor: C.acc },
  chipTxt: { color: C.dim, fontSize: 14, fontWeight: '600' },
  row: { height: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  rowTxt: { color: C.text, fontSize: 16 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, gap: 4 },
  input: { backgroundColor: C.card, color: C.text, borderRadius: 10, paddingHorizontal: 14, height: 48, fontSize: 16, borderWidth: 1, borderColor: C.line },
  btn: { backgroundColor: C.acc, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 18, alignItems: 'center' },
  btnTxt: { color: '#fff', fontSize: 16, fontWeight: '700' },
  navBtn: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: C.card, marginLeft: 6 },
  navTxt: { color: C.text, fontSize: 26, fontWeight: '600', marginTop: -3 },
});
