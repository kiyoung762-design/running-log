/* 런기록 — 달리기 기록 앱
   달리는 동안 지도에 현재 위치와 경로를 실시간으로 그리고,
   1km 마다 음성으로 거리·시간·평균 페이스를 알려 준다. */
'use strict';
(function () {

  /* ── 설정값 ─────────────────────────────────────────────── */
  const KAKAO_KEY = '560058eeac56bf51018986bbd66d431c';
  const LS_RUNS = 'runlog.runs.v1';
  const LS_ACTIVE = 'runlog.active.v1';
  const LS_SET = 'runlog.settings.v1';
  const DEFAULT_CENTER = { lat: 35.1547, lng: 126.8530 };   // 첫 지도 자리(광주)
  const ACC_MAX = 45;      // m — 이보다 부정확한 위치는 경로에 넣지 않는다
  const SEG_MIN = 1.6;     // m — 이보다 짧은 움직임은 GPS 흔들림으로 본다
  const SPEED_MAX = 9.5;   // m/s (34 km/h) — 넘으면 순간이동으로 본다

  const $ = (s) => document.querySelector(s);

  /* ── 상태 ───────────────────────────────────────────────── */
  const S = {
    status: 'idle',      // idle | running | paused
    start: 0,            // 경과 시간 기준점 (elapsed = now - start)
    startWall: 0,        // 실제 출발 시각 (기록에 저장)
    resumeAt: 0,
    movingMs: 0,
    elapsedFrozen: null,
    dist: 0,
    pts: [],             // [lat, lng, t(ms from start)]
    kmDone: 0,
    goal: 0,             // 목표 거리(km), 0이면 자유 달리기
    halfDone: false,
    goalDone: false,
    accuracy: null,
    haveFix: false,
    watchId: null,
    timer: null,
    wake: null,
    wakeOk: null,
    follow: true,
    setting: { voice: true, vib: true, goal: 0 }
  };

  /* ── 작은 도구들 ───────────────────────────────────────── */
  const SVG = {
    play: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.4.6 1.3 0 1.7l-9 6.8c-.7.5-1.7 0-1.7-.9z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="7" y="5" width="3.6" height="14" rx="1.3"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.3"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6.5" y="6.5" width="11" height="11" rx="2.4"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>'
  };

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2200);
  }

  function haversine(a, b) {   // [lat, lng] 두 점 사이 거리(m)
    const R = 6371008.8, toRad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toRad, dLng = (b[1] - a[1]) * toRad;
    const la1 = a[0] * toRad, la2 = b[0] * toRad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function fmtDist(m) { return (m / 1000).toFixed(2); }

  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
  }

  function fmtPace(sec) {
    if (!isFinite(sec) || sec <= 0 || sec > 1800) return '—';
    let m = Math.floor(sec / 60), s = Math.round(sec % 60);
    if (s === 60) { m += 1; s = 0; }
    return `${m}'${String(s).padStart(2, '0')}"`;
  }

  function fmtDate(ts) {
    const d = new Date(ts);
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${w}) ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function movingNow() {
    return S.movingMs + (S.status === 'running' ? Date.now() - S.resumeAt : 0);
  }
  function avgPaceSec() {
    const km = S.dist / 1000;
    if (km < 0.05) return null;
    return (movingNow() / 1000) / km;
  }
  function currentPaceSec() {
    const p = S.pts;
    if (p.length < 2) return null;
    const tEnd = p[p.length - 1][2];
    let i = p.length - 1, d = 0;
    while (i > 0 && tEnd - p[i - 1][2] <= 30000) { d += haversine(p[i - 1], p[i]); i--; }
    const dt = (tEnd - p[i][2]) / 1000;
    if (dt < 8 || d < 5) return null;
    return dt / (d / 1000);
  }

  /* ── 저장 ───────────────────────────────────────────────── */
  function getRuns() {
    try {
      const list = JSON.parse(localStorage.getItem(LS_RUNS) || '[]');
      return Array.isArray(list) ? list.sort((a, b) => b.start - a.start) : [];
    } catch (e) { return []; }
  }
  function setRuns(list) {
    try { localStorage.setItem(LS_RUNS, JSON.stringify(list)); } catch (e) { toast('저장 공간이 부족해요'); }
  }
  function loadSetting() {
    try {
      const v = JSON.parse(localStorage.getItem(LS_SET) || '{}');
      if (typeof v.voice === 'boolean') S.setting.voice = v.voice;
      if (typeof v.vib === 'boolean') S.setting.vib = v.vib;
      if (typeof v.goal === 'number' && v.goal >= 0) S.setting.goal = v.goal;
      S.goal = S.setting.goal;
    } catch (e) { }
  }
  function saveSetting() {
    try { localStorage.setItem(LS_SET, JSON.stringify(S.setting)); } catch (e) { }
  }
  function saveActive() {
    try {
      if (S.status === 'idle') { localStorage.removeItem(LS_ACTIVE); return; }
      localStorage.setItem(LS_ACTIVE, JSON.stringify({
        start: S.start, dist: S.dist, movingMs: movingNow(), kmDone: S.kmDone,
        goal: S.goal, halfDone: S.halfDone, goalDone: S.goalDone,
        pts: S.pts, savedAt: Date.now()
      }));
    } catch (e) { }
  }
  function clearActive() {
    try { localStorage.removeItem(LS_ACTIVE); } catch (e) { }
  }
  function loadActive() {
    try {
      const a = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
      if (!a || !a.start) return null;
      if (Date.now() - a.start > 12 * 3600 * 1000) { clearActive(); return null; }
      if (!(a.pts && a.pts.length > 2) && !(a.dist > 30)) { clearActive(); return null; }
      return a;
    } catch (e) { return null; }
  }

  /* ── 음성 안내 ──────────────────────────────────────────── */
  const TTS = { list: [], voice: null, ready: false };

  function ttsOk() {
    return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
  }
  function vName(v) { return `${(v && v.name) || ''} ${(v && v.voiceURI) || ''}`.trim().toLowerCase(); }
  function vScore(v) {
    if (!v) return -1;
    const lang = String(v.lang || '').replace('_', '-').toLowerCase();
    if (!/^ko(-|$)/.test(lang)) return -1;
    const n = vName(v);
    let s = 20;
    if (/google/.test(n)) s += 60;                                   // 안드로이드 크롬 고품질 한국어
    if (/yuna|유나/.test(n)) s += 25;                                 // iOS
    if (/samsung|삼성/.test(n)) s += 12;
    if (/natural|neural|premium|enhanced|wavenet|studio|hd/.test(n)) s += 30;
    if (/espeak|pico|robot|기계/.test(n)) s -= 30;
    if (lang === 'ko-kr') s += 6;
    if (!v.localService) s += 2;
    return s;
  }
  function refreshVoices() {
    if (!ttsOk()) return;
    try {
      const all = window.speechSynthesis.getVoices() || [];
      const list = all.map((v, i) => ({ v, i, s: vScore(v) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => (b.s - a.s) || (a.i - b.i))
        .map((x) => x.v);
      if (list.length) { TTS.list = list; TTS.voice = list[0]; TTS.ready = true; }
    } catch (e) { }
  }
  function speak(text) {
    if (!S.setting.voice || !ttsOk() || !text) return;
    try { window.speechSynthesis.cancel(); } catch (e) { }
    if (!TTS.voice) refreshVoices();
    const v = TTS.voice;
    const u = new SpeechSynthesisUtterance(text);
    if (v) u.voice = v;
    u.lang = (v && v.lang) || 'ko-KR';
    u.rate = /google/.test(vName(v)) ? 0.98 : 0.95;   // 네비처럼 차분하게
    u.pitch = 1;
    u.volume = 1;
    try { window.speechSynthesis.speak(u); } catch (e) { }
  }
  function vibrate(pattern) {
    if (!S.setting.vib) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { }
  }
  function spokenTime(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    if (h) return m ? `${h}시간 ${m}분` : `${h}시간`;
    return ss ? `${m}분 ${ss}초` : `${m}분`;
  }
  function spokenPace(sec) {
    let m = Math.floor(sec / 60), s = Math.round(sec % 60);
    if (s === 60) { m += 1; s = 0; }
    return s ? `${m}분 ${s}초` : `${m}분`;
  }

  function announce(ev, km) {
    if (ev.goal) vibrate([150, 90, 150, 90, 320]);
    else if (ev.half) vibrate([220, 110, 220]);
    else vibrate([130, 90, 130]);

    const pace = avgPaceSec();
    const parts = [];
    if (ev.half) parts.push(`절반 왔어요! ${kmText(S.goal / 2)}킬로미터`);
    if (ev.km) parts.push(`${km}킬로미터 지났어요`);
    if (ev.goal) parts.push(`목표 ${kmText(S.goal)}킬로미터 달성! 수고하셨어요`);
    if (!parts.length) return;
    let text = parts.join('. ') + '. ' + spokenTime(movingNow());
    text += pace ? `, 평균 페이스 ${spokenPace(pace)}예요.` : '.';
    speak(text);
  }

  function kmText(n) {
    const r = Math.round(n * 10) / 10;
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  }

  /* ── 지도 ───────────────────────────────────────────────── */
  const M = { ok: false, loading: null, map: null, poly: null, casing: null, me: null, dragging: false };

  function ensureKakao() {
    if (window.kakao && window.kakao.maps) return Promise.resolve(true);
    if (M.loading) return M.loading;
    M.loading = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(KAKAO_KEY) + '&autoload=false';
      s.onload = () => {
        try { window.kakao.maps.load(() => resolve(true)); }
        catch (e) { resolve(false); }
      };
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
      setTimeout(() => resolve(!!(window.kakao && window.kakao.maps)), 9000);
    });
    return M.loading;
  }

  function meOverlayContent() {
    const el = document.createElement('div');
    el.className = 'me';
    el.innerHTML = '<div class="halo"></div><div class="core"></div>';
    return el;
  }

  async function initMap() {
    const ok = await ensureKakao();
    if (!ok || !window.kakao || !window.kakao.maps) {
      $('#mapFallback').hidden = false;
      M.ok = false;
      return;
    }
    M.ok = true;
    $('#mapFallback').hidden = true;

    const center = lastKnownCenter();
    M.map = new kakao.maps.Map($('#map'), {
      center: new kakao.maps.LatLng(center.lat, center.lng),
      level: 16
    });
    M.map.setZoomable(false);   // 달리는 동안 손가락으로 확대·축소되지 않게

    M.casing = new kakao.maps.Polyline({
      map: M.map, path: [], strokeWeight: 10, strokeColor: '#ffffff',
      strokeOpacity: 0.95, strokeStyle: 'solid'
    });
    M.poly = new kakao.maps.Polyline({
      map: M.map, path: [], strokeWeight: 6, strokeColor: '#ff4d14',
      strokeOpacity: 1, strokeStyle: 'round', strokeLineCap: 'round'
    });
    M.me = new kakao.maps.CustomOverlay({
      map: M.map, position: new kakao.maps.LatLng(center.lat, center.lng),
      content: meOverlayContent(), yAnchor: 0.5, xAnchor: 0.5, zIndex: 5
    });

    kakao.maps.event.addListener(M.map, 'dragstart', () => {
      M.dragging = true;
      setFollow(false);
    });
  }

  function lastKnownCenter() {
    const runs = getRuns();
    for (let i = 0; i < runs.length; i++) {
      const p = runs[i].pts;
      if (p && p.length) return { lat: p[0][0], lng: p[0][1] };
    }
    return DEFAULT_CENTER;
  }

  function setFollow(on) {
    S.follow = on;
    $('#recenter').classList.toggle('off', !on);
  }

  function moveMe(lat, lng, follow) {
    if (!M.ok || !M.me) return;
    const pos = new kakao.maps.LatLng(lat, lng);
    M.me.setPosition(pos);
    if (follow && S.follow) M.map.setCenter(pos);
  }

  function drawPath() {
    if (!M.ok || !M.poly) return;
    const path = S.pts.map((p) => new kakao.maps.LatLng(p[0], p[1]));
    M.poly.setPath(path);
    M.casing.setPath(path);
  }

  /* ── 위치 추적 ──────────────────────────────────────────── */
  function startWatch() {
    if (!('geolocation' in navigator)) {
      showModal({
        title: '위치를 쓸 수 없는 브라우저예요',
        body: '크롬이나 사파리에서 열어 주세요.',
        buttons: [{ label: '확인', cls: 'btn-soft', onClick: closeModal }]
      });
      return;
    }
    if (S.watchId !== null) return;
    S.watchId = navigator.geolocation.watchPosition(onFix, onFixError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000
    });
  }
  function stopWatch() {
    if (S.watchId !== null) {
      try { navigator.geolocation.clearWatch(S.watchId); } catch (e) { }
      S.watchId = null;
    }
  }

  function onFix(pos) {
    const c = pos.coords;
    const acc = c.accuracy == null ? 99 : c.accuracy;
    S.accuracy = acc;
    const first = !S.haveFix;
    S.haveFix = true;
    $('#accChip').hidden = acc <= 30;
    updateWakeHint();

    if (S.status !== 'running') { moveMe(c.latitude, c.longitude, first); return; }

    const now = Date.now();
    const t = now - S.start;
    const pt = [c.latitude, c.longitude, t];

    if (acc > ACC_MAX) { moveMe(c.latitude, c.longitude, first); return; }   // 위치가 엉뚱함

    const last = S.pts.length ? S.pts[S.pts.length - 1] : null;
    if (!last) {
      S.pts.push(pt); moveMe(c.latitude, c.longitude, true); drawPath();
      saveActive(); renderNumbers();
      return;
    }

    const seg = haversine(last, pt);
    const dt = (t - last[2]) / 1000;
    if (dt <= 0) return;

    if (seg > Math.max(SPEED_MAX * dt + 25, 70)) {          // 순간이동: 거리에 넣지 않는다
      moveMe(c.latitude, c.longitude, first);
      return;
    }
    if (seg < SEG_MIN && dt < 6) {                          // GPS 흔들림
      moveMe(c.latitude, c.longitude, first);
      return;
    }

    S.dist += seg;
    S.pts.push(pt);
    moveMe(c.latitude, c.longitude, true);
    drawPath();
    renderNumbers();
    saveActive();

    const km = Math.floor(S.dist / 1000);
    const ev = {};
    if (km > S.kmDone) { S.kmDone = km; if (km > 0) ev.km = true; }
    if (S.goal > 0) {
      if (!S.halfDone && S.dist >= S.goal * 500) { S.halfDone = true; if (S.goal >= 1) ev.half = true; }
      if (!S.goalDone && S.dist >= S.goal * 1000) { S.goalDone = true; ev.goal = true; }
    }
    if (ev.km || ev.half || ev.goal) announce(ev, km);
  }

  function onFixError(err) {
    if (err && err.code === 1) {          // 권한 거부
      stopWatch();
      if (S.status !== 'idle') pauseRun(true);
      showModal({
        title: '위치 권한을 허용해 주세요',
        body: '브라우저 주소창 옆 자물쇠(또는 ⓘ) → 위치 → 허용으로 바꾸면 기록할 수 있어요.',
        buttons: [{ label: '확인', cls: 'btn-soft', onClick: closeModal }]
      });
      return;
    }
    if (!S.haveFix) {
      $('#statusText').textContent = '위치 잡는 중';
    }
  }

  /* ── 화면 꺼짐 대응 ─────────────────────────────────────── */
  async function acquireWake() {
    if (!('wakeLock' in navigator)) { S.wakeOk = false; updateWakeHint(); return; }
    try {
      S.wake = await navigator.wakeLock.request('screen');
      S.wakeOk = true;
      S.wake.addEventListener('release', () => { S.wake = null; });
    } catch (e) {
      S.wakeOk = false;
    }
    updateWakeHint();
  }
  function releaseWake() {
    try { if (S.wake) S.wake.release(); } catch (e) { }
    S.wake = null;
  }
  function updateWakeHint() {
    const h = $('#hint');
    if (S.status === 'idle') {
      h.hidden = false;
      h.textContent = '시작하면 화면이 꺼지지 않게 유지합니다. 1km마다 음성으로 알려 드려요.';
      return;
    }
    if (S.wakeOk === false) {
      h.hidden = false;
      h.textContent = '화면을 끄면 위치 기록이 멈출 수 있어요. 화면을 켜 두세요.';
    } else {
      h.hidden = false;
      h.textContent = '화면 켜짐 유지 중 · 1km마다 음성 안내';
    }
  }

  /* ── 시작 · 일시정지 · 종료 ─────────────────────────────── */
  function resetRun() {
    S.status = 'idle'; S.start = 0; S.startWall = 0; S.resumeAt = 0; S.movingMs = 0;
    S.dist = 0; S.pts = []; S.kmDone = 0; S.accuracy = null;
    S.elapsedFrozen = null; S.halfDone = false; S.goalDone = false;
    if (M.ok && M.poly) { M.poly.setPath([]); M.casing.setPath([]); }
    setFollow(true);
  }

  function startRun() {
    resetRun();
    S.status = 'running';
    S.start = Date.now();
    S.startWall = S.start;
    S.resumeAt = S.start;
    startWatch();
    acquireWake();
    renderControls();
    renderNumbers();
    tickLoop(true);
    setStatusChip();
    setTimeout(() => { if (S.status === 'running' && !S.haveFix) $('#statusText').textContent = '위치 잡는 중'; }, 400);
    speak(S.goal > 0 ? `목표 ${kmText(S.goal)}킬로미터, 기록을 시작합니다.` : '기록을 시작합니다.');
  }

  function pauseRun(silent) {
    if (S.status !== 'running') return;
    S.movingMs += Date.now() - S.resumeAt;
    S.resumeAt = 0;
    S.elapsedFrozen = Date.now() - S.start;
    S.status = 'paused';
    stopWatch();
    releaseWake();
    renderControls();
    renderNumbers();
    setStatusChip();
    saveActive();
    if (!silent) speak('일시정지했습니다.');
  }

  function resumeRun() {
    if (S.status !== 'paused') return;
    S.status = 'running';
    S.resumeAt = Date.now();
    S.elapsedFrozen = null;
    startWatch();
    acquireWake();
    renderControls();
    renderNumbers();
    setStatusChip();
    tickLoop(true);
    speak('이어서 기록합니다.');
  }

  function askFinish() {
    if (S.status === 'running') {
      S.movingMs += Date.now() - S.resumeAt;
      S.resumeAt = 0;
      S.elapsedFrozen = Date.now() - S.start;
      S.status = 'paused';
      stopWatch();
      releaseWake();
      renderControls();
      renderNumbers();
      setStatusChip();
    }
    const dist = S.dist, time = movingNow(), pace = avgPaceSec();
    const short = dist < 50;
    const goalOk = S.goal > 0 && dist >= S.goal * 1000;
    const body = short ? '50m가 안 돼 저장하지 않는 게 좋아요.'
      : (S.goal > 0 ? `목표 ${kmText(S.goal)}km 중 ${fmtDist(dist)}km 달렸어요.` : '저장하면 기록 목록에 남습니다.');
    showModal({
      title: short ? '기록이 너무 짧아요' : (goalOk ? '목표 달성! 끝낼까요?' : '달리기를 끝낼까요?'),
      body: body,
      grid: [
        { k: '거리', v: fmtDist(dist) + ' km' },
        { k: '시간', v: fmtClock(time) },
        { k: '평균 페이스', v: fmtPace(pace) }
      ],
      buttons: short
        ? [
          { label: '그냥 끝내기', cls: 'btn-soft', onClick: () => { discardRun(); closeModal(); } },
          { label: '이어서 달리기', cls: 'btn-primary', onClick: () => { closeModal(); resumeRun(); } }
        ]
        : [
          { label: '저장하고 끝내기', cls: 'btn-primary', onClick: () => { const r = finishRun(); closeModal(); if (r) openLog(); } },
          { label: '이어서 달리기', cls: 'btn-soft', onClick: () => { closeModal(); resumeRun(); } }
        ],
      mini: short ? null : { label: '저장하지 않고 끝내기', onClick: () => { discardRun(); closeModal(); } }
    });
  }

  function finishRun() {
    if (S.status === 'idle') return null;
    const elapsed = S.elapsedFrozen != null ? S.elapsedFrozen : Date.now() - S.start;
    const moving = movingNow();
    const rec = {
      id: 'r' + (S.startWall || S.start),
      start: S.startWall || S.start,
      end: Date.now(),
      dist: Math.round(S.dist),
      moving: Math.round(moving),
      elapsed: Math.round(elapsed),
      goal: S.goal > 0 ? S.goal : 0,
      pts: S.pts.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6), Math.round(p[2])])
    };
    const runs = getRuns();
    runs.push(rec);
    setRuns(runs);
    stopWatch();
    releaseWake();
    clearActive();
    resetRun();
    renderControls();
    renderNumbers();
    setStatusChip();
    updateWakeHint();
    const goalOk = rec.goal > 0 && rec.dist >= rec.goal * 1000;
    speak(`수고하셨어요. ${(rec.dist / 1000).toFixed(2)}킬로미터, ${spokenTime(rec.moving)} 기록했어요.` +
      (goalOk ? ` 목표 ${kmText(rec.goal)}킬로미터 달성했어요.` : ''));
    return rec;
  }

  function discardRun() {
    stopWatch();
    releaseWake();
    clearActive();
    resetRun();
    renderControls();
    renderNumbers();
    setStatusChip();
    updateWakeHint();
  }

  /* ── 숫자·버튼 그리기 ───────────────────────────────────── */
  function renderNumbers() {
    $('#dist').textContent = fmtDist(S.dist);
    const el = S.status === 'running' ? Date.now() - S.start
      : (S.elapsedFrozen != null ? S.elapsedFrozen : (S.start ? Date.now() - S.start : 0));
    $('#time').textContent = fmtClock(el);
    $('#pace').textContent = S.status === 'idle' ? '—' : fmtPace(avgPaceSec());
    $('#curpace').textContent = S.status === 'running' ? fmtPace(currentPaceSec()) : '—';
    renderGoal();
  }

  function renderGoal() {
    const bar = $('#goalBar'), row = $('#goalRow');
    if (!bar) return;
    if (S.status === 'idle') {
      bar.hidden = true;
      row.hidden = false;
      syncGoalChips();
      return;
    }
    row.hidden = true;
    if (!(S.goal > 0)) { bar.hidden = true; return; }
    const pct = Math.min(100, (S.dist / (S.goal * 1000)) * 100);
    bar.hidden = false;
    bar.classList.toggle('done', S.dist >= S.goal * 1000);
    $('#goalFill').style.width = pct.toFixed(1) + '%';
    $('#goalText').textContent = `${fmtDist(S.dist)} / ${kmText(S.goal)} km`;
    $('#goalPct').textContent = Math.round(pct) + '%';
  }

  function syncGoalChips() {
    const chips = $('#goalChips');
    if (!chips) return;
    const preset = [0, 3, 5, 10];
    const custom = S.goal > 0 && preset.indexOf(S.goal) < 0;
    chips.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.goal) === S.goal && !custom);
    });
    const cb = $('#goalCustom');
    cb.classList.toggle('on', custom);
    cb.textContent = custom ? kmText(S.goal) + 'km' : '직접';
  }

  function setGoal(km) {
    S.goal = km > 0 ? Math.min(99, Math.round(km * 10) / 10) : 0;
    S.setting.goal = S.goal;
    saveSetting();
    syncGoalChips();
  }

  function askGoalCustom() {
    showModal({
      title: '목표 거리',
      body: '몇 킬로미터 달릴 건가요?',
      input: { value: S.goal > 0 ? String(S.goal) : '', placeholder: '예: 7.5' },
      buttons: [
        { label: '취소', cls: 'btn-soft', onClick: closeModal },
        {
          label: '정하기', cls: 'btn-primary', onClick: () => {
            const v = parseFloat(($('#goalInput') || {}).value || '');
            if (!isFinite(v) || v <= 0) { toast('숫자를 넣어 주세요'); return; }
            setGoal(v);
            closeModal();
          }
        }
      ]
    });
    setTimeout(() => { const i = $('#goalInput'); if (i) i.focus(); }, 120);
  }

  function tickLoop(on) {
    if (tickLoop._t) { clearInterval(tickLoop._t); tickLoop._t = null; }
    if (!on) return;
    tickLoop._t = setInterval(() => {
      if (S.status === 'running') {
        $('#time').textContent = fmtClock(Date.now() - S.start);
        $('#pace').textContent = fmtPace(avgPaceSec());
        $('#curpace').textContent = fmtPace(currentPaceSec());
        renderGoal();
      }
    }, 1000);
  }

  function setStatusChip() {
    const chip = $('#statusChip'), txt = $('#statusText');
    chip.classList.remove('live', 'pause');
    if (S.status === 'running') {
      chip.classList.add('live');
      const km = Math.floor(S.dist / 1000);
      txt.textContent = S.haveFix ? (km > 0 ? `기록 중 · ${km}km` : '기록 중') : '위치 잡는 중';
    } else if (S.status === 'paused') {
      chip.classList.add('pause');
      txt.textContent = '일시정지';
    } else {
      txt.textContent = '준비';
    }
  }

  function renderControls() {
    const c = $('#controls');
    if (S.status === 'idle') {
      c.innerHTML = `<button class="btn btn-primary" id="btnStart">${SVG.play}달리기 시작</button>`;
      $('#btnStart').onclick = startRun;
      $('#tabbar').hidden = false;
    } else {
      const left = S.status === 'running'
        ? `<button class="btn btn-soft" id="btnPause">${SVG.pause}일시정지</button>`
        : `<button class="btn btn-primary" id="btnResume">${SVG.play}계속 달리기</button>`;
      c.innerHTML = left + `<button class="btn btn-dark" id="btnStop">${SVG.stop}종료</button>`;
      $('#tabbar').hidden = true;
      if (S.status === 'running') $('#btnPause').onclick = () => pauseRun(false);
      else $('#btnResume').onclick = resumeRun;
      $('#btnStop').onclick = askFinish;
    }
  }

  function setStatusText() { }

  /* ── 모달 ───────────────────────────────────────────────── */
  function showModal(o) {
    const sheet = $('#sheet');
    let html = `<h2>${o.title}</h2>${o.body ? `<p>${o.body}</p>` : ''}`;
    if (o.input) {
      html += `<input class="goalinput" id="goalInput" type="number" inputmode="decimal" step="0.5" min="0.5"
        value="${o.input.value || ''}" placeholder="${o.input.placeholder || ''}">`;
    }
    if (o.grid) {
      html += '<div class="grid">' + o.grid.map((g) => `<div><span class="k">${g.k}</span><span class="v">${g.v}</span></div>`).join('') + '</div>';
    }
    html += '<div class="row">' + (o.buttons || []).map((b, i) =>
      `<button class="btn ${b.cls}" data-i="${i}">${b.label}</button>`).join('') + '</div>';
    if (o.mini) html += `<button class="mini" data-mini="1">${o.mini.label}</button>`;
    sheet.innerHTML = html;
    (o.buttons || []).forEach((b, i) => {
      sheet.querySelector(`[data-i="${i}"]`).onclick = b.onClick;
    });
    if (o.mini) sheet.querySelector('[data-mini]').onclick = o.mini.onClick;
    $('#modal').hidden = false;
  }
  function closeModal() { $('#modal').hidden = true; }

  /* ── 탭 ─────────────────────────────────────────────────── */
  function showView(name) {
    ['run', 'log', 'detail'].forEach((v) => {
      $('#view-' + v).classList.toggle('on', v === name);
    });
    $('#tabbar').hidden = S.status !== 'idle';
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === name));
  }
  function openLog() {
    renderLog();
    showView('log');
  }

  /* ── 기록 목록 ──────────────────────────────────────────── */
  function startOfWeek(d) {
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x.getTime();
  }
  function startOfMonth(d) {
    const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(1); return x.getTime();
  }

  function renderLog() {
    const runs = getRuns();
    const now = Date.now();
    const wk = startOfWeek(new Date(now)), mo = startOfMonth(new Date(now));
    let wD = 0, wN = 0, mD = 0, mN = 0, bestPace = null, longest = 0;
    runs.forEach((r) => {
      if (r.start >= wk) { wD += r.dist; wN++; }
      if (r.start >= mo) { mD += r.dist; mN++; }
      if (r.dist > longest) longest = r.dist;
      if (r.dist >= 1000) {
        const p = (r.moving / 1000) / (r.dist / 1000);
        if (p > 0 && (!bestPace || p < bestPace.p)) bestPace = { p, dist: r.dist };
      }
    });

    $('#logCount').textContent = runs.length ? `${runs.length}회` : '';
    $('#summary').innerHTML = `
      <div class="sumbox accent"><span class="k">이번 주</span><b>${fmtDist(wD)}<i>km</i></b><span class="sub">${wN}회 달렸어요</span></div>
      <div class="sumbox"><span class="k">이번 달</span><b>${fmtDist(mD)}<i>km</i></b><span class="sub">${mN}회</span></div>
      <div class="sumbox"><span class="k">최장 거리</span><b>${fmtDist(longest)}<i>km</i></b><span class="sub">${runs.length ? '한 번에 가장 멀리' : '아직 없음'}</span></div>
      <div class="sumbox"><span class="k">최고 평균 페이스</span><b>${bestPace ? fmtPace(bestPace.p) : '—'}</b><span class="sub">${bestPace ? `${fmtDist(bestPace.dist)}km 기록` : '1km 이상 기록 기준'}</span></div>
    `;

    const list = $('#runs');
    if (!runs.length) {
      list.innerHTML = `<div class="empty">아직 기록이 없어요.<br>첫 달리기를 시작해 보세요.
        <div><button class="btn-ghost" id="goRun">달리기 시작</button></div></div>`;
      const b = $('#goRun'); if (b) b.onclick = () => showView('run');
      return;
    }
    list.innerHTML = `<div class="sect">최근 기록</div>` + runs.map((r) => {
      const pace = r.dist ? (r.moving / 1000) / (r.dist / 1000) : null;
      return `<button class="run" data-id="${r.id}">
        <div class="l">
          <div class="date">${fmtDate(r.start)}</div>
          <div class="d">${fmtDist(r.dist)}<i>km</i></div>
          <div class="m"><span>${fmtClock(r.elapsed)}</span><span>${fmtPace(pace)}</span></div>
        </div>${SVG.chev}
      </button>`;
    }).join('');
    list.querySelectorAll('.run').forEach((el) => {
      el.onclick = () => openDetail(el.dataset.id);
    });
  }

  /* ── 기록 상세 ──────────────────────────────────────────── */
  let detailRec = null, detailMap = null, detailPolys = [];

  function splitsOf(rec) {
    const out = [];
    if (!rec.pts || rec.pts.length < 2) return out;
    let cum = 0, nextKm = 1000, startT = rec.pts[0][2];
    for (let i = 1; i < rec.pts.length; i++) {
      const a = rec.pts[i - 1], b = rec.pts[i];
      const d = haversine(a, b);
      if (cum + d >= nextKm && d > 0) {
        const frac = (nextKm - cum) / d;
        const tt = a[2] + (b[2] - a[2]) * frac;
        out.push({ km: out.length + 1, sec: (tt - startT) / 1000 });
        startT = tt; nextKm += 1000;
      }
      cum += d;
    }
    return out;
  }

  function openDetail(id) {
    const rec = getRuns().find((r) => String(r.id) === String(id));
    if (!rec) return;
    detailRec = rec;
    const pace = rec.dist ? (rec.moving / 1000) / (rec.dist / 1000) : null;
    $('#detailTitle').textContent = fmtDate(rec.start).replace(/ (\d)/, ' $1');
    $('#detailTitle').textContent = fmtDate(rec.start);
    $('#detailStats').innerHTML = `
      <div class="b"><span class="k">거리</span><span class="v">${fmtDist(rec.dist)} km</span></div>
      <div class="b"><span class="k">시간</span><span class="v">${fmtClock(rec.elapsed)}</span></div>
      <div class="b"><span class="k">평균 페이스</span><span class="v">${fmtPace(pace)}</span></div>
    `;

    const sp = splitsOf(rec);
    const gl = $('#detailGoal');
    if (rec.goal > 0) {
      const ok = rec.dist >= rec.goal * 1000;
      gl.hidden = false;
      gl.classList.toggle('ok', ok);
      gl.textContent = ok
        ? `목표 ${kmText(rec.goal)}km 달성`
        : `목표 ${kmText(rec.goal)}km 중 ${fmtDist(rec.dist)}km 달렸어요`;
    } else {
      gl.hidden = true;
    }
    if (sp.length) {
      const best = Math.min.apply(null, sp.map((s) => s.sec));
      const worst = Math.max.apply(null, sp.map((s) => s.sec));
      $('#detailSplits').innerHTML = `<div class="sect">1km 구간</div>` + sp.map((s) => {
        const w = worst > best ? 18 + 82 * ((worst - s.sec) / (worst - best)) : 100;
        return `<div class="split"><span class="km">${s.km}km</span>
          <span class="bar"><i style="width:${w.toFixed(0)}%"></i></span>
          <span class="p">${fmtPace(s.sec)}</span></div>`;
      }).join('');
    } else {
      $('#detailSplits').innerHTML = '';
    }

    showView('detail');
    requestAnimationFrame(() => renderDetailMap(rec));
  }

  async function renderDetailMap(rec) {
    const host = $('#detailMap');
    host.innerHTML = '';
    const ok = await ensureKakao();
    if (!ok) { host.innerHTML = '<div class="map-fallback">지도를 불러오지 못했어요.</div>'; return; }
    if (!$('#view-detail').classList.contains('on')) return;

    const first = rec.pts[0] || [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng];
    const map = new kakao.maps.Map(host, {
      center: new kakao.maps.LatLng(first[0], first[1]), level: 15
    });
    detailMap = map;
    const path = rec.pts.map((p) => new kakao.maps.LatLng(p[0], p[1]));
    new kakao.maps.Polyline({ map, path, strokeWeight: 10, strokeColor: '#ffffff', strokeOpacity: .95, strokeStyle: 'solid' });
    new kakao.maps.Polyline({ map, path, strokeWeight: 6, strokeColor: '#ff4d14', strokeOpacity: 1, strokeStyle: 'round', strokeLineCap: 'round' });

    const pin = (cls) => {
      const d = document.createElement('div');
      d.className = 'pin ' + cls;
      return new kakao.maps.CustomOverlay({
        map, position: null, content: d, yAnchor: .5, xAnchor: .5, zIndex: 5
      });
    };
    if (path.length) {
      const s = pin('s'); s.setPosition(path[0]);
      const e = pin('e'); e.setPosition(path[path.length - 1]);
      if (path.length > 1) {
        const b = new kakao.maps.LatLngBounds();
        path.forEach((p) => b.extend(p));
        map.setBounds(b, 34, 34, 34, 34);
      }
    }
  }

  /* ── 삭제 ───────────────────────────────────────────────── */
  function askDelete() {
    if (!detailRec) return;
    showModal({
      title: '이 기록을 지울까요?',
      body: '지운 기록은 되돌릴 수 없어요.',
      buttons: [
        { label: '그만두기', cls: 'btn-soft', onClick: closeModal },
        {
          label: '지우기', cls: 'btn-primary', onClick: () => {
            const runs = getRuns().filter((r) => String(r.id) !== String(detailRec.id));
            setRuns(runs);
            detailRec = null;
            closeModal();
            openLog();
            toast('기록을 지웠어요');
          }
        }
      ]
    });
  }

  /* ── 이어서 달리기(앱이 꺼졌을 때 복구) ─────────────────── */
  function offerResume(a) {
    const dist = a.dist || 0;
    showModal({
      title: '달리던 기록이 있어요',
      body: '앱이 닫혀서 기록이 멈췄어요. 이어서 달릴까요?',
      grid: [
        { k: '거리', v: fmtDist(dist) + ' km' },
        { k: '시간', v: fmtClock(a.movingMs || 0) },
        { k: '지난 시각', v: new Date(a.start).getHours() + ':' + String(new Date(a.start).getMinutes()).padStart(2, '0') }
      ],
      buttons: [
        {
          label: '이어서 달리기', cls: 'btn-primary', onClick: () => {
            closeModal();
            S.status = 'paused'; S.startWall = a.start;
            S.start = Date.now() - (a.movingMs || 0); S.dist = dist;
            S.movingMs = a.movingMs || 0; S.pts = a.pts || []; S.kmDone = a.kmDone || 0;
            S.goal = a.goal || 0; S.halfDone = !!a.halfDone; S.goalDone = !!a.goalDone;
            S.resumeAt = 0; S.elapsedFrozen = null;
            renderControls(); renderNumbers(); setStatusChip();
            tickLoop(false);
            showView('run');
          }
        },
        {
          label: '저장하고 끝내기', cls: 'btn-soft', onClick: () => {
            closeModal();
            S.status = 'paused'; S.startWall = a.start;
            S.start = Date.now() - (a.movingMs || 0); S.dist = dist;
            S.movingMs = a.movingMs || 0; S.pts = a.pts || []; S.kmDone = a.kmDone || 0;
            S.goal = a.goal || 0; S.halfDone = !!a.halfDone; S.goalDone = !!a.goalDone;
            S.elapsedFrozen = null;
            finishRun(); openLog();
          }
        }
      ],
      mini: { label: '그냥 버리기', onClick: () => { clearActive(); closeModal(); } }
    });
  }

  /* ── 이벤트 묶기 ───────────────────────────────────────── */
  function bind() {
    document.querySelectorAll('.tab').forEach((t) => {
      t.onclick = () => {
        const v = t.dataset.view;
        if (v === 'log') openLog(); else showView('run');
      };
    });
    $('#detailBack').onclick = () => openLog();
    $('#deleteBtn').onclick = askDelete;
    document.querySelectorAll('#goalChips button').forEach((b) => {
      b.onclick = () => setGoal(Number(b.dataset.goal));
    });
    $('#goalCustom').onclick = askGoalCustom;
    $('#recenter').onclick = () => {
      setFollow(true);
      if (S.haveFix && M.ok) {
        const el = $('#map');
        if (el && M.me) M.map.setCenter(M.me.getPosition());
      }
    };
    $('#tgVoice').onclick = () => {
      S.setting.voice = !S.setting.voice;
      $('#tgVoice').classList.toggle('on', S.setting.voice);
      saveSetting();
      if (S.setting.voice) speak('음성 안내를 켰어요. 1킬로미터마다 알려 드릴게요.');
      else { try { window.speechSynthesis.cancel(); } catch (e) { } toast('음성 안내를 껐어요'); }
    };
    $('#tgVib').onclick = () => {
      S.setting.vib = !S.setting.vib;
      $('#tgVib').classList.toggle('on', S.setting.vib);
      saveSetting();
      if (S.setting.vib) vibrate(60);
    };
    $('#mapRetry').onclick = () => { M.loading = null; initMap().then(() => { if (S.haveFix) drawPath(); }); };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && S.status === 'running') {
        if (!S.wake) acquireWake();
        if (S.watchId === null) startWatch();
        saveActive();
      } else {
        saveActive();
      }
    });
    window.addEventListener('pagehide', saveActive);
    window.addEventListener('beforeunload', saveActive);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') { /* 바깥 탭은 닫지 않는다 */ } });
  }

  /* ── 시작 ───────────────────────────────────────────────── */
  function boot() {
    loadSetting();
    $('#tgVoice').classList.toggle('on', S.setting.voice);
    $('#tgVib').classList.toggle('on', S.setting.vib);
    bind();
    renderControls();
    renderNumbers();
    setStatusChip();
    updateWakeHint();
    syncGoalChips();
    if (ttsOk()) {
      refreshVoices();
      try { window.speechSynthesis.addEventListener('voiceschanged', refreshVoices); } catch (e) { }
    }
    initMap();

    // 이미 위치 권한이 허용돼 있으면 지도를 지난 자리로 조용히 옮긴다
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' }).then((p) => {
        if (p.state === 'granted') {
          navigator.geolocation.getCurrentPosition((pos) => {
            S.haveFix = true;
            moveMe(pos.coords.latitude, pos.coords.longitude, true);
          }, () => { }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
        }
      }).catch(() => { });
    }

    const a = loadActive();
    if (a) setTimeout(() => offerResume(a), 500);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => { });
      });
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
