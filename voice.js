// Sesli sohbet: iki oyuncu arasında doğrudan WebRTC ses bağlantısı.
// Sinyalleşme (teklif/cevap ve ağ adayları) masanın veritabanı düğümü üzerinden yapılır.
export function createVoice({ net, base, side, iceServers, audio, onStatus }) {
  const other = side === 'w' ? 'b' : 'w';
  let stream = null, pc = null, sid = null, otherInfo = null, pairKey = null, muted = false;
  let subs = [];
  const status = (s) => onStatus && onStatus(s, { on: !!stream, muted });
  const rid = () => Math.random().toString(36).slice(2, 10);

  const offOther = net.onValue(`${base}/peer/${other}`, (v) => {
    otherInfo = v;
    if (!stream) { status(v && v.ready ? 'Rakip sesi açtı. Sen de aç.' : ''); return; }
    if (v && v.ready) connect();
    else { closePc(); status('Rakip sesini kapattı.'); }
  });

  function closePc() {
    subs.forEach((u) => { try { u(); } catch {} });
    subs = [];
    if (pc) { try { pc.close(); } catch {} }
    pc = null; pairKey = null;
  }

  async function connect() {
    const key = side === 'w' ? `${sid}_${otherInfo.sid}` : `${otherInfo.sid}_${sid}`;
    if (key === pairKey) return;
    closePc();
    pairKey = key;
    status('Ses bağlanıyor…');
    pc = new RTCPeerConnection({ iceServers });
    const myPc = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0];
      audio.play().catch(() => status('Sesi duymak için ekrana bir kez dokun.'));
    };
    pc.onicecandidate = (e) => { if (e.candidate && pc === myPc) net.push(`${base}/ice/${key}/${side}`, e.candidate.toJSON()); };
    pc.onconnectionstatechange = () => {
      if (pc !== myPc) return;
      const s = pc.connectionState;
      if (s === 'connected') status(muted ? 'Sesli sohbet açık (mikrofonun kapalı)' : 'Sesli sohbet açık');
      else if (s === 'failed') status('Ses bağlantısı kurulamadı. Ağınız doğrudan bağlantıya izin vermiyor olabilir.');
      else if (s === 'disconnected') status('Ses bağlantısı koptu, yeniden deneniyor…');
    };
    const queued = [];
    let remoteSet = false;
    const addIce = async (c) => { try { await myPc.addIceCandidate(c); } catch {} };
    subs.push(net.onChildAdded(`${base}/ice/${key}/${other}`, (_k, c) => { if (remoteSet) addIce(c); else queued.push(c); }));
    const setRemote = async (d) => {
      await myPc.setRemoteDescription({ type: d.type, sdp: d.sdp });
      remoteSet = true;
      while (queued.length) await addIce(queued.shift());
    };
    subs.push(net.onValue(`${base}/desc/${other}`, async (d) => {
      if (!d || d.key !== key || pc !== myPc) return;
      try {
        if (side === 'b' && d.type === 'offer' && !remoteSet) {
          await setRemote(d);
          const ans = await myPc.createAnswer();
          await myPc.setLocalDescription(ans);
          await net.set(`${base}/desc/b`, { key, type: 'answer', sdp: ans.sdp });
        } else if (side === 'w' && d.type === 'answer' && !remoteSet) {
          await setRemote(d);
        }
      } catch (e) { status('Ses bağlantısı kurulamadı.'); }
    }));
    if (side === 'w') {
      const offer = await myPc.createOffer();
      await myPc.setLocalDescription(offer);
      await net.set(`${base}/desc/w`, { key, type: 'offer', sdp: offer.sdp });
    }
  }

  return {
    async enable() {
      if (stream) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      } catch (e) {
        status('Mikrofon izni verilmedi. Tarayıcı ayarlarından mikrofona izin ver.');
        return false;
      }
      muted = false;
      sid = rid();
      audio.muted = false;
      audio.play().catch(() => {}); // iOS: dokunuşla ses çalmaya izin al
      await net.set(`${base}/peer/${side}`, { ready: true, sid, at: Date.now() });
      if (otherInfo && otherInfo.ready) connect();
      else status('Mikrofon açık. Rakibin sesi açmasını bekliyorsun.');
      return true;
    },
    async disable() {
      closePc();
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      audio.srcObject = null;
      await net.set(`${base}/peer/${side}`, null);
      status(otherInfo && otherInfo.ready ? 'Rakip sesi açık. Konuşmak için sesini aç.' : '');
    },
    toggleMute() {
      if (!stream) return;
      muted = !muted;
      stream.getAudioTracks().forEach((t) => (t.enabled = !muted));
      status(muted ? 'Mikrofonun kapalı' : pc && pc.connectionState === 'connected' ? 'Sesli sohbet açık' : 'Mikrofon açık');
    },
    get on() { return !!stream; },
    get muted() { return muted; },
    destroy() { offOther(); closePc(); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; net.set(`${base}/peer/${side}`, null); },
  };
}
