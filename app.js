/* 오늘도 심장 ON — 달리기 기록 앱
   · 달리는 동안 지도에 현재 위치와 경로를 실시간으로 그린다
   · 1km마다, 목표 절반·완주 때 음성으로 알려 준다
   · 유튜브 음악을 틀어 두고, 안내 음성 동안 볼륨을 낮춘다 */
'use strict';
(function () {

  /* ── 설정값 ─────────────────────────────────────────────── */
  const KAKAO_KEY = '560058eeac56bf51018986bbd66d431c';
  const LS_RUNS = 'runlog.runs.v1';
  const LS_ACTIVE = 'runlog.active.v1';
  const LS_SET = 'runlog.settings.v1';
  const LS_PROFILE = 'runlog.profile.v1';
  const LS_BODY = 'runlog.body.v1';
  const LS_BADGES = 'runlog.badges.v1';
  const LS_WX = 'runlog.weather.v1';
  const LS_COURSES = 'runlog.courses.v1';
  const LS_WEEKREP = 'runlog.weekrep.v1';
  const LS_SHOES = 'runlog.shoes.v1';
  const LS_SHOEON = 'runlog.shoe.active.v1';
  const LS_SIM = 'runlog.sim.v1';
  const LS_MYPL = 'runlog.mypl.v1';
  const VERSION = '1.2';
  const DEFAULT_CENTER = { lat: 35.1547, lng: 126.8530 };   // 광주
  const ACC_MAX = 45;      // m — 이보다 부정확한 위치는 경로에 넣지 않는다
  const SEG_MIN = 1.6;     // m — 이보다 짧은 움직임은 GPS 흔들림
  const SPEED_MAX = 9.5;   // m/s (34 km/h) — 넘으면 순간이동
  const KCAL_PER_KM_KG = 1.036;

  const $ = (s) => document.querySelector(s);

  const PLAYLISTS = [
    { key: 'kpop', name: 'K-POP 러닝', desc: '하우스로 편집한 케이팝 · 1시간', list: 'PLGfUzLHhG38HXBYEuWP6TYVCpZb1srJ9A' },
    { key: 'mix', name: '러닝 믹스', desc: 'BPM 맞춘 달리기 전용 믹스', list: 'PLx_tr69QV8CBtyV6Sqs8TVpmJO32-3WR8' },
    { key: 'pop', name: '달리기 팝', desc: '신나는 팝 · 200곡', list: 'PLChOO_ZAB22VP4RVEx2EgbnAU7NvYog-D' },
    { key: 'techno', name: '180 BPM 테크노', desc: '케이던스 맞추기 좋은 비트', list: 'PLJoqD3AtFQfnrWDXDYZuTgWevwxcXmXsS' }
  ];

  /* ── 상태 ───────────────────────────────────────────────── */
  const S = {
    status: 'idle',      // idle | running | paused
    start: 0,            // 경과 시간 기준점
    startWall: 0,        // 실제 출발 시각
    resumeAt: 0,
    movingMs: 0,
    elapsedFrozen: null,
    dist: 0,
    pts: [],
    kmDone: 0,
    goal: 0,
    halfDone: false,
    goalDone: false,
    accuracy: null,
    haveFix: false,
    watchId: null,
    wake: null,
    wakeOk: null,
    follow: true,
    setting: { voice: true, vib: true, goal: 0, music: '', autopause: false, mplTab: 'builtin', mplV: 1 },
    dest: null,          // 목적지 { lat, lng, name }
    dest0: 0,            // 출발할 때 남은 직선거리(m)
    arrived: false,
    lastFix: null,
    lastMoveAt: 0,       // 마지막으로 실제 움직인 시각 (자동 일시정지 판단)
    lastKmAt: 0,         // 지난 1km 지점 통과 시각 (구간 페이스)
    autoPaused: false,
    sim: false           // 실내 시뮬레이션 기록인지
  };

  const SVG = {
    play: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.4.6 1.3 0 1.7l-9 6.8c-.7.5-1.7 0-1.7-.9z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="7" y="5" width="3.6" height="14" rx="1.3"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.3"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6.5" y="6.5" width="11" height="11" rx="2.4"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>'
  };

  /* ── 도구 ───────────────────────────────────────────────── */
  function toast(msg, icon) {
    const t = $('#toast');
    if (!t) return;
    t.innerHTML = '';
    const i = document.createElement('span');
    i.className = 'ti';
    i.textContent = icon || '⚡';
    const s = document.createElement('span');
    s.className = 'tt';
    s.textContent = msg;
    t.appendChild(i);
    t.appendChild(s);
    t.hidden = false;
    // 같은 자리에서 다시 떠도 내려오는 움직임이 보이게
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function haversine(a, b) {
    const R = 6371008.8, toRad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toRad, dLng = (b[1] - a[1]) * toRad;
    const la1 = a[0] * toRad, la2 = b[0] * toRad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  const fmtDist = (m) => (m / 1000).toFixed(2);

  function fmtClockCs(ms) {
    const t = Math.max(0, ms);
    const cs = Math.floor(t / 10) % 100;
    const sec = Math.floor(t / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return (h ? `${h}:${p(m)}` : p(m)) + `:${p(ss)}.${p(cs)}`;
  }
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
  function kmText(n) {
    const r = Math.round(n * 10) / 10;
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  }
  function num(v) { return Number(String(v).replace(',', '.')).toFixed(1); }
  function localDateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /* ── 저장 ───────────────────────────────────────────────── */
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('저장 공간이 부족해요'); } };

  function getRuns() {
    const list = read(LS_RUNS, []);
    return Array.isArray(list) ? list.slice().sort((a, b) => b.start - a.start) : [];
  }
  function setRuns(list) { write(LS_RUNS, list); }

  function getProfile() {
    const p = read(LS_PROFILE, null) || {};
    return { height: p.height || null, weight: p.weight || null, onboarded: !!p.onboarded };
  }
  function setProfile(p) { write(LS_PROFILE, Object.assign(getProfile(), p)); }

  function getBody() {
    const b = read(LS_BODY, []);
    return Array.isArray(b) ? b.slice().sort((a, b2) => (a.t < b2.t ? 1 : -1)) : [];
  }

  function weightNow() { return getProfile().weight || 70; }
  function kcalOf(rec) {
    const w = rec.weight || weightNow();
    return Math.round(w * (rec.dist / 1000) * KCAL_PER_KM_KG);
  }
  function bmiNow(w, h) {
    const hh = (h || (getProfile().height)) / 100;
    if (!hh || !w) return null;
    return w / (hh * hh);
  }

  function loadSetting() {
    const v = read(LS_SET, {}) || {};
    if (typeof v.voice === 'boolean') S.setting.voice = v.voice;
    if (typeof v.vib === 'boolean') S.setting.vib = v.vib;
    if (typeof v.goal === 'number' && v.goal >= 0) S.setting.goal = v.goal;
    if (typeof v.music === 'string') S.setting.music = v.music;
    // 기본 음악 탭이 생기기 전 저장값('file'/'yt')은 새 탭이 보이도록 기본 음악으로 연다.
    if (v.mplV === 1 && (v.mplTab === 'builtin' || v.mplTab === 'file' || v.mplTab === 'yt')) S.setting.mplTab = v.mplTab;
    else S.setting.mplTab = 'builtin';
    if (typeof v.autopause === 'boolean') S.setting.autopause = v.autopause;
    MP.tab = S.setting.mplTab === 'yt' ? 'yt' : S.setting.mplTab === 'file' ? 'file' : 'builtin';
    if (typeof v.music === 'string' && v.music.indexOf('builtin:') === 0) {
      const bi = BUILTIN.findIndex((t) => t.id === v.music.slice(8));
      BIL.idx = bi >= 0 ? bi : 0;   // 지워진 옛 곡(warmup/jog/power/sprint)은 1번 곡으로 안전하게
    }
    S.goal = S.setting.goal;
  }
  function saveSetting() { write(LS_SET, S.setting); }

  function saveActive() {
    try {
      if (S.status === 'idle') { localStorage.removeItem(LS_ACTIVE); return; }
      localStorage.setItem(LS_ACTIVE, JSON.stringify({
        start: S.startWall, dist: S.dist, movingMs: movingNow(), kmDone: S.kmDone,
        goal: S.goal, halfDone: S.halfDone, goalDone: S.goalDone,
        dest: S.dest, dest0: S.dest0, arrived: S.arrived,
        sim: !!S.sim, pts: S.pts, savedAt: Date.now()
      }));
    } catch (e) { }
  }
  function clearActive() { try { localStorage.removeItem(LS_ACTIVE); } catch (e) { } }
  function loadActive() {
    const a = read(LS_ACTIVE, null);
    if (!a || !a.start) return null;
    if (Date.now() - a.start > 12 * 3600 * 1000) { clearActive(); return null; }
    if (!(a.pts && a.pts.length > 2) && !(a.dist > 30)) { clearActive(); return null; }
    return a;
  }

  /* ── 음성 안내 (+ 음악 볼륨 낮추기) ─────────────────────── */
  const TTS = { list: [], voice: null, primed: false, queue: null, watchdog: null, utter: null };

  const ttsOk = () => typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
  const vName = (v) => `${(v && v.name) || ''} ${(v && v.voiceURI) || ''}`.trim().toLowerCase();

  function vScore(v) {
    if (!v) return -1;
    const lang = String(v.lang || '').replace('_', '-').toLowerCase();
    if (!/^ko(-|$)/.test(lang)) return -1;
    const n = vName(v);
    let s = 20;
    if (/google/.test(n)) s += 60;                                    // 크롬 한국어(여성)
    if (/yuna|유나/.test(n)) s += 55;                                   // iOS 유나(여성)
    if (/heami|희미|sunhi|선희|jimin|지민/.test(n)) s += 45;              // 마이크로소프트·기기 여성
    if (/female|woman|여성|여자/.test(n)) s += 40;
    if (/samsung|삼성/.test(n)) s += 12;
    if (/natural|neural|premium|enhanced|wavenet|studio|hd/.test(n)) s += 30;
    if (/espeak|pico|robot|기계/.test(n)) s -= 40;
    if (/male|man|남성|남자|injoon|인준|gildong|길동|bongjin|봉진/.test(n)) s -= 55;  // 남성 목소리는 뒤로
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
        .sort((a, b) => (b.s - a.s) || (a.i - b.i)).map((x) => x.v);
      if (list.length) { TTS.list = list; TTS.voice = list[0]; }
    } catch (e) { }
  }

  let duckTimer = null, ducked = false;
  function duck(on) {
    const ytOn = !!(YT.player && YT.playing);
    const locOn = !!(LOC.el && LOC.playing);
    const bilOn = !!(BIL.el && BIL.playing);
    if (!ytOn && !locOn && !bilOn) return;
    try {
      if (on && !ducked) {
        ducked = true;
        if (ytOn) YT.player.setVolume(Math.max(4, Math.round(YT.vol * 0.15)));
        if (locOn) LOC.el.volume = 0.15;
        if (bilOn) bilApplyVol();
        clearTimeout(duckTimer);
        duckTimer = setTimeout(() => duck(false), 12000);   // 안전장치
      } else if (!on && ducked) {
        ducked = false;
        clearTimeout(duckTimer);
        if (YT.player) { try { YT.player.setVolume(YT.vol); } catch (e) { } }
        if (LOC.el) { try { LOC.el.volume = 1; } catch (e) { } }
        bilApplyVol();
      }
    } catch (e) { }
  }

  // 안드로이드 크롬은 '사용자 탭' 안에서 한 번 발화해야 음성 엔진 잠금이 풀린다.
  // START·계속 달리기·음성 켜기 같은 탭 핸들러에서 곧바로 불러 둔다.
  function primeTTS() {
    if (!ttsOk()) return;
    const ss = window.speechSynthesis;
    try { ss.resume(); } catch (e) { }
    try {
      const u = new SpeechSynthesisUtterance(' ');   // 무음 한 마디
      u.volume = 0;
      u.rate = 1;
      u.lang = (TTS.voice && TTS.voice.lang) || 'ko-KR';
      if (TTS.voice) u.voice = TTS.voice;
      TTS.utter = u;
      ss.speak(u);
      TTS.primed = true;
    } catch (e) { }
  }

  function utter(text, isRetry) {
    if (!S.setting.voice || !ttsOk() || !text) return;
    const ss = window.speechSynthesis;
    if (!TTS.voice) refreshVoices();
    const v = TTS.voice;
    const u = new SpeechSynthesisUtterance(text);
    if (v) u.voice = v;
    u.lang = (v && v.lang) || 'ko-KR';
    u.rate = /google/.test(vName(v)) ? 0.94 : 0.92;   // 차분하게
    u.pitch = 1;
    u.volume = 1;
    let started = false;
    u.onstart = () => { started = true; TTS.primed = true; duck(true); };
    u.onend = () => { duck(false); };
    u.onerror = () => { duck(false); };
    TTS.utter = u;                                      // 발화가 중간에 수거되지 않게 붙잡아 둔다
    try { ss.resume(); } catch (e) { }                  // 크롬이 paused로 남아 있으면 풀어 준다
    duck(true);
    try { ss.speak(u); } catch (e) { duck(false); return; }
    clearTimeout(TTS.watchdog);
    // 0.7초가 지나도 시작하지 않으면(안드로이드에서 발화가 삼켜진 경우) 한 번만 다시 시도한다.
    TTS.watchdog = setTimeout(() => {
      if (started || !S.setting.voice) { duck(false); return; }
      duck(false);
      if (isRetry) { try { window.speechSynthesis.cancel(); } catch (e) { } return; }
      try { if (!TTS.primed) primeTTS(); ss.cancel(); ss.resume(); } catch (e) { }
      utter(text, true);
    }, 700);
  }

  function speak(text) {
    if (!S.setting.voice || !ttsOk() || !text) return;
    const ss = window.speechSynthesis;
    clearTimeout(TTS.queue);
    clearTimeout(TTS.watchdog);
    try { ss.cancel(); } catch (e) { }
    // cancel 직후 같은 틱에 speak하면 안드로이드 크롬이 발화를 삼키는 경우가 있어 한 박자 뒤에 건다.
    TTS.queue = setTimeout(() => utter(text, false), 80);
  }

  function vibrate(p) {
    if (!S.setting.vib) return;
    try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { }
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
    if (ev.km) parts.push(ev.split ? `${km}킬로미터, 구간 ${spokenPace(ev.split)}` : `${km}킬로미터 지났어요`);
    if (ev.goal) parts.push(`목표 ${kmText(S.goal)}킬로미터 달성! 수고하셨어요`);
    if (!parts.length) return;
    let text = parts.join('. ') + '. ' + spokenTime(movingNow());
    text += pace ? `, 평균 페이스 ${spokenPace(pace)}예요.` : '.';
    speak(text);
  }

  /* ── 지도 ───────────────────────────────────────────────── */
  const M = { ok: false, loading: null, map: null, poly: null, casing: null, me: null };
  // 목적지 길안내 상태 — 도로를 따라가는 보행 경로를 받아 두고, 지나온 구간은 지운다
  const G = { pts: null, cum: null, dist: 0, idx: 0, remain: null, at: 0, tryAt: 0, fetching: false, fitAt: 0, failed: false };

  function ensureKakao() {
    if (window.kakao && window.kakao.maps) return Promise.resolve(true);
    if (M.loading) return M.loading;
    M.loading = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(KAKAO_KEY) + '&autoload=false&libraries=services';
      s.onload = () => { try { window.kakao.maps.load(() => resolve(true)); } catch (e) { resolve(false); } };
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
      setTimeout(() => resolve(!!(window.kakao && window.kakao.maps)), 9000);
    });
    return M.loading;
  }

  function lastKnownCenter() {
    const runs = getRuns();
    for (let i = 0; i < runs.length; i++) {
      const p = runs[i].pts;
      if (p && p.length) return { lat: p[0][0], lng: p[0][1] };
    }
    return DEFAULT_CENTER;
  }

  async function initMap() {
    const ok = await ensureKakao();
    if (!ok) { $('#mapFallback').hidden = false; M.ok = false; return false; }
    M.ok = true;
    $('#mapFallback').hidden = true;
    const center = lastKnownCenter();
    M.map = new kakao.maps.Map($('#map'), {
      center: new kakao.maps.LatLng(center.lat, center.lng), level: 6
    });
    M.map.setZoomable(false);
    M.shadow = new kakao.maps.Polyline({ map: M.map, path: [], strokeWeight: 15, strokeColor: '#111417', strokeOpacity: .16, strokeStyle: 'solid' });
    M.casing = new kakao.maps.Polyline({ map: M.map, path: [], strokeWeight: 12, strokeColor: '#ffffff', strokeOpacity: 1, strokeStyle: 'solid' });
    M.poly = new kakao.maps.Polyline({ map: M.map, path: [], strokeWeight: 7, strokeColor: '#ff4d14', strokeOpacity: 1, strokeStyle: 'round' });
    M.gCase = new kakao.maps.Polyline({ map: M.map, path: [], strokeWeight: 11, strokeColor: '#ffffff', strokeOpacity: .95, strokeStyle: 'solid', zIndex: 3 });
    M.gLine = new kakao.maps.Polyline({ map: M.map, path: [], strokeWeight: 6, strokeColor: '#2f6fed', strokeOpacity: .95, strokeStyle: 'solid', zIndex: 4 });
    const el = document.createElement('div');
    el.className = 'me';
    el.innerHTML = '<div class="halo"></div><div class="core"></div><div class="needle"></div>';
    M.me = new kakao.maps.CustomOverlay({
      map: M.map, position: new kakao.maps.LatLng(center.lat, center.lng),
      content: el, yAnchor: .5, xAnchor: .5, zIndex: 5
    });
    M.needle = el.querySelector('.needle');
    kakao.maps.event.addListener(M.map, 'dragstart', () => setFollow(false));
    kakao.maps.event.addListener(M.map, 'click', (e) => takePick(e.latLng));
    drawDest(); updateNeedle();
    if (G.pts) updateGuide();
    // 숨어 있던 동안 크기가 0이였던 경우가 있어 한 번 더 맞춘다
    resizeMap(60);
    return true;
  }

  /* 지도 다시 맞춤 — 탭 전환·화면 회전·달리기 시작/종료 직후 흰 칸/찌그러짐을 막는다 */
  function resizeMap(delay) {
    if (!M.ok || !M.map) return;
    const d = delay == null ? 80 : delay;
    const fix = () => {
      if (!M.ok || !M.map) return;
      try { M.map.relayout(); } catch (e) { }
      if (S.follow) {
        const h = here();
        if (h) { try { M.map.setCenter(new kakao.maps.LatLng(h[0], h[1])); } catch (e) { } }
      }
      if (S.dest && G.pts) { try { updateGuide(); fitGuide(true); } catch (e) { } }
    };
    setTimeout(fix, d);
    setTimeout(fix, d + 260);
  }

  function setFollow(on) {
    S.follow = on;
    $('#recenter').classList.toggle('off', !on);
  }
  function moveMe(lat, lng, center) {
    if (!M.ok || !M.me) return;
    const pos = new kakao.maps.LatLng(lat, lng);
    M.me.setPosition(pos);
    if (center && S.follow) M.map.setCenter(pos);
  }
  function drawPath() {
    if (!M.ok || !M.poly) return;
    const path = S.pts.map((p) => new kakao.maps.LatLng(p[0], p[1]));
    M.poly.setPath(path);
    M.casing.setPath(path);
    if (M.shadow) M.shadow.setPath(path);
  }
  function fadeTrack(on) {
    if (!M.ok || !M.poly) return;
    try {
      M.poly.setOptions({ strokeOpacity: on ? .38 : 1 });
      M.casing.setOptions({ strokeOpacity: on ? .55 : 1 });
      if (M.shadow) M.shadow.setOptions({ strokeOpacity: on ? .1 : .16 });
    } catch (e) { }
  }

  /* ── 위치 추적 ──────────────────────────────────────────── */
  function startWatch() {
    if (!('geolocation' in navigator)) {
      showModal({ title: '위치를 쓸 수 없는 브라우저예요', body: '크롬이나 사파리에서 열어 주세요.', buttons: [{ label: '확인', cls: 'btn-soft', onClick: closeModal }] });
      return;
    }
    if (S.watchId !== null) return;
    S.watchId = navigator.geolocation.watchPosition(onFix, onFixError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 15000
    });
  }
  function stopWatch() {
    if (S.watchId !== null) { try { navigator.geolocation.clearWatch(S.watchId); } catch (e) { } S.watchId = null; }
  }

  function onFix(pos) {
    const c = pos.coords;
    const acc = c.accuracy == null ? 99 : c.accuracy;
    S.accuracy = acc;
    GPS.fixAt = Date.now(); GPS.acc = acc; GPS.err = 0;
    const first = !S.haveFix;
    const prevFix = S.lastFix;
    S.haveFix = true;
    S.lastFix = [c.latitude, c.longitude];
    if (first) setStatusChip();
    $('#accChip').hidden = acc <= 30;
    updateGpsChip();
    updateWakeHint();

    if (S.status !== 'running') {
      // 자동 일시정지 중에 움직임이 잡히면 스스로 다시 시작한다
      if (S.status === 'paused' && S.setting.autopause) tryAutoResume(prevFix, c.latitude, c.longitude, acc);
      else moveMe(c.latitude, c.longitude, first);
      return;
    }
    if (acc > ACC_MAX) { moveMe(c.latitude, c.longitude, first); return; }
    addTrackPoint(c.latitude, c.longitude, Date.now() - S.start, first);
  }

  // 한 점을 경로에 넣는다 — 실제 GPS와 실내 시뮬레이션이 같은 길을 지나간다.
  function addTrackPoint(lat, lng, t, first) {
    const pt = [lat, lng, t];
    const last = S.pts.length ? S.pts[S.pts.length - 1] : null;
    if (!last) {
      S.pts.push(pt); moveMe(lat, lng, true); drawPath();
      saveActive(); renderNumbers();
      return;
    }
    const seg = haversine(last, pt);
    const dt = (t - last[2]) / 1000;
    if (dt <= 0) return;
    if (seg > Math.max(SPEED_MAX * dt + 25, 70)) { moveMe(lat, lng, first); return; }
    if (seg < SEG_MIN && dt < 6) { moveMe(lat, lng, first); return; }

    if (seg >= SEG_MIN) S.lastMoveAt = Date.now();
    S.dist += seg;
    S.pts.push(pt);
    moveMe(lat, lng, true);
    drawPath();
    renderNumbers();
    saveActive();
    maybeAnnounce();
    updateNeedle();
    if (S.dest) { updateGuide(); if (!G.pts) ensureRoute(); }
    checkArrived();
  }

  /* ── 자동 일시정지 ─────────────────────────────────────── */
  // 8초 넘게 움직임이 없으면 타이머를 멈추고, 다시 움직이면 이어 간다.
  // GPS가 끊긴 것과 구분하려고 최근 6초 안에 위치를 받았을 때만 판단한다.
  function autoPauseTick() {
    if (S.status !== 'running' || !S.setting.autopause || S.sim) return;
    if (!GPS.fixAt || Date.now() - GPS.fixAt > 6000) return;
    if (!S.lastMoveAt || Date.now() - S.lastMoveAt < 8000) return;
    autoPauseNow();
  }
  function autoPauseNow() {
    if (S.status !== 'running') return;
    S.movingMs += Date.now() - S.resumeAt;
    S.resumeAt = 0;
    S.elapsedFrozen = Date.now() - S.start;
    S.status = 'paused';
    S.autoPaused = true;
    // 위치는 계속 받아 둔다 — 움직이면 바로 이어 달리기 위해
    renderControls(); renderNumbers(); setStatusChip(); saveActive();
    vibrate(80);
    toast('자동 일시정지 · 움직이면 다시 시작해요', '⏸');
  }
  function tryAutoResume(from, lat, lng, acc) {
    if (!S.autoPaused || acc > ACC_MAX) return;
    if (!from) return;
    if (haversine(from, [lat, lng]) < 3.5) return;
    S.status = 'running';
    S.autoPaused = false;
    S.resumeAt = Date.now();
    S.elapsedFrozen = null;
    S.lastMoveAt = Date.now();
    acquireWake();
    renderControls(); renderNumbers(); setStatusChip();
    tickLoop(true);
    vibrate(60);
  }

  function maybeAnnounce() {
    const km = Math.floor(S.dist / 1000);
    const ev = {};
    if (km > S.kmDone) {
      S.kmDone = km;
      if (km > 0) {
        ev.km = true;
        // 방금 지나간 1km 구간을 따로 잰다 (스플릿)
        const nowMs = movingNow();
        ev.split = Math.max(1, (nowMs - (S.lastKmAt || 0)) / 1000);
        S.lastKmAt = nowMs;
      }
    }
    if (S.goal > 0) {
      if (!S.halfDone && S.dist >= S.goal * 500) { S.halfDone = true; if (S.goal >= 1) ev.half = true; }
      if (!S.goalDone && S.dist >= S.goal * 1000) { S.goalDone = true; ev.goal = true; }
    }
    if (ev.km || ev.half || ev.goal) announce(ev, km);
  }

  function onFixError(err) {
    const code = (err && err.code) || 2;
    GPS.err = code;
    updateGpsChip();
    if (code === 1) {
      stopWatch();
      if (S.status !== 'idle') pauseRun(true);
      if (!GPS.asked) { GPS.asked = true; openGpsHelp(); }
      return;
    }
    if (!S.haveFix) $('#statusText').textContent = '위치 잡는 중';
  }

  /* ── GPS 상태 표시 ─────────────────────────────────────── */
  // 권한·에러·마지막 수신 시각을 한 줄로 보여 주고, 누르면 자세한 안내를 연다.
  const GPS = { fixAt: 0, acc: null, err: 0, perm: 'unknown', asked: false };

  function gpsState() {
    if (GPS.err === 1 || GPS.perm === 'denied') return { k: 'deny', t: '위치 권한 필요' };
    if (GPS.err === 2) return { k: 'warn', t: '위치 꺼짐 · 설정 확인' };
    if (GPS.err === 3) return { k: 'warn', t: 'GPS 신호 약함' };
    if (!GPS.fixAt) return { k: 'wait', t: '위치 확인 중' };
    const since = Date.now() - GPS.fixAt;
    if (since > 10000) return { k: 'warn', t: 'GPS 신호 찾는 중' };
    if (GPS.acc != null && GPS.acc > 35) return { k: 'warn', t: `GPS 약함 ±${Math.round(GPS.acc)}m` };
    return { k: 'ok', t: `GPS ±${Math.round(GPS.acc || 0)}m` };
  }

  function updateGpsChip() {
    const el = $('#accChip');
    if (!el) return;
    const st = gpsState();
    const show = S.status !== 'idle' || st.k === 'deny' || st.k === 'warn' || (st.k === 'wait' && GPS.perm !== 'unknown');
    el.hidden = !show;
    if (!show) return;
    el.className = 'chip chip-acc chip-gps ' + st.k;
    el.textContent = st.t;
  }

  function openGpsHelp() {
    const st = gpsState();
    const since = GPS.fixAt ? Math.round((Date.now() - GPS.fixAt) / 1000) : null;
    let title = '위치 상태';
    let body = '';
    if (st.k === 'deny') {
      title = '위치 권한이 꺼져 있어요';
      body = '주소창 옆 자물쇠(또는 ⓘ) → 권한 → 위치 → 허용으로 바꿔 주세요.\n'
        + '아이폰은 설정 > 개인정보 보호 및 보안 > 위치 서비스에서 크롬(또는 사파리)을 켜면 됩니다. 바꾼 뒤 앱을 다시 열어 주세요.';
    } else if (st.k === 'warn' && GPS.err === 2) {
      title = '기기 위치가 꺼져 있는 것 같아요';
      body = '설정에서 위치 서비스를 켜고, 건물 밖이나 창가에서 다시 시작해 주세요. 가끔 GPS 칩이 꺼졌다 켜지면 다시 잡힙니다.';
    } else if (st.k === 'warn') {
      title = 'GPS 신호를 찾는 중이에요';
      body = '실외나 건물 창가에서 잘 잡힙니다. 실내에서는 위치가 잘 오지 않고, 가만히 서 있으면 움직임이 없어 거리도 늘지 않아요. 움직이면 잡혀요.';
    } else if (st.k === 'wait') {
      title = '위치를 확인하는 중이에요';
      body = '처음에는 몇 초 걸릴 수 있어요. 실외로 나가면 더 빨리 잡힙니다.';
    } else {
      title = '위치는 잘 잡히고 있어요';
      body = `정확도 ±${Math.round(GPS.acc || 0)}m` + (since != null ? ` · ${since}초 전에 받았어요` : '') + '.';
    }
    showModal({ title, body, buttons: [{ label: '확인', cls: 'btn-soft', onClick: closeModal }] });
  }

  function watchPermission() {
    if (!(navigator.permissions && navigator.permissions.query)) return;
    navigator.permissions.query({ name: 'geolocation' }).then((p) => {
      GPS.perm = p.state;
      updateGpsChip();
      p.onchange = () => {
        GPS.perm = p.state;
        if (p.state === 'granted') { GPS.err = 0; GPS.asked = false; }
        updateGpsChip();
      };
    }).catch(() => { });
  }

  /* ── 화면 꺼짐 ──────────────────────────────────────────── */
  async function acquireWake() {
    if (!('wakeLock' in navigator)) { S.wakeOk = false; updateWakeHint(); return; }
    try {
      S.wake = await navigator.wakeLock.request('screen');
      S.wakeOk = true;
      S.wake.addEventListener('release', () => { S.wake = null; });
    } catch (e) { S.wakeOk = false; }
    updateWakeHint();
  }
  function releaseWake() { try { if (S.wake) S.wake.release(); } catch (e) { } S.wake = null; }

  function updateWakeHint() {
    const h = $('#hint');
    if (S.status === 'idle') {
      h.hidden = false;
      h.textContent = '시작하면 화면이 꺼지지 않게 유지합니다. 1km마다 음성으로 알려 드려요.';
      return;
    }
    h.hidden = false;
    h.textContent = S.wakeOk === false
      ? '화면을 끄면 기록이 멈출 수 있어요. 화면을 켜 두세요.'
      : '화면 켜짐 유지 중 · 1km마다 음성 안내';
  }

  /* ── 달리기 흐름 ───────────────────────────────────────── */
  function movingNow() { return S.movingMs + (S.status === 'running' ? Date.now() - S.resumeAt : 0); }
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

  function resetRun() {
    S.status = 'idle'; S.start = 0; S.startWall = 0; S.resumeAt = 0; S.movingMs = 0;
    S.dist = 0; S.pts = []; S.kmDone = 0; S.accuracy = null;
    S.elapsedFrozen = null; S.halfDone = false; S.goalDone = false;
    S.arrived = false; S.dest0 = 0; S.sim = false; S.autoPaused = false;
    S.lastMoveAt = 0; S.lastKmAt = 0;
    stopSim();
    clearGuide();
    G.pts = null; G.cum = null; G.idx = 0; G.remain = null; G.dist = 0; G.failed = false; G.fitAt = 0;
    if (M.ok && M.poly) { M.poly.setPath([]); M.casing.setPath([]); if (M.shadow) M.shadow.setPath([]); }
    setFollow(true);
    if (LOCK.on) setLock(false, true);
  }

  /* ── 시작 카운트다운 ─────────────────────────────────── */
  // START를 누르면 5·4·3·2·1 뒤에 타이머와 위치 기록을 켠다.
  // 일시정지에서 이어 달릴 때는 이 단계를 건너뛴다.
  const CD = { n: 0, timer: null, endTimer: null, busy: false };

  function beep(freq, dur) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      beep.ac = beep.ac || new AC();
      const ac = beep.ac;
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime;
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (dur || 0.13));
      o.connect(g); g.connect(ac.destination);
      o.start(t0); o.stop(t0 + (dur || 0.13) + 0.03);
    } catch (e) { }
  }

  function paintCountdown(n) {
    const num = $('#cdNum'), sub = $('#cdSub');
    if (!num) return;
    if (n > 0) {
      num.classList.remove('go');
      num.textContent = String(n);
      sub.textContent = n >= 4 ? '준비하세요' : '곧 출발이에요';
    } else {
      num.classList.remove('go');
      void num.offsetWidth;
      num.classList.add('go');
      num.textContent = '출발!';
      sub.textContent = '오늘도 심장 ON';
    }
    // 숫자가 바뀔 때마다 살짝 튀어나오는 움직임을 다시 튼다
    num.style.animation = 'none';
    void num.offsetWidth;
    num.style.animation = '';
  }

  function startRun() {
    if (S.status !== 'idle' || CD.busy) return;
    primeTTS();          // 5초 카운트다운 뒤에 말하므로, 지금 탭에서 음성 엔진을 미리 풀어 둔다
    CD.busy = true;
    CD.n = 5;
    $('#countdown').hidden = false;
    paintCountdown(5);
    vibrate(40);
    beep(660);
    clearInterval(CD.timer);
    CD.timer = setInterval(() => {
      try { window.speechSynthesis.resume(); } catch (e) { }   // 카운트다운 중에도 엔진을 깨워 둔다
      CD.n -= 1;
      if (CD.n >= 1) {
        paintCountdown(CD.n);
        vibrate(30);
        beep(660);
      } else {
        clearInterval(CD.timer);
        CD.timer = null;
        paintCountdown(0);
        vibrate([60, 40, 60]);
        beep(1040, 0.22);
        CD.endTimer = setTimeout(() => endCountdown(true), 600);
      }
    }, 1000);
  }

  function endCountdown(go) {
    clearInterval(CD.timer); CD.timer = null;
    clearTimeout(CD.endTimer); CD.endTimer = null;
    CD.busy = false;
    const box = $('#countdown');
    if (box) box.hidden = true;
    if (go) startRunNow();
  }

  function startRunNow() {
    try { if (window.speechSynthesis) window.speechSynthesis.resume(); } catch (e) { }
    resetRun();
    S.status = 'running';
    S.start = Date.now();
    S.startWall = S.start;
    S.resumeAt = S.start;
    S.lastMoveAt = S.start;
    S.lastKmAt = 0;
    S.sim = !!SIM.on;
    if (S.sim) { SIM.pos = null; startSim(); } else startWatch();
    acquireWake();
    renderControls(); renderNumbers(); setStatusChip();
    const cheer = '러닝을 시작합니다. 오늘도 심장 온!';
    if (S.dest) {
      S.dest0 = (G.remain != null ? G.remain : remainM()) || 0;
      updateNeedle();
      ensureRoute(true);
      speak(`${cheer} 목적지 ${S.dest.name}까지 ${fmtM(S.dest0)}, 기록을 시작합니다.`);
    }
    tickLoop(true);
    if (!S.dest) speak(S.goal > 0 ? `${cheer} 목표 ${kmText(S.goal)}킬로미터, 기록을 시작합니다.` : cheer);
  }

  function pauseRun(silent) {
    if (S.status !== 'running') return;
    S.movingMs += Date.now() - S.resumeAt;
    S.resumeAt = 0;
    S.elapsedFrozen = Date.now() - S.start;
    S.status = 'paused';
    S.autoPaused = false;
    stopSim(); stopWatch(); releaseWake();
    renderControls(); renderNumbers(); setStatusChip(); saveActive();
    if (!silent) speak('일시정지했습니다.');
  }

  function resumeRun() {
    if (S.status !== 'paused') return;
    primeTTS();          // 계속 달리기도 탭에서 바로 시작하므로 같은 탭에서 잠금을 푼다
    S.status = 'running';
    S.resumeAt = Date.now();
    S.elapsedFrozen = null;
    S.autoPaused = false;
    S.lastMoveAt = Date.now();
    if (S.sim) startSim(); else startWatch();
    acquireWake();
    renderControls(); renderNumbers(); setStatusChip();
    tickLoop(true);
    speak('이어서 기록합니다.');
  }

  function askFinish() {
    if (S.status === 'running') {
      S.movingMs += Date.now() - S.resumeAt;
      S.resumeAt = 0;
      S.elapsedFrozen = Date.now() - S.start;
      S.status = 'paused';
      S.autoPaused = false;
      stopSim(); stopWatch(); releaseWake();
      renderControls(); renderNumbers(); setStatusChip();
    }
    const dist = S.dist, time = movingNow(), pace = avgPaceSec();
    const short = dist < 50;
    const goalOk = S.goal > 0 && dist >= S.goal * 1000;
    showModal({
      title: short ? '기록이 너무 짧아요' : (S.dest && S.arrived ? '도착! 끝낼까요?' : (goalOk ? '목표 달성! 끝낼까요?' : '달리기를 끝낼까요?')),
      body: short ? '50m가 안 돼 저장하지 않는 게 좋아요.'
        : (S.dest
          ? (S.arrived ? `목적지 ${S.dest.name}에 도착했어요.` : `목적지 ${S.dest.name}까지 ${fmtM(G.remain != null ? G.remain : remainM())} 남았어요.`)
          : (S.goal > 0 ? `목표 ${kmText(S.goal)}km 중 ${fmtDist(dist)}km 달렸어요.` : '저장하면 기록 목록에 남습니다.')),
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
          { label: '저장하고 끝내기', cls: 'btn-primary', onClick: () => { const r = finishRun(); closeModal(); if (r) showResult(r); } },
          { label: '이어서 달리기', cls: 'btn-soft', onClick: () => { closeModal(); resumeRun(); } }
        ],
      mini: short ? null : { label: '저장하지 않고 끝내기', onClick: () => { discardRun(); closeModal(); } }
    });
  }

  function finishRun() {
    if (S.status === 'idle') return null;
    const elapsed = S.elapsedFrozen != null ? S.elapsedFrozen : Date.now() - S.start;
    const moving = movingNow();
    const aShoe = S.sim ? null : activeShoe();
    const rec = {
      id: 'r' + (S.startWall || S.start),
      start: S.startWall || S.start,
      end: Date.now(),
      dist: Math.round(S.dist),
      moving: Math.round(moving),
      elapsed: Math.round(elapsed),
      goal: S.goal > 0 ? S.goal : 0,
      dest: S.dest ? { lat: S.dest.lat, lng: S.dest.lng, name: S.dest.name, arrived: !!S.arrived } : null,
      weight: getProfile().weight || null,
      sim: S.sim || undefined,
      shoe: aShoe ? aShoe.id : null,
      shoeName: aShoe ? aShoe.name : null,
      pts: S.pts.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6), Math.round(p[2])])
    };

    // 이번 기록의 1·3·5km 최고 구간과, 이전 기록 대비 신기록을 먼저 잰다
    const efforts = bestEfforts(rec.pts);
    const prevRuns = getRuns();
    rec.pr = [];
    [1000, 3000, 5000].forEach((d) => {
      const mine = efforts[d];
      if (mine == null || rec.sim) return;
      const before = bestFor(prevRuns, d);
      if (!before || mine < before.sec - 0.5) rec.pr.push(kmPrLabel(d));
    });

    // 러닝화 누적과 교체 알림
    const sh = aShoe;
    if (sh && !rec.sim) {
      const target = sh.target || 500;
      const left = target - ((sh.dist || 0) + rec.dist) / 1000;
      if (left <= 0) rec.shoeNote = `👟 ${sh.name} · 이제 교체할 때예요`;
      else if (left <= target * 0.1) rec.shoeNote = `👟 ${sh.name} · 잔여 ${left.toFixed(1)}km`;
    }

    const runs = getRuns(); runs.push(rec); setRuns(runs);
    if (sh && !rec.sim) shoeAdd(sh.id, rec.dist);
    rec.newBadges = checkBadges();
    stopSim(); stopWatch(); releaseWake(); clearActive();
    resetRun(); renderControls(); renderNumbers(); setStatusChip(); updateWakeHint();
    renderStreak(); renderBadgeBox(); renderCourses();
    loadWeather(false);
    const goalOk = (rec.goal > 0 && rec.dist >= rec.goal * 1000) || !!(rec.dest && rec.dest.arrived);
    speak(`수고하셨어요. ${(rec.dist / 1000).toFixed(2)}킬로미터, ${spokenTime(rec.moving)} 기록했어요.` +
      (goalOk ? ` 목표 ${kmText(rec.goal)}킬로미터 달성했어요.` : '') +
      (rec.pr && rec.pr.length ? ` ${rec.pr[0]} 개인 최고 기록이에요!` : ''));
    // 실내 시뮬레이션은 랭킹에 올리지 않는다
    if (RK.on && getNick() && !rec.sim) setTimeout(() => { rankSync(true).catch(() => { }); }, 600);
    return rec;
  }

  function discardRun() {
    stopSim(); stopWatch(); releaseWake(); clearActive();
    resetRun(); renderControls(); renderNumbers(); setStatusChip(); updateWakeHint();
  }

  /* ── 화면 숫자 ─────────────────────────────────────────── */
  function renderNumbers() {
    $('#dist').textContent = fmtDist(S.dist);
    const el = S.status === 'running' ? Date.now() - S.start
      : (S.elapsedFrozen != null ? S.elapsedFrozen : (S.start ? Date.now() - S.start : 0));
    $('#time').textContent = fmtClockCs(el);
    $('#pace').textContent = S.status === 'idle' ? '—' : fmtPace(avgPaceSec());
    $('#curpace').textContent = S.status === 'running' ? fmtPace(currentPaceSec()) : '—';
    renderKcal();
    renderGoal();
    setStatusChip();
    updateNeedle();
  }

  function renderKcal() {
    const km = S.dist / 1000;
    const p = getProfile();
    const k = Math.round((p.weight || 70) * km * KCAL_PER_KM_KG);
    const box = $('.kcal');
    if (!box) return;
    box.innerHTML = p.weight
      ? `<b>${k}</b> kcal`
      : `<b>${k}</b> kcal <span class="base">70kg 기준</span>`;
  }

  function renderGoal() {
    const bar = $('#goalBar'), row = $('#goalRow');
    if (!bar) return;
    if (S.status === 'idle') { bar.hidden = true; row.hidden = false; syncGoalChips(); return; }
    row.hidden = true;
    if (S.dest) {
      const r = (G.remain != null ? G.remain : remainM());
      const d0 = S.dest0 || r || 0;
      bar.hidden = false;
      bar.classList.toggle('done', S.arrived);
      const pct = (r == null || !d0) ? 0 : Math.min(100, Math.max(0, (1 - r / d0) * 100));
      $('#goalFill').style.width = pct.toFixed(1) + '%';
      $('#goalText').textContent = (S.arrived ? '도착 · ' : '목적지까지 · ') + S.dest.name;
      const h = here();
      const dir = (h && !S.arrived) ? DIR8[Math.round(bearingDeg(h, [S.dest.lat, S.dest.lng]) / 45) % 8] + ' ' : '';
      $('#goalPct').textContent = S.arrived ? '도착' : (r == null ? '—' : dir + fmtM(r));
      return;
    }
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
    chips.querySelectorAll('button').forEach((b) => b.classList.toggle('on', !S.dest && Number(b.dataset.goal) === S.goal && !custom));
    const cb = $('#goalCustom');
    cb.classList.toggle('on', !S.dest && custom);
    cb.textContent = custom ? kmText(S.goal) + 'km' : '직접';
    const gd = $('#goalDest'), gl = $('#goalDestLabel');
    if (gd) gd.classList.toggle('on', !!S.dest);
    if (gl) gl.textContent = S.dest ? (S.dest.name.length > 12 ? S.dest.name.slice(0, 12) + '…' : S.dest.name) : '목적지까지';
  }

  function setGoal(km) {
    if (S.dest) clearDest();
    S.goal = km > 0 ? Math.min(99, Math.round(km * 10) / 10) : 0;
    S.setting.goal = S.goal; saveSetting(); syncGoalChips();
  }

  function askGoalCustom() {
    showModal({
      title: '목표 거리', body: '몇 킬로미터 달릴 건가요?',
      input: { value: S.goal > 0 ? String(S.goal) : '', placeholder: '예: 7.5', step: '0.5' },
      buttons: [
        { label: '취소', cls: 'btn-soft', onClick: closeModal },
        {
          label: '정하기', cls: 'btn-primary', onClick: () => {
            const v = parseFloat(($('#goalInput') || {}).value || '');
            if (!isFinite(v) || v <= 0) { toast('숫자를 넣어 주세요'); return; }
            setGoal(v); closeModal();
          }
        }
      ]
    });
    setTimeout(() => { const i = $('#goalInput'); if (i) i.focus(); }, 120);
  }

  function tickLoop(on) {
    if (tickLoop._t) { clearInterval(tickLoop._t); tickLoop._t = null; }
    if (tickLoop._r) { cancelAnimationFrame(tickLoop._r); tickLoop._r = 0; }
    if (!on) return;
    // 경과 시간은 1/100초까지 — 매 프레임 갱신해 초침이 부드럽게 흐른다
    const step = () => {
      if (S.status !== 'running') { tickLoop._r = 0; return; }
      $('#time').textContent = fmtClockCs(Date.now() - S.start);
      tickLoop._r = requestAnimationFrame(step);
    };
    tickLoop._r = requestAnimationFrame(step);
    // 거리·페이스·목표는 1초에 한 번이면 충분하다
    tickLoop._t = setInterval(() => {
      if (S.status === 'running') {
        $('#pace').textContent = fmtPace(avgPaceSec());
        $('#curpace').textContent = fmtPace(currentPaceSec());
        renderGoal();
        autoPauseTick();
        if (S.pts.length && S.pts.length % 5 === 0) saveActive();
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
      txt.textContent = S.autoPaused ? '자동 일시정지' : '일시정지';
    } else txt.textContent = '준비';
  }

  /* ── 종료: 길게 누르기 ────────────────────────────────── */
  // 달리는 중 주머니나 손이 스칠 때 끝나지 않도록 1.25초를 눌러야 열린다.
  const hold = { t: null, p: 0, doneAt: 0 };

  function startHold() {
    if (hold.t) return;
    hold.p = 0;
    const fill = $('#stopFill');
    hold.t = setInterval(() => {
      hold.p += 4;               // 25번 × 50ms = 1.25초
      if (fill) fill.style.width = Math.min(100, hold.p) + '%';
      if (hold.p >= 100) endHold(true);
    }, 50);
  }
  function endHold(complete) {
    if (hold.t) { clearInterval(hold.t); hold.t = null; }
    const fill = $('#stopFill');
    if (fill) fill.style.width = '0%';
    const held = hold.p;
    hold.p = 0;
    if (complete) { hold.doneAt = Date.now(); askFinish(); }
    else if (held >= 14 && S.status === 'running') toast('종료는 1.2초 길게 눌러 주세요', '⏹');
  }

  function renderControls() {
    const c = $('#controls');
    const inRun = S.status !== 'idle';
    const wasRun = $('#view-run').classList.contains('running');
    $('#view-run').classList.toggle('running', inRun);
    if (wasRun !== inRun) resizeMap(80);
    if (S.status === 'idle') {
      c.innerHTML = `<button class="btn btn-primary" id="btnStart">${SVG.play}달리기 시작</button>`;
      $('#btnStart').onclick = startRun;
      $('#tabbar').hidden = false;
    } else {
      const left = S.status === 'running'
        ? `<button class="btn btn-soft" id="btnPause">${SVG.pause}일시정지</button>`
        : `<button class="btn btn-primary" id="btnResume">${SVG.play}계속 달리기</button>`;
      const hint = S.status === 'running' ? '1.2초 길게' : '탭하여 종료';
      c.innerHTML = `<div class="lockrow"><button class="lockpill${LOCK.on ? ' on' : ''}" id="btnLock" type="button">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.6" width="15" height="9.9" rx="2.6"/><path d="M8 10.6V8a4 4 0 0 1 8 0v2.6"/></svg>
          ${LOCK.on ? '화면 잠금 켜짐' : '화면 잠금'}
        </button></div>
        <div class="ctrlbtns">` + left + `<button class="btn btn-dark hold${S.status === 'running' ? '' : ' tap'}" id="btnStop" aria-label="종료">
        <span class="hfill" id="stopFill"></span>
        <span class="hcol"><span class="hmain">${SVG.stop}종료</span><em>${hint}</em></span>
      </button></div>`;
      $('#btnLock').onclick = () => setLock(!LOCK.on);
      $('#tabbar').hidden = true;
      if (S.status === 'running') $('#btnPause').onclick = () => pauseRun(false);
      else $('#btnResume').onclick = () => { if (gpsState().k === 'deny') { openGpsHelp(); return; } resumeRun(); };
      const st = $('#btnStop');
      st.addEventListener('pointerdown', (e) => {
        try { st.setPointerCapture(e.pointerId); } catch (err) { }
        startHold();
      });
      st.addEventListener('pointerup', () => endHold(false));
      st.addEventListener('pointercancel', () => endHold(false));
      // 달리는 중에는 길게 눌러야 열린다. 일시정지 상태에서는 한 번 눌러도 된다.
      st.onclick = () => {
        if (Date.now() - (hold.doneAt || 0) < 700) return;
        if (S.status === 'paused') askFinish();
      };
    }
  }

  /* ── 모달 ───────────────────────────────────────────────── */
  function showModal(o) {
    const sheet = $('#sheet');
    let html = `<h2>${o.title}</h2>${o.body ? `<p>${o.body}</p>` : ''}`;
    if (o.html) html += o.html;
    if (o.input) {
      html += `<input class="goalinput" id="goalInput" type="number" inputmode="decimal" step="${o.input.step || 0.5}" min="0.5"
        value="${o.input.value || ''}" placeholder="${o.input.placeholder || ''}">`;
    }
    if (o.grid) {
      html += '<div class="grid">' + o.grid.map((g) => `<div><span class="k">${g.k}</span><span class="v">${g.v}</span></div>`).join('') + '</div>';
    }
    html += '<div class="row">' + (o.buttons || []).map((b, i) => `<button class="btn ${b.cls}" data-i="${i}">${b.label}</button>`).join('') + '</div>';
    if (o.mini) html += `<button class="mini" data-mini="1">${o.mini.label}</button>`;
    sheet.innerHTML = html;
    (o.buttons || []).forEach((b, i) => { sheet.querySelector(`[data-i="${i}"]`).onclick = b.onClick; });
    if (o.mini) sheet.querySelector('[data-mini]').onclick = o.mini.onClick;
    if (o.after) o.after(sheet);
    $('#modal').hidden = false;
  }
  function closeModal() { $('#modal').hidden = true; }

  /* ── 음악 — 내 폰 음악 파일(IndexedDB) + 유튜브 플레이리스트 ──
     · 내 파일: 폰에 있는 MP3·M4A·WAV 등을 IndexedDB에 담아 두고 HTMLAudioElement로 재생한다.
       영상 자리가 필요 없어서 지도 위에 컴팩트한 오디오 바만 놓는다(지도가 넓어짐).
     · 유튜브: IFrame 정책상 200×200px 아래로 줄이거나 숨길 수 없어 16:9 카드로 남긴다.
     · 두 모드는 목록 시트의 '내 파일' / '유튜브' 탭으로 오간다. */
  const YT = { player: null, ready: false, playing: false, vol: 70, name: '', kind: null, list: null, video: null, errors: 0, idx: -1 };
  const MP = { open: false, timer: null, tab: 'builtin' };
  const LOC = {
    el: null, url: null, idx: -1, playing: false, repeat: 'all', shuffle: false,
    tracks: [], loaded: false, loading: null, busy: false, noIdb: false, seeking: false
  };
  const LS_MPFILE = 'runlog.mpfile.v1';
  const LOC_DB = 'runlog-audio', LOC_STORE = 'tracks';

  const fmtBytes = (n) => {
    n = Number(n) || 0;
    if (n < 1024) return Math.round(n) + 'B';
    if (n < 1048576) return Math.round(n / 1024) + 'KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + 'MB';
    return (n / 1073741824).toFixed(2) + 'GB';
  };
  const fmtPlayTime = (sec) => {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };

  /* ── 유튜브 내 플레이리스트 (localStorage) ── */
  function myTracks() {
    const v = read(LS_MYPL, []);
    if (!Array.isArray(v)) return [];
    return v.filter((t) => t && /^[A-Za-z0-9_-]{11}$/.test(String(t.vid || '')))
      .map((t, i) => ({ id: String(t.id || ('m' + i)), vid: String(t.vid), title: String(t.title || '') }));
  }
  function saveTracks(list) { write(LS_MYPL, list); }

  function addTrack(title, url) {
    const m = parseYtLink(url);
    if (!m) { toast('유튜브 링크나 영상 ID를 확인해 주세요', '🎵'); return false; }
    if (m.kind === 'list') { toast('재생목록 말고 영상 하나의 주소를 넣어 주세요', '🎵'); return false; }
    const list = myTracks();
    if (list.some((t) => t.vid === m.id)) { toast('이미 담은 곡이에요', '🎵'); return false; }
    const name = String(title || '').trim().slice(0, 60);
    list.push({ id: 'm' + Date.now().toString(36), vid: m.id, title: name || ('내 곡 ' + (list.length + 1)) });
    saveTracks(list);
    toast('내 플레이리스트에 담았어요', '🎵');
    return true;
  }

  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve(true);
    return new Promise((resolve) => {
      window.onYouTubeIframeAPIReady = () => resolve(true);
      if (!document.querySelector('script[src*="iframe_api"]')) {
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(s);
      }
      setTimeout(() => resolve(!!(window.YT && window.YT.Player)), 9000);
    });
  }

  function parseYtLink(text) {
    const s = String(text || '').trim();
    if (!s) return null;
    let m = s.match(/[?&]list=([A-Za-z0-9_-]+)/);
    if (m) return { kind: 'list', id: m[1] };
    m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
    if (m) return { kind: 'video', id: m[1] };
    m = s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/);
    if (m) return { kind: 'video', id: m[1] };
    m = s.match(/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
    if (m) return { kind: 'video', id: m[1] };
    m = s.match(/^([A-Za-z0-9_-]{11})$/);
    if (m) return { kind: 'video', id: m[1] };
    return null;
  }

  /* ── 내 폰 음악 저장소 (IndexedDB: runlog-audio/tracks) ── */
  let _locDbP = null;
  function locDb() {
    if (_locDbP) return _locDbP;
    _locDbP = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('no-idb')); return; }
      let req;
      try { req = indexedDB.open(LOC_DB, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LOC_STORE)) db.createObjectStore(LOC_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (e) { } _locDbP = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('idb-open'));
      req.onblocked = () => reject(new Error('idb-blocked'));
    }).catch((e) => { _locDbP = null; throw e; });
    return _locDbP;
  }
  function locAll() {
    return locDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(LOC_STORE, 'readonly');
      const rq = tx.objectStore(LOC_STORE).getAll();
      rq.onsuccess = () => resolve(Array.isArray(rq.result) ? rq.result : []);
      rq.onerror = () => reject(rq.error || new Error('idb-read'));
    }));
  }
  function locWrite(mode, fn) {
    return locDb().then((db) => new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction(LOC_STORE, mode); } catch (e) { reject(e); return; }
      try { fn(tx.objectStore(LOC_STORE)); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('idb-write'));
      tx.onabort = () => reject(tx.error || new Error('idb-abort'));
    }));
  }
  const locPut = (rec) => locWrite('readwrite', (st) => st.put(rec));
  const locDelete = (id) => locWrite('readwrite', (st) => st.delete(id));
  const locClearTracks = () => locWrite('readwrite', (st) => st.clear());

  function loadLocPref() {
    const v = read(LS_MPFILE, null) || {};
    if (v.repeat === 'all' || v.repeat === 'one' || v.repeat === 'off') LOC.repeat = v.repeat;
    if (typeof v.shuffle === 'boolean') LOC.shuffle = v.shuffle;
  }
  function saveLocPref() { write(LS_MPFILE, { repeat: LOC.repeat, shuffle: LOC.shuffle }); }

  function loadLocalTracks() {
    LOC.loading = locAll().then((all) => {
      LOC.noIdb = false;
      all.sort((a, b) => ((Number(a.order) || 0) - (Number(b.order) || 0)) || ((a.addedAt || 0) - (b.addedAt || 0)));
      LOC.tracks = all.filter((t) => t && t.id && t.blob);
    }).catch(() => {
      LOC.noIdb = true;
      LOC.tracks = [];
    }).then(() => {
      LOC.loaded = true; LOC.loading = null;
      if (LOC.idx >= LOC.tracks.length) LOC.idx = -1;
      if (MP.open) renderMusicBody();
      locSyncState(); locSyncProgress();
      return LOC.tracks;
    });
    return LOC.loading;
  }

  function probeDuration(f) {
    return new Promise((resolve) => {
      let u = null, a = null, done = false;
      const fin = (d) => {
        if (done) return; done = true;
        try { if (a) { a.onloadedmetadata = null; a.onerror = null; a.src = ''; } } catch (e) { }
        try { if (u) URL.revokeObjectURL(u); } catch (e) { }
        resolve(isFinite(d) && d > 0 ? d : 0);
      };
      try {
        u = URL.createObjectURL(f);
        a = new Audio();
        a.preload = 'metadata';
        a.onloadedmetadata = () => fin(a.duration);
        a.onerror = () => fin(0);
        setTimeout(() => fin(a.duration), 5000);
        a.src = u;
      } catch (e) { fin(0); }
    });
  }

  function openLocalPick() {
    const inp = $('#locPick');
    if (!inp) return;
    try { inp.value = ''; } catch (e) { }
    inp.click();
  }

  async function addLocalFiles(files) {
    const arr = Array.from(files || []).filter(Boolean);
    if (!arr.length) return;
    if (LOC.busy) { toast('아직 곡을 담는 중이에요', '⏳'); return; }
    if (LOC.noIdb) { toast('이 브라우저에서는 곡을 저장할 수 없어요', '🎵'); return; }
    const okExt = /\.(mp3|m4a|m4b|aac|wav|wave|ogg|oga|opus|flac|weba|webm|aif|aiff|wma)$/i;
    const list = arr.filter((f) => String(f.type || '').startsWith('audio/') || okExt.test(String(f.name || '')));
    if (!list.length) { toast('오디오 파일이 아니에요 (MP3 · M4A · WAV 등)', '🎵'); return; }
    LOC.busy = true;
    const tick = (txt) => { const b = $('#locAdd'); if (b) b.textContent = txt; };
    tick('담는 중…');
    toast('곡을 담는 중이에요…', '⏳');
    let added = 0, dup = 0, failed = 0, quota = false;
    try {
      const existing = await locAll().catch(() => []);
      const have = new Set(existing.map((t) => String(t.fp || '')));
      let order = existing.reduce((m, t) => Math.max(m, Number(t.order) || 0), -1) + 1;
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        tick(`담는 중… (${i + 1}/${list.length})`);
        const fp = `${f.name || ''}|${f.size || 0}|${f.lastModified || 0}`;
        if (have.has(fp)) { dup++; continue; }
        const dur = await probeDuration(f);
        const rec = {
          id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          name: String(f.name || '음악'),
          title: (String(f.name || '').replace(/\.[^.]+$/, '').trim() || ('내 곡 ' + (order + 1))).slice(0, 80),
          size: Number(f.size) || 0,
          type: String(f.type || ''),
          dur: Math.round(dur * 10) / 10,
          order: order++,
          addedAt: Date.now(),
          lastModified: Number(f.lastModified) || 0,
          fp,
          blob: f
        };
        try { await locPut(rec); added++; have.add(fp); }
        catch (e) {
          const nm = String((e && e.name) || '') + ' ' + String((e && e.message) || '');
          if (/quota|space|storage/i.test(nm)) { quota = true; break; }
          failed++;
        }
      }
    } finally {
      LOC.busy = false;
      await loadLocalTracks();
    }
    if (quota) toast('저장 공간이 부족해 여기까지만 담았어요. 곡을 줄이거나 비운 뒤 다시 해 보세요', '⚠️');
    else if (!added && dup && !failed) toast('이미 담은 곡이에요', '🎵');
    else if (added) {
      const extra = [];
      if (dup) extra.push(`이미 담긴 ${dup}곡은 건너뜀`);
      if (failed) extra.push(`${failed}곡은 담지 못함`);
      toast(`${added}곡을 담았어요${extra.length ? ' · ' + extra.join(' · ') : ''}`, '🎵');
    } else if (failed) toast('곡을 담지 못했어요', '🎵');
  }

  /* ── 내 폰 음악 재생기 (HTMLAudioElement + Media Session) ── */
  function locDurOf() {
    const a = LOC.el;
    if (a && isFinite(a.duration) && a.duration > 0) return a.duration;
    const t = LOC.idx >= 0 ? LOC.tracks[LOC.idx] : null;
    return (t && t.dur) || 0;
  }

  function locEnsureAudio() {
    if (LOC.el) return LOC.el;
    const a = new Audio();
    a.preload = 'auto';
    a.volume = 1;
    a.addEventListener('play', () => { LOC.playing = true; locSyncState(); });
    a.addEventListener('pause', () => { LOC.playing = false; locSyncState(); });
    a.addEventListener('ended', () => { LOC.playing = false; locOnEnded(); });
    a.addEventListener('timeupdate', locSyncProgress);
    a.addEventListener('loadedmetadata', () => { locSyncProgress(); locSyncState(); });
    a.addEventListener('durationchange', locSyncProgress);
    a.addEventListener('error', () => {
      const s = String((LOC.el && (LOC.el.currentSrc || LOC.el.src)) || '');
      if (!/^blob:/.test(s)) return;
      toast('이 곡은 재생할 수 없어요. 다른 곡을 골라 주세요', '🎵');
      LOC.playing = false; locSyncState();
    });
    LOC.el = a;
    return a;
  }

  function locDetach() {
    const a = LOC.el;
    if (a) {
      try { a.pause(); } catch (e) { }
      try { a.removeAttribute('src'); a.load(); } catch (e) { }
    }
    if (LOC.url) { try { URL.revokeObjectURL(LOC.url); } catch (e) { } LOC.url = null; }
    LOC.idx = -1; LOC.playing = false; LOC.seeking = false;
    locSyncState(); locSyncProgress();
  }

  function playLocal(i, opts) {
    opts = opts || {};
    const list = LOC.tracks;
    if (!list.length) { toast('먼저 폰에서 음악 파일을 골라 주세요', '🎵'); return; }
    const n = ((Math.round(Number(i) || 0) % list.length) + list.length) % list.length;
    const t = list[n];
    if (!t || !t.blob) return;
    if (YT.player) { try { YT.player.pauseVideo(); } catch (e) { } destroyPlayer(); }
    if (BIL.el && BIL.playing) { try { BIL.el.pause(); } catch (e) { } }
    if (MP.tab !== 'file') { MP.tab = 'file'; S.setting.mplTab = 'file'; S.setting.mplV = 1; saveSetting(); applyTabUI(); }
    const a = locEnsureAudio();
    if (LOC.url) { try { URL.revokeObjectURL(LOC.url); } catch (e) { } }
    LOC.url = URL.createObjectURL(t.blob);
    LOC.idx = n;
    try { a.pause(); } catch (e) { }
    a.src = LOC.url;
    try { a.currentTime = 0; } catch (e) { }
    a.volume = ducked ? 0.15 : 1;
    if (!opts.paused) {
      let p;
      try { p = a.play(); } catch (e) { p = null; }
      if (p && p.catch) p.catch(() => {
        LOC.playing = false; locSyncState();
        toast('재생을 시작하지 못했어요. 재생 버튼을 눌러 주세요', '🎵');
      });
    }
    S.setting.music = 'file:' + t.id; saveSetting();
    locSyncProgress(); locSyncState();
    if (MP.open) renderMusicBody();
  }

  function locResume() {
    if (!LOC.tracks.length) return;
    const a = LOC.el;
    if (LOC.idx < 0 || !a || !a.getAttribute('src')) { playLocal(0); return; }
    let p;
    try { p = a.play(); } catch (e) { p = null; }
    if (p && p.catch) p.catch(() => { });
  }

  function locToggle() {
    if (!LOC.tracks.length) { openLocalPick(); return; }
    const a = LOC.el;
    if (LOC.idx < 0 || !a || !a.getAttribute('src')) { playLocal(0); return; }
    if (a.paused) {
      let p;
      try { p = a.play(); } catch (e) { p = null; }
      if (p && p.catch) p.catch(() => { toast('재생하지 못했어요', '🎵'); });
    } else { try { a.pause(); } catch (e) { } }
  }

  function locRestart() {
    const a = LOC.el;
    if (!a || LOC.idx < 0) { playLocal(Math.max(0, LOC.idx)); return; }
    try { a.currentTime = 0; } catch (e) { }
    let p;
    try { p = a.play(); } catch (e) { p = null; }
    if (p && p.catch) p.catch(() => { });
  }

  function locPrev() {
    const list = LOC.tracks;
    if (!list.length) return;
    if (LOC.idx < 0) { playLocal(0); return; }
    playLocal(LOC.idx - 1);
  }

  function locNext(auto) {
    const list = LOC.tracks;
    if (!list.length) return;
    if (LOC.idx < 0) { playLocal(0); return; }
    if (auto && LOC.repeat === 'one') { locRestart(); return; }
    let n;
    if (LOC.shuffle && list.length > 1) {
      do { n = Math.floor(Math.random() * list.length); } while (n === LOC.idx);
    } else {
      n = LOC.idx + 1;
      if (n >= list.length) {
        if (auto && LOC.repeat === 'off') { LOC.playing = false; locSyncState(); locSyncProgress(); return; }
        n = 0;
      }
    }
    playLocal(n);
  }

  function locOnEnded() {
    if (!LOC.tracks.length || LOC.idx < 0) { locSyncState(); return; }
    if (LOC.repeat === 'one') { locRestart(); return; }
    locNext(true);
  }

  async function removeLocalTrack(id) {
    const cur = LOC.idx >= 0 ? LOC.tracks[LOC.idx] : null;
    const curId = cur ? cur.id : null;
    id = String(id);
    try { await locDelete(id); } catch (e) { toast('곡을 빼지 못했어요', '🎵'); return; }
    await loadLocalTracks();
    if (curId && curId !== id) {
      LOC.idx = LOC.tracks.findIndex((t) => t.id === curId);
      if (LOC.idx < 0) locDetach();
    } else if (curId && curId === id) {
      locDetach();
      if (LOC.tracks.length) playLocal(0);
    }
    if (MP.open) renderMusicBody();
    locSyncState(); locSyncProgress();
    toast(LOC.tracks.length ? '곡을 뺐어요' : '내 폰 음악을 다 비웠어요', '🎵');
  }

  function askClearLocal() {
    if (!LOC.tracks.length) return;
    const total = LOC.tracks.reduce((s, t) => s + (t.size || 0), 0);
    showModal({
      title: '내 폰 음악을 모두 비울까요?',
      body: `담아 둔 ${LOC.tracks.length}곡(${fmtBytes(total)})을 이 기기에서 지워요. 폰에 있는 원본 파일은 그대로예요.`,
      buttons: [
        { label: '그만두기', cls: 'btn-soft', onClick: closeModal },
        {
          label: '전체 비우기', cls: 'btn-primary', onClick: async () => {
            closeModal();
            try { await locClearTracks(); } catch (e) { toast('비우지 못했어요', '🎵'); return; }
            await loadLocalTracks();
            locDetach();
            if (MP.open) renderMusicBody();
            locSyncState(); locSyncProgress();
            toast('내 폰 음악을 모두 비웠어요', '🎵');
          }
        }
      ]
    });
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      let meta = null, state = 'none';
      if (MP.tab === 'builtin') {
        const t = bilTrack();
        meta = { title: `${t.title} (${t.bpm} BPM)`, artist: '심장 ON', album: '기본 러닝 음악' };
        state = BIL.playing ? 'playing' : 'paused';
      } else if (MP.tab === 'file' && LOC.idx >= 0 && LOC.tracks[LOC.idx]) {
        const t = LOC.tracks[LOC.idx];
        meta = { title: t.title || t.name || '내 음악', artist: '심장ON', album: '내 폰 음악' };
        state = LOC.playing ? 'playing' : 'paused';
      } else if (MP.tab === 'yt' && YT.player && YT.kind) {
        meta = { title: YT.name || '유튜브 음악', artist: '심장ON', album: '유튜브' };
        state = YT.playing ? 'playing' : 'paused';
      }
      if (meta && typeof MediaMetadata === 'function') {
        const artwork = [];
        try { artwork.push({ src: new URL('./icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }); } catch (e) { }
        ms.metadata = new MediaMetadata({ title: meta.title, artist: meta.artist, album: meta.album, artwork });
      } else if (!meta) {
        ms.metadata = null;
      }
      try { ms.playbackState = state; } catch (e) { }
    } catch (e) { }
  }

  function initMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const on = (a, fn) => { try { ms.setActionHandler(a, fn); } catch (e) { } };
    on('play', () => {
      if (MP.tab === 'builtin') bilResume();
      else if (MP.tab === 'file') locResume();
      else if (YT.player) { try { YT.player.playVideo(); } catch (e) { } }
    });
    on('pause', () => {
      if (MP.tab === 'builtin') { if (BIL.el && BIL.playing) { try { BIL.el.pause(); } catch (e) { } } }
      else if (MP.tab === 'file') { if (LOC.el && LOC.playing) { try { LOC.el.pause(); } catch (e) { } } }
      else if (YT.player) { try { YT.player.pauseVideo(); } catch (e) { } }
    });
    on('previoustrack', () => {
      if (MP.tab === 'builtin') bilPrev();
      else if (MP.tab === 'file') locPrev();
      else if (YT.player) musicPrev();
    });
    on('nexttrack', () => {
      if (MP.tab === 'builtin') bilNext();
      else if (MP.tab === 'file') locNext(false);
      else if (YT.player) musicNext(false);
    });
    on('seekto', (d) => {
      if (!d || typeof d.seekTime !== 'number') return;
      if (MP.tab === 'builtin' && BIL.el) { try { BIL.el.currentTime = d.seekTime; } catch (e) { } }
      else if (MP.tab === 'file' && LOC.el) { try { LOC.el.currentTime = d.seekTime; } catch (e) { } }
      else if (MP.tab === 'yt' && YT.player) { try { YT.player.seekTo(d.seekTime, true); } catch (e) { } }
    });
    on('seekbackward', (d) => {
      const off = (d && d.seekOffset) || 10;
      if (MP.tab === 'builtin' && BIL.el) { try { BIL.el.currentTime = Math.max(0, BIL.el.currentTime - off); } catch (e) { } }
      else if (MP.tab === 'file' && LOC.el) { try { LOC.el.currentTime = Math.max(0, LOC.el.currentTime - off); } catch (e) { } }
    });
    on('seekforward', (d) => {
      const off = (d && d.seekOffset) || 10;
      if (MP.tab === 'builtin' && BIL.el) { try { BIL.el.currentTime = Math.min(bilDurOf() || 1e9, BIL.el.currentTime + off); } catch (e) { } }
      else if (MP.tab === 'file' && LOC.el) { try { LOC.el.currentTime = Math.min(locDurOf() || 1e9, LOC.el.currentTime + off); } catch (e) { } }
    });
  }

  function locSyncState() {
    const fab = $('#mplFile');
    if (fab) fab.classList.toggle('playing', !!LOC.playing);
    const btn = $('#fabPlay');
    if (btn) {
      btn.setAttribute('aria-label', LOC.playing ? '일시정지' : '재생');
      btn.title = LOC.playing ? '일시정지' : '재생';
    }
    const t = $('#fabTitle'), s = $('#fabSub');
    const list = LOC.tracks, cur = LOC.idx >= 0 ? list[LOC.idx] : null;
    if (t && s) {
      if (!list.length) { t.textContent = '내 폰 음악'; s.textContent = '폰에서 음악 파일을 골라 주세요'; }
      else if (!cur) { t.textContent = '내 폰 음악'; s.textContent = `${list.length}곡 · 곡을 골라 주세요`; }
      else {
        t.textContent = cur.title || cur.name || ('내 곡 ' + (LOC.idx + 1));
        s.textContent = `${LOC.idx + 1} / ${list.length}곡 · ${LOC.playing ? '재생 중' : '잠시 멈춤'}`;
      }
    }
    const rp = $('#fabRepeat'), sh = $('#fabShuffle'), one = $('#fabRepOne');
    if (rp) {
      rp.classList.toggle('on', LOC.repeat !== 'off');
      rp.setAttribute('aria-pressed', LOC.repeat !== 'off' ? 'true' : 'false');
      const label = LOC.repeat === 'one' ? '한 곡 반복' : LOC.repeat === 'all' ? '전체 반복' : '반복 끔';
      rp.setAttribute('aria-label', label); rp.title = label;
    }
    if (one) one.hidden = LOC.repeat !== 'one';
    if (sh) {
      sh.classList.toggle('on', LOC.shuffle);
      sh.setAttribute('aria-pressed', LOC.shuffle ? 'true' : 'false');
      sh.title = LOC.shuffle ? '셔플 켜짐' : '셔플';
    }
    updateMediaSession();
  }

  function locSyncProgress() {
    const a = LOC.el;
    const cur = a && isFinite(a.currentTime) ? a.currentTime : 0;
    const dur = locDurOf();
    const c = $('#fabCur'), d = $('#fabDur'), seek = $('#fabSeek');
    if (c) c.textContent = fmtPlayTime(cur);
    if (d) d.textContent = fmtPlayTime(dur);
    if (seek) {
      seek.disabled = !(LOC.idx >= 0);
      if (!LOC.seeking) {
        const pct = dur > 0 ? Math.max(0, Math.min(100, cur / dur * 100)) : 0;
        seek.value = dur > 0 ? Math.round(pct * 10) : 0;
        seek.style.setProperty('--p', pct.toFixed(1) + '%');
      }
    }
  }

  /* ── 기본 음악 — 앱에 들어 있는 무료 한국어 보컬 러닝 노래 10곡 (영상 창 없음, HTMLAudioElement) ──
     장르마다 다른 오리지널 보컬 노래라 광고·유튜브 없이 바로 재생되고, 저장소 안에 함께 있어 오프라인에서도 들린다.
     BPM이 낮은 순(102 → 150)으로 담았다. ── */
  const BUILTIN = [
    { id: 'hiphop', file: 'audio/01-hiphop-102.mp3', title: '아침 그루브', short: '그루브', bpm: 102, dur: 88, genre: '그루브 힙합', vocal: '남성' },
    { id: 'jazz', file: 'audio/02-jazz-112.mp3', title: '재즈 스텝', short: '재즈', bpm: 112, dur: 89, genre: '애시드 재즈', vocal: '여성' },
    { id: 'acoustic', file: 'audio/03-acoustic-118.mp3', title: '바람의 길', short: '포크', bpm: 118, dur: 88, genre: '어쿠스틱 포크', vocal: '남성' },
    { id: 'funk', file: 'audio/04-funk-120.mp3', title: '펑키 부기', short: '펑크', bpm: 120, dur: 90, genre: '디스코 펑크', vocal: '여성' },
    { id: 'afro', file: 'audio/05-afro-122.mp3', title: '아프로 비트', short: '아프로', bpm: 122, dur: 89, genre: '아프로비트', vocal: '남성' },
    { id: 'house', file: 'audio/06-house-126.mp3', title: '선라이즈 하우스', short: '하우스', bpm: 126, dur: 88, genre: '트로피컬 하우스', vocal: '여성' },
    { id: 'latin', file: 'audio/07-latin-128.mp3', title: '라틴 불꽃', short: '라틴', bpm: 128, dur: 90, genre: '라틴 팝', vocal: '남성' },
    { id: 'kpop', file: 'audio/08-kpop-134.mp3', title: '기분 업', short: '케이팝', bpm: 134, dur: 95, genre: '업비트 댄스 팝', vocal: '여성' },
    { id: 'trance', file: 'audio/09-trance-138.mp3', title: '별빛 질주', short: '트랜스', bpm: 138, dur: 89, genre: '업리프팅 트랜스', vocal: '여성' },
    { id: 'rock', file: 'audio/10-rock-150.mp3', title: '끝까지 질주', short: '록', bpm: 150, dur: 87, genre: '에너지 펑크 록', vocal: '남성' }
  ];
  const BIL = { el: null, idx: 0, playing: false, loaded: false, loop: true, vol: 1, seeking: false };
  const LS_BIL = 'runlog.builtin.v1';

  function loadBuiltinPref() {
    const v = read(LS_BIL, null) || {};
    if (typeof v.loop === 'boolean') BIL.loop = v.loop;
    if (typeof v.vol === 'number' && v.vol >= 0 && v.vol <= 1) BIL.vol = v.vol;
    // 저장된 곡 ID가 있으면 그 곡으로. 지워진 옛 곡 ID(warmup/jog/power/sprint 등)거나 범위 밖이면 1번 곡으로 안전하게.
    let idx = -1;
    if (typeof v.id === 'string') idx = BUILTIN.findIndex((t) => t.id === v.id);
    else if (typeof v.idx === 'number' && v.idx >= 0 && v.idx < BUILTIN.length) idx = Math.floor(v.idx);
    BIL.idx = idx >= 0 ? idx : 0;
    if (idx < 0 && (typeof v.id === 'string' || typeof v.idx === 'number')) saveBuiltinPref();
  }
  function saveBuiltinPref() { write(LS_BIL, { idx: BIL.idx, id: bilTrack().id, loop: BIL.loop, vol: BIL.vol }); }

  function bilTrack() { return BUILTIN[BIL.idx] || BUILTIN[0]; }
  function bilRenderChips() {
    const pick = $('#bilPick');
    if (!pick) return;
    pick.innerHTML = BUILTIN.map((t, i) =>
      `<button class="bil-chip${i === BIL.idx ? ' on' : ''}" data-i="${i}" aria-label="${escapeHtml(t.bpm + ' BPM ' + t.genre + ' ' + t.title + ' · ' + t.vocal + ' 보컬')}"><b>${t.bpm}</b>${escapeHtml(t.short)}</button>`).join('');
  }
  function bilDurOf() {
    const a = BIL.el;
    if (a && isFinite(a.duration) && a.duration > 0) return a.duration;
    return bilTrack().dur || 0;
  }
  function bilApplyVol() {
    const a = BIL.el;
    if (!a) return;
    try { a.volume = Math.max(0, Math.min(1, BIL.vol * (ducked ? 0.15 : 1))); } catch (e) { }
  }
  function bilEnsureAudio() {
    if (BIL.el) return BIL.el;
    const a = new Audio();
    a.preload = 'auto';
    a.volume = BIL.vol;
    a.addEventListener('play', () => { BIL.playing = true; bilSyncState(); });
    a.addEventListener('pause', () => { BIL.playing = false; bilSyncState(); });
    a.addEventListener('ended', () => { BIL.playing = false; bilSyncState(); bilOnEnded(); });
    a.addEventListener('timeupdate', bilSyncProgress);
    a.addEventListener('loadedmetadata', () => { bilSyncProgress(); bilSyncState(); });
    a.addEventListener('durationchange', bilSyncProgress);
    a.addEventListener('error', () => {
      if (!a.dataset.tid) return;
      BIL.playing = false; bilSyncState();
      toast('기본 음악을 불러오지 못했어요. 잠시 뒤 다시 해 보세요', '🎵');
    });
    BIL.el = a;
    return a;
  }
  function bilPauseOthers() {
    if (YT.player) { try { YT.player.pauseVideo(); } catch (e) { } destroyPlayer(); }
    if (LOC.el && LOC.playing) { try { LOC.el.pause(); } catch (e) { } }
  }
  function playBuiltin(i, opts) {
    opts = opts || {};
    const n = ((Math.round(Number(i) || 0) % BUILTIN.length) + BUILTIN.length) % BUILTIN.length;
    const t = BUILTIN[n];
    bilPauseOthers();
    if (MP.tab !== 'builtin') { MP.tab = 'builtin'; S.setting.mplTab = 'builtin'; S.setting.mplV = 1; saveSetting(); applyTabUI(); }
    const a = bilEnsureAudio();
    const same = a.dataset.tid === t.id && !!a.getAttribute('src');
    BIL.idx = n;
    if (!same) {
      a.src = './' + t.file;
      a.dataset.tid = t.id;
      try { a.currentTime = 0; } catch (e) { }
    } else if (opts.restart) { try { a.currentTime = 0; } catch (e) { } }
    BIL.loaded = true;
    bilApplyVol();
    if (!opts.paused) {
      let p;
      try { p = a.play(); } catch (e) { p = null; }
      if (p && p.catch) p.catch(() => {
        BIL.playing = false; bilSyncState();
        toast('재생을 시작하지 못했어요. 재생 버튼을 다시 눌러 주세요', '🎵');
      });
    }
    S.setting.music = 'builtin:' + t.id; saveSetting();
    saveBuiltinPref();
    bilSyncProgress(); bilSyncState();
    if (MP.open) renderMusicBody();
  }
  function bilResume() {
    const a = BIL.el;
    if (!BIL.loaded || !a || !a.getAttribute('src')) { playBuiltin(BIL.idx); return; }
    let p; try { p = a.play(); } catch (e) { p = null; }
    if (p && p.catch) p.catch(() => { toast('재생하지 못했어요', '🎵'); });
  }
  function bilToggle() {
    const a = BIL.el;
    if (!BIL.loaded || !a || !a.getAttribute('src')) { playBuiltin(BIL.idx); return; }
    if (a.paused) bilResume();
    else { try { a.pause(); } catch (e) { } }
  }
  function bilPrev() {
    if (!BIL.loaded) { playBuiltin(BIL.idx); return; }
    playBuiltin(BIL.idx - 1, { restart: true });
  }
  function bilNext() {
    if (!BIL.loaded) { playBuiltin(BIL.idx); return; }
    playBuiltin(BIL.idx + 1);
  }
  function bilOnEnded() {
    if (!BIL.loaded) return;
    if (BIL.loop || BIL.idx < BUILTIN.length - 1) playBuiltin(BIL.idx + 1);
    else { BIL.playing = false; bilSyncState(); bilSyncProgress(); toast('기본 음악을 끝까지 들었어요', '🎵'); }
  }
  function stopBuiltinMusic() {
    if (BIL.el) { try { BIL.el.pause(); } catch (e) { } }
    hideMusicPanel();
    bilSyncState();
    toast('음악을 멈췄어요. 화면을 끄고 달릴 땐 폰 음악 앱을 켜 두세요', '⏹');
  }
  function bilSyncState() {
    const bar = $('#mplBi');
    if (bar) bar.classList.toggle('playing', !!BIL.playing);
    const btn = $('#bilPlay');
    if (btn) {
      btn.setAttribute('aria-label', BIL.playing ? '일시정지' : '재생');
      btn.title = BIL.playing ? '일시정지' : '재생';
    }
    const t = bilTrack();
    const tt = $('#bilTitle'), ss = $('#bilSub');
    if (tt) tt.textContent = t.title;
    const meta = `${t.bpm} BPM · ${t.genre} · ${t.vocal}`;
    if (ss) ss.textContent = BIL.loaded && !BIL.playing ? `잠시 멈춤 · ${t.bpm} BPM · ${t.genre}` : meta;
    const lp = $('#bilLoop');
    if (lp) {
      lp.classList.toggle('on', BIL.loop);
      lp.setAttribute('aria-pressed', BIL.loop ? 'true' : 'false');
      const label = BIL.loop ? '연속 반복 켜짐' : '연속 반복 꺼짐';
      lp.setAttribute('aria-label', label); lp.title = label;
    }
    const pick = $('#bilPick');
    document.querySelectorAll('#bilPick .bil-chip').forEach((c) => {
      const on = Number(c.dataset.i) === BIL.idx;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
      // 고른 칩이 가로 스크롤 밖에 있으면 가운데로 보이게 옮긴다
      if (on && pick && pick.offsetParent !== null) {
        try {
          const cr = c.getBoundingClientRect(), pr = pick.getBoundingClientRect();
          pick.scrollLeft += (cr.left - pr.left) - (pick.clientWidth - cr.width) / 2;
        } catch (e) { }
      }
    });
    updateMediaSession();
  }
  function bilSyncProgress() {
    const a = BIL.el;
    const cur = a && isFinite(a.currentTime) ? a.currentTime : 0;
    const dur = bilDurOf();
    const c = $('#bilCur'), d = $('#bilDur'), seek = $('#bilSeek');
    if (c) c.textContent = fmtPlayTime(cur);
    if (d) d.textContent = fmtPlayTime(dur);
    if (seek) {
      seek.disabled = !BIL.loaded;
      if (!BIL.seeking) {
        const pct = dur > 0 ? Math.max(0, Math.min(100, cur / dur * 100)) : 0;
        seek.value = dur > 0 ? Math.round(pct * 10) : 0;
        seek.style.setProperty('--p', pct.toFixed(1) + '%');
      }
    }
  }

  /* ── 패널 — 접힌(dock) 상태는 달리기 화면 맨 위 칸에 흐름으로 놓인다(지도를 덮지 않는다).
     목록을 열면(open) 화면 아래에서 올라오는 시트가 된다. ── */
  function placeMusicPanel() {
    const p = $('#musicPanel');
    const run = $('#view-run');
    if (run) run.classList.toggle('has-music', !!p && !p.hidden);
    const card = $('#mplCard');
    if (card) { card.style.bottom = ''; card.style.top = ''; }
  }

  function applyTabUI() {
    const p = $('#musicPanel');
    if (!p) return;
    p.dataset.tab = MP.tab;
    const vid = $('#mplVideo'), bar = p.querySelector('.mpl-bar'), file = $('#mplFile'), bi = $('#mplBi');
    if (vid) vid.hidden = MP.tab !== 'yt';
    if (bar) bar.hidden = MP.tab !== 'yt';
    if (file) file.hidden = MP.tab !== 'file';
    if (bi) bi.hidden = MP.tab !== 'builtin';
    document.querySelectorAll('.mpl-tab').forEach((b) => {
      const on = b.dataset.tab === MP.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function hasMusicLoaded() {
    if (MP.tab === 'builtin') return !!(BIL.el && BIL.loaded && BIL.el.getAttribute('src')) || !!BIL.playing;
    if (MP.tab === 'file') return !!(LOC.el && LOC.idx >= 0 && LOC.el.getAttribute('src')) || !!LOC.playing;
    return !!YT.player;
  }

  function showMusicPanel(mode) {
    const p = $('#musicPanel');
    if (!p) return;
    p.hidden = false;
    MP.open = mode === 'open';
    p.classList.toggle('open', MP.open);
    p.classList.toggle('dock', !MP.open);
    const lb = $('#mplList'), fl = $('#fabList'), bl = $('#bilList');
    if (lb) lb.textContent = MP.open ? '접기' : '목록';
    if (fl) fl.textContent = MP.open ? '접기' : '목록';
    if (bl) bl.textContent = MP.open ? '접기' : '목록';
    applyTabUI();
    if (MP.open) renderMusicBody();
    placeMusicPanel();
    resizeMap(80);          // 음악 칸이 생기거나 사라지면 지도 크기도 다시 잡는다
  }

  function hideMusicPanel() {
    const p = $('#musicPanel');
    MP.open = false;
    clearInterval(MP.timer); MP.timer = null;
    if (p) { p.hidden = true; p.classList.remove('open', 'dock'); }
    placeMusicPanel();
    resizeMap(80);
  }

  function setTab(tab, opts) {
    opts = opts || {};
    if (tab !== 'yt' && tab !== 'file') tab = 'builtin';
    const prev = MP.tab;
    MP.tab = tab;
    if (S.setting.mplTab !== tab) { S.setting.mplTab = tab; S.setting.mplV = 1; if (!opts.silent) saveSetting(); }
    if (tab === 'file') {
      // 유튜브 플레이어는 숨겨 두지 않고 내린다(임베드 플레이어 200px 정책). 기본 음악은 잠시 멈춘다(한 번에 한 소리만).
      if (YT.player) {
        try { if (YT.playing) YT.player.pauseVideo(); } catch (e) { }
        destroyPlayer();
      }
      if (BIL.el && BIL.playing) { try { BIL.el.pause(); } catch (e) { } }
    } else if (tab === 'builtin') {
      if (YT.player) {
        try { if (YT.playing) YT.player.pauseVideo(); } catch (e) { }
        destroyPlayer();
      }
      if (LOC.el && LOC.playing) { try { LOC.el.pause(); } catch (e) { } }
    } else {
      // 유튜브로 바꿀 때는 내 폰 음악과 기본 음악을 잠시 멈춘다(한 번에 한 소리만).
      if (LOC.el && LOC.playing) { try { LOC.el.pause(); } catch (e) { } }
      if (BIL.el && BIL.playing) { try { BIL.el.pause(); } catch (e) { } }
    }
    applyTabUI();
    updateMusicBar();
    if (MP.open) renderMusicBody();
    if (prev !== tab) { placeMusicPanel(); resizeMap(80); }
  }

  function updateMusicBar() {
    const t = $('#mplTitle'), s = $('#mplSub');
    if (t && s) {
      if (!YT.player) { t.textContent = '내 음악'; s.textContent = '플레이리스트에서 곡을 골라 주세요'; }
      else if (YT.kind === 'my') {
        const list = myTracks();
        t.textContent = YT.name || '내 음악';
        s.textContent = `${Math.max(1, YT.idx + 1)} / ${list.length}곡 · 다음 곡 자동${YT.playing ? '' : ' · 잠시 멈춤'}`;
      } else if (YT.kind === 'list') {
        t.textContent = YT.name || '추천 플레이리스트';
        s.textContent = YT.playing ? '재생 중 · 한 곡씩' : '잠시 멈춤';
      } else {
        t.textContent = YT.name || '내 영상';
        s.textContent = YT.playing ? '재생 중 · 한 곡 반복' : '잠시 멈춤';
      }
    }
    locSyncState();
    locSyncProgress();
    bilSyncState();
    bilSyncProgress();
  }

  function createPlayer(kind, payload) {
    const host = $('#ytPlayer');
    if (!host) return;
    const vars = { autoplay: 1, controls: 1, playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin };
    const opts = {
      host: 'https://www.youtube-nocookie.com',
      width: '100%', height: '100%',
      playerVars: vars,
      events: {
        onReady: (e) => {
          YT.ready = true;
          try { e.target.setVolume(YT.vol); e.target.playVideo(); } catch (err) { }
        },
        onStateChange: (e) => {
          YT.playing = e.data === 1 || e.data === 3;
          if (e.data === 1) YT.errors = 0;
          if (e.data === 0) musicNext(true);      // 끝나면 다음 곡으로 이어서
          updateMusicBar();
        },
        onError: (e) => {
          const code = e && e.data;
          YT.errors++;
          if (YT.errors <= 3) { musicNext(true); return; }   // 막힌 영상은 건너뛴다
          toast(code === 101 || code === 150 ? '이 영상은 퍼가기가 막혀 있어요' : '재생이 안 돼요. 다른 곡을 넣어 주세요', '🎵');
        }
      }
    };
    if (kind === 'list') { vars.listType = 'playlist'; vars.list = payload; }
    else opts.videoId = kind === 'my' ? (myTracks()[YT.idx] || {}).vid : payload;
    if (!opts.videoId && kind !== 'list') return;
    try {
      YT.player = new window.YT.Player('ytPlayer', opts);
      const v = $('#mplVideo');
      if (v) v.classList.add('has-player');
    } catch (e) { toast('음악을 불러오지 못했어요. 잠시 뒤 다시 해 보세요.', '🎵'); }
  }

  async function musicPlay(kind, payload, name) {
    if (MP.tab !== 'yt') {
      if (LOC.el && LOC.playing) { try { LOC.el.pause(); } catch (e) { } }
      if (BIL.el && BIL.playing) { try { BIL.el.pause(); } catch (e) { } }
      MP.tab = 'yt'; S.setting.mplTab = 'yt'; S.setting.mplV = 1; saveSetting(); applyTabUI();
    }
    if (!MP.open && !YT.player) showMusicPanel('dock');
    const ok = await loadYT();
    if (!ok) { toast('유튜브를 불러오지 못했어요', '🎵'); return; }
    YT.errors = 0;
    YT.kind = kind;
    YT.name = name || '';
    YT.list = kind === 'list' ? payload : null;
    YT.video = kind === 'video' ? payload : null;
    YT.idx = kind === 'my' ? Number(payload) : -1;
    const cur = kind === 'my' ? (myTracks()[YT.idx] || {}).vid : payload;
    if (cur) { S.setting.music = kind + ':' + cur; saveSetting(); }

    if (YT.player && YT.player.loadVideoById) {
      // 플레이어를 새로 만들지 않고 그대로 이어 쓴다 (끊김 없이)
      try {
        YT.player.setVolume(YT.vol);
        if (kind === 'my') YT.player.loadVideoById(cur);
        else if (kind === 'list') YT.player.loadPlaylist({ list: payload, listType: 'playlist', index: 0, startSeconds: 0 });
        else YT.player.loadVideoById(payload);
        YT.player.playVideo();
      } catch (e) { toast('음악을 틀지 못했어요', '🎵'); }
    } else {
      createPlayer(kind, payload);
    }
    updateMusicBar();
    if (MP.open) renderMusicBody();
  }

  function playMy(i) {
    const list = myTracks();
    if (!list.length) { toast('플레이리스트에 곡이 없어요', '🎵'); return; }
    const n = ((i % list.length) + list.length) % list.length;
    musicPlay('my', n, list[n].title || ('내 곡 ' + (n + 1)));
  }

  function musicNext(auto) {
    if (YT.kind === 'my') {
      const list = myTracks();
      if (!list.length) return;
      playMy(YT.idx + 1);   // 마지막 곡 뒤에는 처음 곡으로 돌아 계속 튼다
      return;
    }
    if (!YT.player) return;
    try {
      if (YT.kind === 'list') { if (auto) YT.player.playVideoAt(0); else YT.player.nextVideo(); }
      else { YT.player.seekTo(0); YT.player.playVideo(); }
    } catch (e) { }
  }

  function musicPrev() {
    if (YT.kind === 'my') { playMy(YT.idx - 1); return; }
    if (!YT.player) return;
    try {
      if (YT.kind === 'list') YT.player.previousVideo();
      else { YT.player.seekTo(0); YT.player.playVideo(); }
    } catch (e) { }
  }

  function destroyPlayer() {
    try { if (YT.player && YT.player.destroy) YT.player.destroy(); } catch (e) { }
    YT.player = null; YT.ready = false; YT.playing = false; YT.errors = 0;
    YT.kind = null; YT.list = null; YT.video = null; YT.idx = -1; YT.name = '';
    const v = $('#mplVideo');
    if (v) { v.classList.remove('has-player'); v.innerHTML = '<div id="ytPlayer"></div><div class="mpl-ph"><span>🎧</span><b>곡을 고르면<br>여기서 재생돼요</b></div>'; }
    updateMediaSession();
  }

  function musicStop() {
    try { if (YT.player && YT.player.stopVideo) YT.player.stopVideo(); } catch (e) { }
    destroyPlayer();
    hideMusicPanel();
    updateMusicBar();
    toast('음악을 멈췄어요. 화면을 끄고 달릴 땐 폰 음악 앱을 켜 두세요', '⏹');
  }

  function stopFileMusic() {
    if (LOC.el) { try { LOC.el.pause(); } catch (e) { } }
    hideMusicPanel();
    locSyncState();
    toast('음악을 멈췄어요. 화면을 끄고 달릴 땐 폰 음악 앱을 켜 두세요', '⏹');
  }

  function fillQuotaLine() {
    const el = $('#locQuota');
    if (!el) return;
    el.textContent = '';
    if (!navigator.storage || !navigator.storage.estimate) return;
    navigator.storage.estimate().then((est) => {
      const now = $('#locQuota');
      if (!now || !est || !est.quota) return;
      now.textContent = `앱 저장 공간: ${fmtBytes(est.quota)} 중 ${fmtBytes(est.usage || 0)} 사용 중`;
    }).catch(() => { });
  }

  function renderLocalBody(body) {
    const list = LOC.tracks;
    const total = list.reduce((s, t) => s + (t.size || 0), 0);
    const rows = list.length ? list.map((t, i) => `
        <div class="mtrack${LOC.idx === i ? ' on' : ''}">
          <button class="mt-play" data-i="${i}">
            <span class="mt-n">${i + 1}</span>
            <span class="mt-tt"><span class="mt-t">${escapeHtml(t.title || t.name || ('내 곡 ' + (i + 1)))}</span>
            <span class="mt-s">${t.dur ? fmtPlayTime(t.dur) + ' · ' : ''}${fmtBytes(t.size || 0)}</span></span>
          </button>
          <button class="mt-del" data-del="${escapeHtml(t.id)}" aria-label="이 곡 빼기">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        </div>`).join('')
      : '<p class="mpl-empty">폰에 저장된 음악 파일(MP3 · M4A · WAV …)을 골라 담아 보세요.<br>담은 곡은 이 기기에만 저장돼요.</p>';

    body.innerHTML = `
      <div class="mpl-h"><span>내 폰 음악</span><em>${list.length ? `${list.length}곡 · ${fmtBytes(total)}` : '아직 없음'}</em></div>
      <div class="mpl-mylist">${rows}</div>
      <div class="mpl-fileadd">
        <button id="locAdd" class="fileadd${list.length ? '' : ' big'}">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/></svg>
          <span>${list.length ? '곡 더 담기' : '폰에서 음악 고르기'}</span>
        </button>
        <p class="fine">MP3 · M4A · WAV · OGG · FLAC 등 폰에 있는 오디오 파일을 여러 곡 한 번에 고를 수 있어요.</p>
      </div>
      ${list.length ? `<div class="mpl-meta"><span>이 기기에 ${fmtBytes(total)} 저장됨</span><button id="locClear">전체 비우기</button></div>` : ''}
      <p class="mpl-tip">💡 담은 곡은 이 기기(브라우저) 안에만 저장되고 서버로 올라가지 않아요. 파일이 크거나 곡이 많으면 기기 저장 공간을 차지하고, 브라우저 데이터를 지우면 곡도 함께 지워져요.</p>
      <p class="fine mpl-storage" id="locQuota"></p>`;

    body.querySelectorAll('.mt-play').forEach((b) => { b.onclick = () => playLocal(Number(b.dataset.i)); });
    body.querySelectorAll('.mt-del').forEach((b) => { b.onclick = () => removeLocalTrack(b.dataset.del); });
    const add = body.querySelector('#locAdd');
    if (add) add.onclick = openLocalPick;
    const clr = body.querySelector('#locClear');
    if (clr) clr.onclick = askClearLocal;
    fillQuotaLine();
  }

  function renderYtBody(body) {
    const list = myTracks();
    const rows = list.length ? list.map((t, i) => `
        <div class="mtrack${YT.player && YT.kind === 'my' && YT.idx === i ? ' on' : ''}">
          <button class="mt-play" data-i="${i}"><span class="mt-n">${i + 1}</span><span class="mt-t">${escapeHtml(t.title || ('내 곡 ' + (i + 1)))}</span></button>
          <button class="mt-del" data-del="${escapeHtml(t.id)}" aria-label="이 곡 빼기">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        </div>`).join('')
      : '<p class="mpl-empty">유튜브 링크를 넣어 나만의 러닝 플레이리스트를 만들어 보세요.<br>담은 곡은 이 기기에만 저장돼요.</p>';

    body.innerHTML = `
      <div class="mpl-h"><span>내 플레이리스트</span><em>${list.length}곡${list.length ? ' · 탭하면 재생' : ''}</em></div>
      <div class="mpl-mylist">${rows}</div>
      <div class="mpl-add">
        <input id="myTitle" type="text" placeholder="곡 제목 (예: Dynamite)" autocomplete="off" maxlength="60">
        <input id="myUrl" type="text" placeholder="유튜브 링크 또는 영상 ID" autocomplete="off" inputmode="url">
        <button id="myAdd">플레이리스트에 추가</button>
      </div>
      <p class="mpl-tip">💡 화면을 끄고 달릴 땐 폰 음악 앱(유튜브뮤직·멜론·스포티파이)을 먼저 틀어 두시면 끊기지 않고 심장ON 음성 안내만 얹혀 나와요. 폰에 있는 MP3 파일은 「내 파일」 탭에서 바로 들을 수 있어요.</p>
      <div class="mpl-h"><span>추천 플레이리스트</span><em>바로 재생</em></div>
      <div class="pllist">
        ${PLAYLISTS.map((p) => `
          <button class="pl" data-list="${p.list}" data-name="${escapeHtml(p.name)}">
            <span class="plinfo"><b>${p.name}</b><span>${p.desc}</span></span>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.4.6 1.3 0 1.7l-9 6.8c-.7.5-1.7 0-1.7-.9z"/></svg>
          </button>`).join('')}
      </div>
      <div class="volrow">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6.5 9H3v6h3.5L11 19z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
        <input id="ytVol" type="range" min="0" max="100" value="${YT.vol}">
      </div>
      <p class="fine">유튜브 광고가 나올 수 있어요. 목록을 접어도 영상은 화면에 그대로 보여요(유튜브 정책).</p>`;

    body.querySelectorAll('.mt-play').forEach((b) => { b.onclick = () => playMy(Number(b.dataset.i)); });
    body.querySelectorAll('.mt-del').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.del;
        const idx = myTracks().findIndex((t) => t.id === id);
        const rest = myTracks().filter((t) => t.id !== id);
        saveTracks(rest);
        if (YT.kind === 'my' && YT.idx === idx) {
          if (rest.length) playMy(Math.min(idx, rest.length - 1));
          else musicStop();
        } else if (YT.kind === 'my' && idx >= 0 && idx < YT.idx) {
          YT.idx -= 1;
        }
        if (!rest.length) { renderMusicBody(); return; }
        renderMusicBody();
        toast('플레이리스트에서 뺐어요', '🎵');
      };
    });
    const addBtn = body.querySelector('#myAdd');
    if (addBtn) addBtn.onclick = () => {
      const t = body.querySelector('#myTitle');
      const u = body.querySelector('#myUrl');
      if (addTrack(t.value, u.value)) { renderMusicBody(); body.querySelector('#myUrl').focus(); }
      else { u.focus(); }
    };
    body.querySelectorAll('.pl').forEach((b) => {
      b.onclick = () => { musicPlay('list', b.dataset.list, b.dataset.name); toast(b.dataset.name + ' 재생', '🎵'); };
    });
    const vol = body.querySelector('#ytVol');
    if (vol) {
      vol.oninput = () => { YT.vol = Number(vol.value); try { if (YT.player) YT.player.setVolume(YT.vol); } catch (e) { } };
    }
  }

  function renderBuiltinBody(body) {
    const cur = BIL.idx;
    const icoPlay = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5.2c0-.9 1-1.4 1.7-.9l9 6.8c.6.4.6 1.3 0 1.7l-9 6.8c-.7.5-1.7 0-1.7-.9z"/></svg>';
    const icoPause = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="7" y="5" width="3.6" height="14" rx="1.3"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.3"/></svg>';
    const rows = BUILTIN.map((t, i) => `
        <button class="bil-card${i === cur ? ' on' : ''}" data-i="${i}" aria-label="${escapeHtml(t.title + ' · ' + t.genre + ' · ' + t.vocal + ' 보컬 · ' + t.bpm + ' BPM · ' + fmtPlayTime(t.dur))}">
          <span class="bil-bpm"><b>${t.bpm}</b><i>BPM</i></span>
          <span class="bil-info"><b>${escapeHtml(t.title)}</b><span class="bil-meta"><em class="bil-tag">${escapeHtml(t.genre)}</em><em class="bil-tag v ${t.vocal === '여성' ? 'f' : 'm'}">${escapeHtml(t.vocal)} 보컬</em><i>${fmtPlayTime(t.dur)}</i></span></span>
          <span class="bil-go">${i === cur && BIL.playing ? icoPause : icoPlay}</span>
        </button>`).join('');

    body.innerHTML = `
      <div class="mpl-h"><span>기본 러닝 음악</span><em>한국어 노래 10곡 · 무료 · 영상 없음</em></div>
      <div class="bil-list">${rows}</div>
      <div class="volrow">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6.5 9H3v6h3.5L11 19z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a8.5 8.5 0 0 1 0 12"/></svg>
        <input id="bilVol" type="range" min="0" max="100" value="${Math.round(BIL.vol * 100)}" aria-label="기본 음악 불륨">
      </div>
      <p class="mpl-tip">💡 다양한 장르의 한국어 보컬 러닝 노래 10곡이에요. 영상 창 없이 바로 재생되고, 화면을 잠가도 잠금화면·이어폰 버튼으로 재생과 다음 곡을 바꿀 수 있어요.</p>
      <p class="fine">BPM이 높을수록 빠르고 힘찬 리듬이에요. 1km 음성 안내가 나오면 음악을 잠깐 줄였다가 다시 올려요.</p>`;

    body.querySelectorAll('.bil-card').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.i);
        if (i === BIL.idx && BIL.loaded) bilToggle();
        else playBuiltin(i);
      };
    });
    const vol = body.querySelector('#bilVol');
    if (vol) vol.oninput = () => { BIL.vol = Number(vol.value) / 100; bilApplyVol(); saveBuiltinPref(); };
  }

  function renderMusicBody() {
    const body = $('#mplBody');
    if (!body) return;
    if (MP.tab === 'builtin') renderBuiltinBody(body);
    else if (MP.tab === 'file') renderLocalBody(body); else renderYtBody(body);
  }

  function openMusic() {
    showMusicPanel(MP.open ? 'dock' : 'open');
    updateMusicBar();
  }

  /* ── 화면 잠금 ─────────────────────────────────────────── */
  // 달리는 중 땀이나 주머니·팔찌 터치로 종료·일시정지·음악이 눌리지 않게 막는다.
  // 지표와 지도는 반투명 보호막 너머로 그대로 보이고, 1.8초 길게 눌러야 풀린다.
  const LOCK = { on: false, t: null, p: 0 };

  function setLock(on, silent) {
    LOCK.on = !!on;
    const el = $('#lockScreen');
    if (el) el.hidden = !LOCK.on;
    document.body.classList.toggle('locked', LOCK.on);
    const b = $('#btnLock');
    if (b) {
      b.classList.toggle('on', LOCK.on);
      b.innerHTML = `${LOCK.on ? '🔓' : '🔒'} ${LOCK.on ? '화면 잠금 켜짐' : '화면 잠금'}`;
    }
    if (silent) return;
    if (LOCK.on) { vibrate(45); toast('화면 잠금을 켰어요. 아래 버튼을 1.8초 눌러 풀어요', '🔒'); }
    else { vibrate([26, 44, 26]); toast('화면 잠금을 풀었어요', '🔓'); }
  }

  function lockHoldStart(ev) {
    if (!LOCK.on || LOCK.t) return;
    try { ev.preventDefault(); } catch (e) { }
    LOCK.p = 0;
    const fill = $('#lockFill');
    LOCK.t = setInterval(() => {
      LOCK.p += 2.8;               // 36번 × 50ms = 1.8초
      if (fill) fill.style.width = Math.min(100, LOCK.p) + '%';
      if (LOCK.p >= 99.9) {
        clearInterval(LOCK.t); LOCK.t = null; LOCK.p = 0;
        if (fill) fill.style.width = '0%';
        setLock(false);
      }
    }, 50);
  }
  function lockHoldEnd() {
    if (LOCK.t) { clearInterval(LOCK.t); LOCK.t = null; }
    LOCK.p = 0;
    const f = $('#lockFill');
    if (f) f.style.width = '0%';
  }

  /* ── 내 러닝화 ──────────────────────────────────────────── */
  // 러닝화별로 달린 거리를 쌓고, 교체 목표에 얼마나 남았는지 보여 준다.
  const SHOE_TARGET = 500;

  function getShoes() {
    const v = read(LS_SHOES, []);
    return Array.isArray(v) ? v.filter((s) => s && s.id) : [];
  }
  function setShoes(list) { write(LS_SHOES, list); }
  function shoeActiveId() { const id = read(LS_SHOEON, ''); return typeof id === 'string' ? id : ''; }
  function activeShoe() {
    const list = getShoes();
    const id = shoeActiveId();
    return list.find((s) => s.id === id) || list[0] || null;
  }
  function setActiveShoe(id) { write(LS_SHOEON, id || ''); renderShoes(); }
  function shoeAdd(id, meters) {
    const list = getShoes();
    const s = list.find((x) => x.id === id);
    if (!s) return null;
    s.dist = Math.round((s.dist || 0) + (meters || 0));
    setShoes(list);
    return s;
  }
  function shoeSub(id, meters) {
    const list = getShoes();
    const s = list.find((x) => x.id === id);
    if (!s) return;
    s.dist = Math.max(0, Math.round((s.dist || 0) - (meters || 0)));
    setShoes(list);
  }

  /* ── 1km 구간 · 개인 최고 기록 ────────────────────────── */
  const PR_DISTANCES = [1000, 3000, 5000];
  const kmPrLabel = (d) => (d / 1000) + 'km';

  // 한 기록 안에서 목표 거리를 가장 빨리 지나간 구간(초) — 두 포인터로 훑는다
  function bestWindow(pts, target) {
    const n = pts ? pts.length : 0;
    if (n < 2) return null;
    let i = 0, dist = 0, best = null;
    for (let j = 1; j < n; j++) {
      const seg = haversine(pts[j - 1], pts[j]);
      dist += seg;
      while (i < j - 1 && dist - haversine(pts[i], pts[i + 1]) >= target) {
        dist -= haversine(pts[i], pts[i + 1]);
        i++;
      }
      if (dist >= target) {
        const sec = (pts[j][2] - pts[i][2]) / 1000;
        if (sec > 0 && (best == null || sec < best)) best = sec;
      }
    }
    return best;
  }
  function bestEfforts(pts) {
    const out = {};
    PR_DISTANCES.forEach((d) => { out[d] = bestWindow(pts, d); });
    return out;
  }
  function bestFor(runs, target) {
    let best = null;
    (runs || []).forEach((r) => {
      if (r.sim) return;
      const sec = bestWindow(r.pts || [], target);
      if (sec != null && (best == null || sec < best.sec)) best = { sec, start: r.start };
    });
    return best;
  }

  /* ── 달린 뒤 컨디션 ────────────────────────────────────── */
  const COND = {
    easy: { e: '🔥', t: '가뿐' },
    good: { e: '😊', t: '딱 좋음' },
    hard: { e: '🥵', t: '빡셈' }
  };
  function setCond(recId, key) {
    if (!COND[key]) return;
    const runs = getRuns();
    const r = runs.find((x) => String(x.id) === String(recId));
    if (!r) return;
    r.cond = key;
    setRuns(runs);
    if (detailRec && String(detailRec.id) === String(recId)) detailRec.cond = key;
  }

  /* ── 실내 시뮬레이션 ─────────────────────────────────── */
  // GPS가 없는 실내에서 화면·음성 흐름을 확인할 때만 쓴다.
  // 기록에는 sim 표시가 붙고, 전국 랭킹에는 절대 올라가지 않는다.
  const SIM = { on: false, timer: null, ang: 0, pos: null };

  function loadSim() { SIM.on = read(LS_SIM, false) === true; }
  function saveSim() { write(LS_SIM, !!SIM.on); }
  function setSimUI() {
    const b = $('#swSim');
    if (b) { b.classList.toggle('on', SIM.on); b.setAttribute('aria-checked', SIM.on ? 'true' : 'false'); }
    const c = $('#simChip');
    if (c) c.hidden = !SIM.on;
  }
  function startSim() {
    stopSim();
    if (!SIM.pos) {
      const h = S.lastFix || here();
      SIM.pos = h ? [h[0], h[1]] : [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng];
      SIM.ang = 0;
    }
    S.sim = true;
    SIM.timer = setInterval(simTick, 1000);
  }
  function stopSim() {
    if (SIM.timer) { clearInterval(SIM.timer); SIM.timer = null; }
  }
  function simTick() {
    if (S.status !== 'running' || !S.sim) return;
    SIM.ang += 0.09;
    const step = 2.9;                       // 1초에 약 2.9m — 5'45"/km 안팎
    const lat0 = SIM.pos[0];
    const lat = lat0 + (Math.cos(SIM.ang) * step) / 111320;
    const lng = SIM.pos[1] + (Math.sin(SIM.ang) * step) / (111320 * Math.cos(lat0 * Math.PI / 180) || 1);
    SIM.pos = [lat, lng];
    S.haveFix = true;
    S.lastFix = [lat, lng];
    addTrackPoint(lat, lng, Date.now() - S.start, true);
  }

  /* ── 기록 목록 ─────────────────────────────────────────── */
  const startOfWeek = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); };
  const startOfMonth = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(1); return x.getTime(); };

  function renderLog() {
    const runs = getRuns();
    const now = Date.now();
    const wk = startOfWeek(new Date(now)), mo = startOfMonth(new Date(now));
    let wD = 0, wN = 0, wK = 0, mD = 0, mN = 0, mK = 0, bestPace = null, longest = 0;
    runs.forEach((r) => {
      if (r.sim) return;            // 실내 시뮬레이션은 통계에서 뺀다
      const k = kcalOf(r);
      if (r.start >= wk) { wD += r.dist; wN++; wK += k; }
      if (r.start >= mo) { mD += r.dist; mN++; mK += k; }
      if (r.dist > longest) longest = r.dist;
      if (r.dist >= 1000) {
        const p = (r.moving / 1000) / (r.dist / 1000);
        if (p > 0 && (!bestPace || p < bestPace.p)) bestPace = { p, dist: r.dist };
      }
    });

    $('#logCount').textContent = runs.length ? `${runs.length}회` : '';
    renderStreak(); renderPRBox(); renderBadgeBox(); renderCourses();
    $('#summary').innerHTML = `
      <div class="sumbox accent"><span class="k">이번 주</span><b>${fmtDist(wD)}<i>km</i></b>
        <span class="sub">${wN}회 · ${wK.toLocaleString('ko-KR')}kcal</span></div>
      <div class="sumbox"><span class="k">이번 달</span><b>${fmtDist(mD)}<i>km</i></b>
        <span class="sub">${mN}회 · ${mK.toLocaleString('ko-KR')}kcal</span></div>
      <div class="sumbox"><span class="k">최장 거리</span><b>${fmtDist(longest)}<i>km</i></b>
        <span class="sub">${runs.length ? '한 번에 가장 멀리' : '아직 없음'}</span></div>
      <div class="sumbox"><span class="k">최고 평균 페이스</span><b>${bestPace ? fmtPace(bestPace.p) : '—'}</b>
        <span class="sub">${bestPace ? `${fmtDist(bestPace.dist)}km 기록` : '1km 이상 기록 기준'}</span></div>`;

    const bl = $('#bodyLine');
    const prof = getProfile();
    const body = getBody();
    const latest = body[0];
    const w = prof.weight || (latest && latest.w) || null;
    const bmi = w ? bmiNow(w) : null;
    if (w || bmi) {
      bl.hidden = false;
      bl.innerHTML = `<span>체중 <b>${w ? w.toFixed(1) : '—'}kg</b></span>` +
        (bmi ? `<span>BMI <b>${bmi.toFixed(1)}</b></span>` : '') +
        (latest && latest.fat ? `<span>체지방 <b>${latest.fat}%</b></span>` : '') +
        (latest && latest.smm ? `<span>골격근 <b>${latest.smm}kg</b></span>` : '');
    } else bl.hidden = true;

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
          <div class="date">${fmtDate(r.start)}${r.sim ? '<span class="simtag">실내</span>' : ''}${r.cond && COND[r.cond] ? `<span class="cond">${COND[r.cond].e}</span>` : ''}</div>
          <div class="d">${fmtDist(r.dist)}<i>km</i></div>
          <div class="m"><span>${fmtClock(r.elapsed)}</span><span>${fmtPace(pace)}</span><span>${kcalOf(r)}kcal</span></div>
        </div>${SVG.chev}
      </button>`;
    }).join('');
    list.querySelectorAll('.run').forEach((el) => { el.onclick = () => openDetail(el.dataset.id); });
  }

  /* 개인 최고 기록 — 1km·3km·5km를 가장 빨리 지나간 구간 */
  function renderPRBox() {
    const box = $('#prBox');
    if (!box) return;
    const runs = getRuns().filter((r) => !r.sim);
    const items = PR_DISTANCES.map((d) => {
      const b = bestFor(runs, d);
      const dt = b ? new Date(b.start) : null;
      const when = dt ? `${dt.getMonth() + 1}.${dt.getDate()}` : '기록 없음';
      return `<div class="pritem"><span class="k">${kmPrLabel(d)}</span><b>${b ? fmtPace(b.sec) : '—'}</b><span class="d">${when}</span></div>`;
    }).join('');
    box.innerHTML = `<div class="prhead"><span class="sect" style="margin:0">개인 최고 기록</span><span class="prsub">가장 빨랐던 구간</span></div><div class="prrow">${items}</div>`;
  }

  /* ── 상세 ───────────────────────────────────────────────── */
  let detailRec = null;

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
    $('#detailTitle').textContent = fmtDate(rec.start);
    $('#detailStats').innerHTML = `
      <div class="b"><span class="k">거리</span><span class="v">${fmtDist(rec.dist)} km</span></div>
      <div class="b"><span class="k">시간</span><span class="v">${fmtClock(rec.elapsed)}</span></div>
      <div class="b"><span class="k">평균 페이스</span><span class="v">${fmtPace(pace)}</span></div>
      <div class="b"><span class="k">칼로리</span><span class="v">${kcalOf(rec).toLocaleString('ko-KR')} kcal</span></div>`;

    const gl = $('#detailGoal');
    const body = bodyAt(rec.start);
    const bmi = body && body.w ? bmiNow(body.w) : null;
    const bits = [];
    if (rec.dest) bits.push(`목적지 ${rec.dest.name}` + (rec.dest.arrived ? ' 도착' : ''));
    if (rec.goal > 0) bits.push(rec.dist >= rec.goal * 1000 ? `목표 ${kmText(rec.goal)}km 달성` : `목표 ${kmText(rec.goal)}km 중 ${fmtDist(rec.dist)}km`);
    if (rec.sim) bits.push('실내 시뮬레이션');
    if (rec.shoeName) bits.push(`👟 ${rec.shoeName}`);
    if (rec.cond && COND[rec.cond]) bits.push(`컨디션 ${COND[rec.cond].e} ${COND[rec.cond].t}`);
    if (!rec.sim) {
      const all = getRuns();
      const prs = PR_DISTANCES.filter((d) => {
        const b = bestFor(all, d);
        return b && Math.abs(b.start - rec.start) < 1000;
      }).map(kmPrLabel);
      if (prs.length) bits.push(`🏅 ${prs.join(' · ')} 개인 최고`);
    }
    if (body && body.w) bits.push(`체중 ${body.w}kg`);
    if (bmi) bits.push(`BMI ${bmi.toFixed(1)}`);
    if (body && body.fat) bits.push(`체지방 ${body.fat}%`);
    if (bits.length) {
      gl.hidden = false;
      gl.classList.toggle('ok', rec.goal > 0 && rec.dist >= rec.goal * 1000);
      gl.textContent = bits.join(' · ');
    } else gl.hidden = true;

    const sp = splitsOf(rec);
    if (sp.length) {
      const best = Math.min.apply(null, sp.map((s) => s.sec));
      const worst = Math.max.apply(null, sp.map((s) => s.sec));
      $('#detailSplits').innerHTML = `<div class="sect">1km 구간</div>` + sp.map((s) => {
        const w = worst > best ? 18 + 82 * ((worst - s.sec) / (worst - best)) : 100;
        const tag = sp.length > 1 && s.sec === best ? '<span class="tag">최단</span>' : '';
        return `<div class="split"><span class="km">${s.km}km</span><span class="bar"><i style="width:${w.toFixed(0)}%"></i></span><span class="p">${fmtPace(s.sec)}</span>${tag}</div>`;
      }).join('');
    } else $('#detailSplits').innerHTML = '';

    showView('detail');
    requestAnimationFrame(() => renderDetailMap(rec));
  }

  function bodyAt(ts) {
    const list = getBody();
    const d = new Date(ts);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    for (let i = 0; i < list.length; i++) if (list[i].t <= key) return list[i];
    return null;
  }

  async function renderDetailMap(rec) {
    const host = $('#detailMap');
    host.innerHTML = '';
    const ok = await ensureKakao();
    if (!ok) { host.innerHTML = '<div class="map-fallback">지도를 불러오지 못했어요.</div>'; return; }
    if (!$('#view-detail').classList.contains('on')) return;
    const first = rec.pts[0] || [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng];
    const map = new kakao.maps.Map(host, { center: new kakao.maps.LatLng(first[0], first[1]), level: 5 });
    const path = rec.pts.map((p) => new kakao.maps.LatLng(p[0], p[1]));
    new kakao.maps.Polyline({ map, path, strokeWeight: 14, strokeColor: '#111417', strokeOpacity: .16, strokeStyle: 'solid' });
    new kakao.maps.Polyline({ map, path, strokeWeight: 11, strokeColor: '#ffffff', strokeOpacity: 1, strokeStyle: 'solid' });
    new kakao.maps.Polyline({ map, path, strokeWeight: 7, strokeColor: '#ff4d14', strokeOpacity: 1, strokeStyle: 'round' });
    const pin = (cls, pos) => {
      const d = document.createElement('div');
      d.className = 'pin ' + cls;
      return new kakao.maps.CustomOverlay({ map, position: pos, content: d, yAnchor: .5, xAnchor: .5, zIndex: 5 });
    };
    if (path.length) {
      pin('s', path[0]);
      pin('e', path[path.length - 1]);
      if (path.length > 1) {
        const b = new kakao.maps.LatLngBounds();
        path.forEach((p) => b.extend(p));
        map.setBounds(b, 36, 36, 36, 36);
      }
    }
  }

  /* ── 결과지 지도(OSM 타일 합성) ────────────────────────── */
  let ICON_IMG = null;
  function loadIcon() {
    if (ICON_IMG) return Promise.resolve(ICON_IMG);
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => { ICON_IMG = im; res(im); };
      im.onerror = () => res(null);
      im.src = './logo-mark.png';
    });
  }

  const TILE_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  const TILE_SIZE = 256;
  const TILE_MAX = 18;

  function mercPx(lat, lng, z) {
    const world = TILE_SIZE * Math.pow(2, z);
    const la = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const rad = la * Math.PI / 180;
    return [
      (lng + 180) / 360 * world,
      (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * world
    ];
  }

  function roundRect(g, x, y, w, h, rad) {
    const rr = Math.min(rad, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y); g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr); g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr); g.closePath();
  }

  const TILE_CACHE = new Map();
  function tileImage(z, x, y, wait) {
    const key = z + '/' + x + '/' + y;
    if (TILE_CACHE.has(key)) return TILE_CACHE.get(key);
    const p = new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';         // 캔버스에 그려도 저장이 막히지 않게
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      const t = setTimeout(() => fin(null), wait || 9000);
      im.onload = () => { clearTimeout(t); fin(im.naturalWidth ? im : null); };
      im.onerror = () => { clearTimeout(t); fin(null); };
      im.src = TILE_URL(z, x, y);
    });
    TILE_CACHE.set(key, p);
    return p;
  }
  // 타일 서버에 한꺼번에 몰아치지 않게 조금씩 받는다
  async function tilePool(jobs, limit) {
    let i = 0;
    const workers = [];
    const n = Math.max(1, Math.min(limit, jobs.length));
    for (let k = 0; k < n; k++) {
      workers.push((async () => {
        while (i < jobs.length) {
          const j = jobs[i++];
          j.img = await tileImage(j.z, j.x, j.y);
        }
      })());
    }
    await Promise.all(workers);
  }

  async function drawRouteMap(g, box, pts, C) {
    const { x: bx, y: by, w: bw, h: bh, r } = box;
    g.save();
    roundRect(g, bx, by, bw, bh, r);
    g.fillStyle = '#eef1f4'; g.fill();
    g.clip();
    g.translate(bx, by);                       // 안쪽은 상자 기준 좌표로 그린다

    if (pts.length > 1) {
      const proj = await paintTileMap(g, box, pts);
      if (proj) { drawHeartMark(g, box); paintRoute(g, pts, proj, C); drawTileCredit(g, box, C); }
      else paintRouteArt(g, box, pts, C);      // 지도가 안 되면 기존 라인 아트
    } else {
      g.fillStyle = C.FAINT; g.font = C.F(600, 34); g.textAlign = 'center';
      g.fillText('경로 기록 없음', bw / 2, bh / 2);
      g.textAlign = 'left';
    }
    g.restore();

    roundRect(g, bx + .5, by + .5, bw - 1, bh - 1, r);
    g.strokeStyle = 'rgba(90,70,45,.16)'; g.lineWidth = 1.5; g.stroke();
  }

  async function paintTileMap(g, box, pts) {
    const pad = 52;
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    pts.forEach((p) => {
      if (p[0] < minLat) minLat = p[0]; if (p[0] > maxLat) maxLat = p[0];
      if (p[1] < minLng) minLng = p[1]; if (p[1] > maxLng) maxLng = p[1];
    });
    const [ax, ay] = mercPx(maxLat, minLng, TILE_MAX);
    const [bx2, by2] = mercPx(minLat, maxLng, TILE_MAX);
    const spanX = Math.max(1, bx2 - ax), spanY = Math.max(1, by2 - ay);
    const fit = Math.min((box.w - pad * 2) / spanX, (box.h - pad * 2) / spanY);
    let z = Math.floor(TILE_MAX + Math.log(fit) / Math.LN2);
    z = Math.max(12, Math.min(TILE_MAX, z));

    const [x0, y0] = mercPx(maxLat, minLng, z);
    const [x1, y1] = mercPx(minLat, maxLng, z);
    const left = (x0 + x1) / 2 - box.w / 2;
    const top = (y0 + y1) / 2 - box.h / 2;

    const tx0 = Math.floor(left / TILE_SIZE), tx1 = Math.floor((left + box.w) / TILE_SIZE);
    const ty0 = Math.floor(top / TILE_SIZE), ty1 = Math.floor((top + box.h) / TILE_SIZE);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 30) return null;   // 타일을 너무 많이 받지 않는다
    const n = Math.pow(2, z);
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        jobs.push({ tx, ty, z, x: ((tx % n) + n) % n, y: ty, img: null });
      }
    }
    // 느린 회선에서도 결과지가 끝없이 기다리지 않게: 11초까지만 모으고 온 만큼만 쓴다
    await Promise.race([tilePool(jobs, 6), new Promise((res) => setTimeout(res, 11000))]);
    const got = jobs.filter((j) => j.img).length;
    if (!got) return null;

    const canFilter = typeof g.filter === 'string';
    if (canFilter) g.filter = 'grayscale(.55) sepia(.25) brightness(1.04) contrast(.95)';
    jobs.forEach((j) => {
      if (j.img) g.drawImage(j.img, j.tx * TILE_SIZE - left, j.ty * TILE_SIZE - top);
    });
    if (canFilter) g.filter = 'none';
    g.fillStyle = 'rgba(250,244,232,.22)';                       // 지도는 살짝 눌러 두고 경로가 튀게
    g.fillRect(0, 0, box.w, box.h);
    return { left, top, z };
  }

  function paintRoute(g, pts, proj, C) {
    const path = pts.map((p) => {
      const [px, py] = mercPx(p[0], p[1], proj.z);
      return [px - proj.left, py - proj.top];
    });
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,.96)'; g.lineWidth = 26;
    g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
    g.strokeStyle = C.ACC; g.lineWidth = 12;
    g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();

    const s0 = path[0], e0 = path[path.length - 1];
    g.fillStyle = '#2F7D4F'; g.beginPath(); g.arc(s0[0], s0[1], 14, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
    g.fillStyle = C.INK; g.beginPath(); g.arc(e0[0], e0[1], 16, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
  }

  function heartPath(g, cx, cy, w) {
    const s = w / 32;
    g.beginPath();
    g.moveTo(cx, cy + 12 * s);
    g.bezierCurveTo(cx - 19 * s, cy - 2 * s, cx - 13 * s, cy - 17 * s, cx, cy - 8 * s);
    g.bezierCurveTo(cx + 13 * s, cy - 17 * s, cx + 19 * s, cy - 2 * s, cx, cy + 12 * s);
    g.closePath();
  }

  // 지도 위에 크고 흐린 심장 — 경로·글자를 방해하지 않게 낮은 투명도로만
  function drawHeartMark(g, box) {
    const cx = box.w / 2, cy = box.h / 2 + 10;      // 상자 기준 좌표(문맥이 이미 옮겨져 있다)
    const w = Math.min(box.w, box.h) * 1.15;
    g.save();
    g.globalAlpha = 0.15;
    heartPath(g, cx, cy, w);
    g.fillStyle = '#B45309';
    g.fill();
    g.globalAlpha = 0.34;
    g.lineWidth = 6; g.strokeStyle = '#B45309';
    g.stroke();
    // 맥박선
    g.globalAlpha = 0.28;
    g.lineWidth = 7; g.lineJoin = 'round'; g.lineCap = 'round';
    const px0 = cx - w * 0.42, px1 = cx + w * 0.42, py = cy - w * 0.02;
    g.beginPath();
    g.moveTo(px0, py);
    g.lineTo(cx - w * 0.14, py);
    g.lineTo(cx - w * 0.07, py - w * 0.16);
    g.lineTo(cx + w * 0.01, py + w * 0.15);
    g.lineTo(cx + w * 0.08, py - w * 0.05);
    g.lineTo(px1, py - w * 0.05);
    g.stroke();
    g.restore();
  }

  function drawTileCredit(g, box, C) {
    const x = box.w - 20, y = box.h - 18;
    g.font = C.F(600, 19); g.textAlign = 'right';
    g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.9)';
    g.strokeText('© OpenStreetMap', x, y);
    g.fillStyle = 'rgba(90,72,50,.8)';
    g.fillText('© OpenStreetMap', x, y);
    g.textAlign = 'left';
  }

  // 지도가 없을 때의 기존 라인 아트
  function paintRouteArt(g, box, pts, C) {
    const bw = box.w, bh = box.h;
    g.fillStyle = '#f6f7f9'; g.fillRect(0, 0, bw, bh);
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    pts.forEach((p) => {
      if (p[0] < minLat) minLat = p[0]; if (p[0] > maxLat) maxLat = p[0];
      if (p[1] < minLng) minLng = p[1]; if (p[1] > maxLng) maxLng = p[1];
    });
    if (pts.length < 2) {
      g.fillStyle = C.FAINT; g.font = C.F(600, 34); g.textAlign = 'center';
      g.fillText('경로 기록 없음', bw / 2, bh / 2);
      g.textAlign = 'left';
      return;
    }
    const pad = 62;
    const spanLat = Math.max(maxLat - minLat, 1e-6), spanLng = Math.max(maxLng - minLng, 1e-6);
    const k = Math.min((bw - pad * 2) / spanLng, (bh - pad * 2) / spanLat);
    const offX = (bw - spanLng * k) / 2, offY = (bh - spanLat * k) / 2;
    const XY = (p) => [offX + (p[1] - minLng) * k, offY + (maxLat - p[0]) * k];

    const path = pts.map(XY);
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = '#ffffff'; g.lineWidth = 26;
    g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
    g.strokeStyle = C.ACC; g.lineWidth = 12;
    g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();

    const s0 = path[0], e0 = path[path.length - 1];
    g.fillStyle = '#2F7D4F'; g.beginPath(); g.arc(s0[0], s0[1], 14, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
    g.fillStyle = C.INK; g.beginPath(); g.arc(e0[0], e0[1], 16, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
  }

  /* ── 결과지 이미지 ─────────────────────────────────────── */
  async function drawResultCard(rec) {
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const INK = '#241C12', SUB = '#6B5B47', FAINT = '#9A8A74', ACC = '#C0431A';
    const F = (w, s) => `${w} ${s}px -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`;

    // 바탕 — 연한 황토
    g.fillStyle = '#F7F0E4'; g.fillRect(0, 0, W, H);
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#F1E6D3'); grad.addColorStop(0.45, '#F7F0E4'); grad.addColorStop(1, '#FBF7EE');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(120,92,52,${(Math.random() * 0.035).toFixed(3)})`;
      g.fillRect(Math.random() * W, Math.random() * H, 2, 2);
    }

    const P = 80;
    const icon = await loadIcon();
    // 머리글 — 로고 마크 + 오늘도(작게) / 심장 ON(크게)
    g.textBaseline = 'alphabetic';
    let tx = P;
    if (icon) {
      const sz = 76;
      g.save(); roundRect(g, P, 74, sz, sz, 18); g.clip();
      g.drawImage(icon, P, 74, sz, sz);
      g.restore();
      tx = P + sz + 20;
    }
    g.fillStyle = SUB; g.font = F(600, 27);
    g.fillText('오늘도', tx, 106);
    g.fillStyle = INK; g.font = F(800, 56);
    g.fillText('심장 ON', tx, 162);

    const d = new Date(rec.start);
    const dateStr = `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}. ${['일', '월', '화', '수', '목', '금', '토'][d.getDay()]}요일`;
    g.fillStyle = SUB; g.font = F(500, 30); g.textAlign = 'right';
    g.fillText(dateStr, W - P, 122);
    g.textAlign = 'left';

    // 거리
    const distStr = (rec.dist / 1000).toFixed(2);
    g.fillStyle = INK; g.font = F(800, 230);
    const distW = g.measureText(distStr).width;
    g.fillText(distStr, P - 6, 420);
    g.fillStyle = SUB; g.font = F(700, 54);
    g.fillText('km', P + distW + 6, 420);

    // 세 지표
    const pace = rec.dist ? (rec.moving / 1000) / (rec.dist / 1000) : null;
    const stats = [
      ['시간', fmtClock(rec.elapsed)],
      ['평균 페이스', fmtPace(pace)],
      ['칼로리', kcalOf(rec).toLocaleString('ko-KR') + ' kcal']
    ];
    let x = P;
    stats.forEach(([k, v]) => {
      g.fillStyle = FAINT; g.font = F(600, 28); g.fillText(k, x, 490);
      g.fillStyle = INK; g.font = F(700, 52); g.fillText(v, x, 552);
      x += 330;
    });

    // 경로 지도 — 실제 지도 타일 위에 달린 길을 얹는다
    const bx = P, by = 640, bw = W - P * 2, bh = 520, r = 44;
    await drawRouteMap(g, { x: bx, y: by, w: bw, h: bh, r }, rec.pts || [], { INK, SUB, FAINT, ACC, F });

    // 1km 구간 — 지도 아래 한 줄로
    const sp = splitsOf(rec);
    if (sp.length) {
      const txt = sp.slice(0, 4).map((s) => `${s.km}km ${fmtPace(s.sec)}`).join('   ');
      const more = sp.length > 4 ? `   외 ${sp.length - 4}개` : '';
      g.fillStyle = SUB; g.font = F(600, 27);
      g.fillText(txt + more, P, 1210);
    }

    // 발치
    g.fillStyle = FAINT; g.font = F(600, 26);
    const goalTxt = rec.dest ? `목적지 ${rec.dest.name}${rec.dest.arrived ? ' 도착' : ''} · `
      : (rec.goal > 0 ? `목표 ${kmText(rec.goal)}km · ` : '');
    g.fillText(goalTxt + '달린 기록', P, H - 62);
    g.textAlign = 'right';
    g.fillStyle = INK; g.font = F(700, 28);
    g.fillText('오늘도 심장 ON', W - P, H - 62);
    g.textAlign = 'left';

    return cv;
  }

  async function showResult(rec) {
    if (showResult._busy) return;
    showResult._busy = true;
    if (rec.newBadges && rec.newBadges.length) toast('새 배지 · ' + rec.newBadges[0]);
    else toast('결과지를 만들고 있어요');
    let cv = null;
    try { cv = await drawResultCard(rec); } catch (e) { cv = null; }
    showResult._busy = false;
    if (!cv) { toast('결과지를 만들지 못했어요'); return; }
    const url = cv.toDataURL('image/png');
    cv.toBlob((blob) => {
      const file = new File([blob], `심장ON-${localDateKey(rec.start)}.png`, { type: 'image/png' });
      const canShare = navigator.canShare && navigator.canShare({ files: [file] });
      const sp = splitsOf(rec);
      let body = '결과지를 이미지로 남겨 보세요.';
      if (rec.newBadges && rec.newBadges.length) body += ` 새 배지: ${rec.newBadges.join(' · ')}.`;
      if (rec.pr && rec.pr.length) body += ` 🏅 ${rec.pr.join(' · ')} 개인 최고!`;
      if (rec.sim) body += ' 실내 시뮬레이션 기록이라 전국 랭킹에는 올라가지 않아요.';
      if (rec.shoeNote) body += ' ' + rec.shoeNote;
      const condOn = (k) => (rec.cond === k ? ' on' : '');
      showModal({
        title: '기록을 저장했어요',
        body,
        html: `<img class="resultcard" src="${url}" alt="결과지">`
          + (sp.length ? `<div class="rsplits">${sp.map((s) => `<span><b>${s.km}km</b>${fmtPace(s.sec)}</span>`).join('')}</div>` : '')
          + `<div class="condpick"><span class="ck">오늘 컨디션은?</span>
            <div class="condbtns">
              <button data-cond="easy" class="${condOn('easy').trim()}"><span>🔥</span>가뿐</button>
              <button data-cond="good" class="${condOn('good').trim()}"><span>😊</span>딱 좋음</button>
              <button data-cond="hard" class="${condOn('hard').trim()}"><span>🥵</span>빡셈</button>
            </div></div>`,
        buttons: [
          canShare
            ? { label: '공유·갤러리 저장', cls: 'btn-primary', onClick: () => shareFile(file, rec) }
            : { label: '이미지 저장', cls: 'btn-primary', onClick: () => downloadFile(file, rec) },
          canShare
            ? { label: '이미지 저장', cls: 'btn-soft', onClick: () => downloadFile(file, rec) }
            : { label: '닫기', cls: 'btn-soft', onClick: () => { closeModal(); openLog(); } }
        ],
        mini: canShare ? { label: '닫기', onClick: () => { closeModal(); openLog(); } } : null,
        after: (sheet) => {
          sheet.querySelectorAll('[data-cond]').forEach((b) => {
            b.onclick = () => {
              const k = b.dataset.cond;
              setCond(rec.id, k);
              rec.cond = k;
              sheet.querySelectorAll('[data-cond]').forEach((x) => x.classList.toggle('on', x === b));
              toast(`${COND[k].e} ${COND[k].t} · 기록에 남겼어요`, '✓');
            };
          });
        }
      });
    }, 'image/png');
  }

  function downloadFile(file, rec) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    toast('이미지를 저장했어요 (다운로드 폴더)');
  }

  async function shareFile(file, rec) {
    try {
      await navigator.share({ files: [file], title: '오늘도 심장 ON 결과지', text: `${fmtDist(rec.dist)}km · ${fmtClock(rec.elapsed)}` });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      downloadFile(file, rec);
    }
  }

  /* ── 설정 · 몸 기록 ────────────────────────────────────── */
  function renderSettings() {
    const p = getProfile();
    $('#inHeight').value = p.height || '';
    $('#inWeight').value = p.weight || '';
    $('#sndVoice').classList.toggle('on', S.setting.voice);
    $('#sndVib').classList.toggle('on', S.setting.vib);
    $('#swAuto').classList.toggle('on', !!S.setting.autopause);
    $('#swAuto').setAttribute('aria-checked', S.setting.autopause ? 'true' : 'false');
    setSimUI();
    renderShoes();
    $('#ver').textContent = VERSION;
    renderBody();
  }

  /* ── 내 러닝화 화면 ──────────────────────────────────── */
  function renderShoes() {
    const box = $('#shoeList');
    if (!box) return;
    const list = getShoes();
    const act = activeShoe();
    if (!list.length) {
      box.innerHTML = '<p class="fine" style="margin:0 0 10px">아직 등록한 러닝화가 없어요. 하나 등록하면 달릴 때마다 거리가 쌓입니다.</p>';
      return;
    }
    box.innerHTML = list.map((s) => {
      const target = s.target || SHOE_TARGET;
      const km = (s.dist || 0) / 1000;
      const pct = Math.min(100, (km / target) * 100);
      const left = target - km;
      const near = left <= target * 0.1;
      const on = act && s.id === act.id;
      return `<div class="shoerow${on ? ' on' : ''}" data-id="${escapeHtml(s.id)}">
        <div class="shhead"><b>${escapeHtml(s.name)}</b>${on ? '<span class="shon">사용 중</span>' : ''}
          <button class="shdel" data-del="${escapeHtml(s.id)}" aria-label="삭제">×</button></div>
        <div class="shsub">누적 ${km.toFixed(1)} / ${target} km · ${left <= 0 ? '교체할 때예요' : `잔여 ${left.toFixed(1)}km`}</div>
        <div class="shbar${near ? ' near' : ''}"><i style="width:${pct.toFixed(1)}%"></i></div>
      </div>`;
    }).join('');
    box.querySelectorAll('.shoerow').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-del]')) return;
        setActiveShoe(el.dataset.id);
        toast('이 러닝화로 기록할게요', '👟');
      };
    });
    box.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); askDelShoe(b.dataset.del); };
    });
  }

  function askAddShoe() {
    showModal({
      title: '러닝화 추가',
      body: '이름과 교체 목표 거리를 넣어 주세요. 기록을 저장할 때마다 달린 거리가 자동으로 쌓입니다.',
      html: `<input class="goalinput shoename" id="shoeName" type="text" maxlength="20" autocomplete="off" placeholder="예: 검정 러닝화">
        <input class="goalinput" id="shoeTarget" type="number" inputmode="numeric" step="50" min="50" max="3000" value="${SHOE_TARGET}" placeholder="교체 목표 km">`,
      buttons: [
        { label: '추가', cls: 'btn-primary', onClick: () => {
          const name = (($('#shoeName') || {}).value || '').replace(/\s+/g, ' ').trim().slice(0, 20);
          const tgt = Math.round(Number(($('#shoeTarget') || {}).value || SHOE_TARGET));
          if (!name) { toast('이름을 한 글자 이상 적어 주세요'); const el = $('#shoeName'); if (el) el.focus(); return; }
          const target = isFinite(tgt) && tgt >= 50 ? Math.min(3000, tgt) : SHOE_TARGET;
          const list = getShoes();
          const id = 's' + Date.now();
          list.push({ id, name, target, dist: 0, added: Date.now() });
          setShoes(list);
          write(LS_SHOEON, id);
          closeModal();
          renderShoes();
          toast(`${name} 등록 · ${target}km마다 교체`, '👟');
        } },
        { label: '취소', cls: 'btn-soft', onClick: closeModal }
      ],
      after: () => { setTimeout(() => { const el = $('#shoeName'); if (el) el.focus(); }, 140); }
    });
  }

  function askDelShoe(id) {
    const s = getShoes().find((x) => String(x.id) === String(id));
    if (!s) return;
    showModal({
      title: '이 러닝화를 지울까요?',
      body: `지운 러닝화의 누적 거리는 사라집니다. 저장된 러닝 기록은 그대로 남아요.`,
      buttons: [
        { label: '지우기', cls: 'btn-primary', onClick: () => {
          setShoes(getShoes().filter((x) => String(x.id) !== String(id)));
          if (shoeActiveId() === String(id)) write(LS_SHOEON, '');
          closeModal(); renderShoes(); toast('러닝화를 지웠어요');
        } },
        { label: '그만두기', cls: 'btn-soft', onClick: closeModal }
      ]
    });
  }

  function renderBody() {
    const list = getBody();
    const box = $('#bodyList');
    if (!list.length) {
      box.innerHTML = `<p class="fine" style="margin:0 0 4px">인바디 결과를 넣으면 체중·체지방 변화를 여기서 볼 수 있어요.</p>`;
      $('#bodyChart').innerHTML = '';
      return;
    }
    box.innerHTML = list.slice(0, 8).map((b) => `
      <div class="brow">
        <span class="bd">${b.t}</span>
        <span class="bv">${b.w ? b.w + 'kg' : ''}</span>
        <span class="bv sub">${b.smm ? '골격근 ' + b.smm + 'kg' : ''}</span>
        <span class="bv sub">${b.fat ? '체지방 ' + b.fat + '%' : ''}</span>
        <button class="bdel" data-t="${b.t}" aria-label="삭제">×</button>
      </div>`).join('');
    box.querySelectorAll('.bdel').forEach((el) => {
      el.onclick = () => {
        const next = getBody().filter((x) => x.t !== el.dataset.t);
        write(LS_BODY, next);
        renderBody();
        toast('지웠어요');
      };
    });
    drawChart(list.slice().reverse());
  }

  function drawChart(asc) {
    const host = $('#bodyChart');
    const withW = asc.filter((b) => b.w);
    const withF = asc.filter((b) => b.fat);
    if (asc.length < 2) {
      host.innerHTML = `<p class="fine" style="margin:0 0 8px">한 번 더 넣으면 변화가 그래프로 보여요.</p>`;
      return;
    }
    const W = 300, H = 110, PAD = 18;
    const n = asc.length;
    const xs = (i) => PAD + (i * (W - PAD * 2)) / (n - 1);
    const line = (arr, key, color) => {
      const vals = arr.map((b) => Number(b[key]));
      const mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
      const y = (v) => H - PAD - ((v - mn) / (mx - mn || 1)) * (H - PAD * 2);
      const d = arr.map((b, i) => `${i ? 'L' : 'M'}${xs(asc.indexOf(b)).toFixed(1)},${y(Number(b[key])).toFixed(1)}`).join(' ');
      const dots = arr.map((b) => `<circle cx="${xs(asc.indexOf(b)).toFixed(1)}" cy="${y(Number(b[key])).toFixed(1)}" r="2.6" fill="${color}"/>`).join('');
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    };
    host.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">
        <line x1="${PAD}" y1="${H - PAD}" x2="${W - PAD}" y2="${H - PAD}" stroke="#eceef1" stroke-width="1"/>
        ${withW.length > 1 ? line(withW, 'w', '#ff4d14') : ''}
        ${withF.length > 1 ? line(withF, 'fat', '#111417') : ''}
      </svg>
      <div class="legend">
        <span><i style="background:#ff4d14"></i>체중 ${withW.length ? withW[withW.length - 1].w + 'kg' : ''}</span>
        <span><i style="background:#111417"></i>체지방 ${withF.length ? withF[withF.length - 1].fat + '%' : ''}</span>
      </div>`;
  }

  function addBodyRecord(o) {
    const list = getBody();
    const t = o.t || localDateKey(Date.now());
    const rec = { t, w: o.w || null, smm: o.smm || null, fat: o.fat || null };
    const idx = list.findIndex((x) => x.t === t);
    if (idx >= 0) list[idx] = rec; else list.push(rec);
    write(LS_BODY, list);
    const newest = getBody()[0];
    if (rec.w && newest && newest.t === t) setProfile({ weight: rec.w });   // 최신 측정만 현재 체중이 된다
    renderSettings();
  }

  function askInbody() {
    const today = localDateKey(Date.now());
    showModal({
      title: '인바디 결과 입력',
      body: '결과지에 있는 값을 그대로 넣어 주세요.',
      html: `
        <div class="onbform tight">
          <label>몸무게<div class="inputwrap"><input id="ibW" type="number" inputmode="decimal" step="0.1" value="${getProfile().weight || ''}" placeholder="70"><span>kg</span></div></label>
          <label>골격근량<div class="inputwrap"><input id="ibS" type="number" inputmode="decimal" step="0.1" placeholder="32.0"><span>kg</span></div></label>
          <label>체지방률<div class="inputwrap"><input id="ibF" type="number" inputmode="decimal" step="0.1" placeholder="20.0"><span>%</span></div></label>
          <label>측정일<div class="inputwrap"><input id="ibT" type="date" value="${today}"></div></label>
        </div>`,
      buttons: [
        { label: '취소', cls: 'btn-soft', onClick: closeModal },
        {
          label: '저장', cls: 'btn-primary', onClick: () => {
            const w = parseFloat($('#ibW').value) || null;
            const smm = parseFloat($('#ibS').value) || null;
            const fat = parseFloat($('#ibF').value) || null;
            const t = $('#ibT').value || today;
            if (!w) { toast('몸무게를 넣어 주세요'); return; }
            addBodyRecord({ t, w, smm, fat });
            closeModal();
            toast('인바디 결과를 저장했어요');
          }
        }
      ]
    });
  }

  /* ── 표지 ───────────────────────────────────────────────── */
  // 한 세션에 한 번만 뜬다. 달리던 기록이 있으면 표지 대신 바로 이어 달린다.
  const SS_COVER = 'runlog.cover';
  let coverOpen = false;

  function maybeCover() {
    const el = $('#cover');
    if (!el) return false;
    let seen = false;
    try { seen = sessionStorage.getItem(SS_COVER) === '1'; } catch (e) { }
    if (seen) return false;
    if (loadActive()) return false;
    coverOpen = true;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('show'));
    $('#coverStart').onclick = dismissCover;
    return true;
  }

  function dismissCover() {
    try { sessionStorage.setItem(SS_COVER, '1'); } catch (e) { }
    primeTTS();                 // 첫 탭에서 음성 엔진 잠금을 미리 풀어 둔다
    const el = $('#cover');
    const done = () => {
      if (el) el.hidden = true;
      coverOpen = false;
      resizeMap(160);
      maybeOnboard();
    };
    if (!el || el.hidden) { done(); return; }
    el.classList.add('gone');
    setTimeout(done, 460);
  }

  /* ── 처음 설정 ─────────────────────────────────────────── */
  function maybeOnboard() {
    const p = getProfile();
    if (p.onboarded) return;
    $('#onb').hidden = false;
  }
  function finishOnboard(skip) {
    if (skip) {
      setProfile({ onboarded: true });
      toast('70kg 기준으로 시작합니다');
    } else {
      const h = parseFloat($('#onbHeight').value) || null;
      const w = parseFloat($('#onbWeight').value) || null;
      const smm = parseFloat($('#onbSmm').value) || null;
      const fat = parseFloat($('#onbFat').value) || null;
      if (!w) { toast('몸무게를 넣어 주세요'); return; }
      setProfile({ onboarded: true, height: h, weight: w });
      addBodyRecord({ w, smm, fat });
    }
    $('#onb').hidden = true;
    renderNumbers();
    renderLog();
  }

  /* ── 탭 ────────────────────────────────────────────────── */
  function showView(name) {
    ['run', 'log', 'detail', 'settings', 'rank'].forEach((v) => $('#view-' + v).classList.toggle('on', v === name));
    $('#tabbar').hidden = S.status !== 'idle';
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === name));
    if (name === 'log') renderLog();
    if (name === 'rank') renderRank();
    if (name === 'run') resizeMap(70);
    placeMusicPanel();
  }
  const openLog = () => showView('log');

  /* ── 이벤트 ────────────────────────────────────────────── */
  function bind() {
    document.querySelectorAll('.tab').forEach((t) => {
      t.onclick = () => {
        const v = t.dataset.view;
        if (v === 'log') openLog();
        else if (v === 'rank') showView('rank');
        else showView('run');
      };
    });
    $('#detailBack').onclick = openLog;
    $('#settingsBack').onclick = openLog;
    $('#openSettings').onclick = () => { renderSettings(); showView('settings'); };
    $('#rankReload').onclick = () => loadRank();
    $('#accChip').onclick = openGpsHelp;
    $('#deleteBtn').onclick = askDelete;
    $('#detailCard').onclick = () => { if (detailRec) showResult(detailRec); };
    $('#detailCourse').onclick = () => { if (detailRec) askSaveCourse(detailRec); };
    document.querySelectorAll('#goalChips button').forEach((b) => { b.onclick = () => setGoal(Number(b.dataset.goal)); });
    $('#goalCustom').onclick = askGoalCustom;
    $('#goalDest').onclick = askDestPick;
    $('#pickCancel').onclick = () => { M.pick = false; $('#pickHint').hidden = true; };
    $('#openMusic').onclick = openMusic;
    $('#mplScrim').onclick = () => { if (hasMusicLoaded()) showMusicPanel('dock'); else hideMusicPanel(); };
    $('#mplList').onclick = () => showMusicPanel(MP.open ? 'dock' : 'open');
    $('#mplNext').onclick = () => musicNext(false);
    $('#mplPrev').onclick = () => musicPrev();
    $('#mplClose').onclick = () => musicStop();
    // 음악 탭 — 기본 음악 / 내 파일 / 유튜브
    const tabBuiltin = $('#tabBuiltin'), tabFile = $('#tabFile'), tabYt = $('#tabYt');
    if (tabBuiltin) tabBuiltin.onclick = () => { if (MP.tab !== 'builtin') setTab('builtin'); };
    if (tabFile) tabFile.onclick = () => { if (MP.tab !== 'file') setTab('file'); };
    if (tabYt) tabYt.onclick = () => { if (MP.tab !== 'yt') setTab('yt'); };
    const closeFile = $('#mplCloseFile');
    if (closeFile) closeFile.onclick = () => { if (MP.tab === 'builtin') stopBuiltinMusic(); else stopFileMusic(); };
    // 기본 음악 컴팩트 오디오 바 + 가로 곡 선택 칩
    const elBilPrev = $('#bilPrev'), elBilNext = $('#bilNext'), elBilPlay = $('#bilPlay');
    if (elBilPrev) elBilPrev.onclick = () => bilPrev();
    if (elBilNext) elBilNext.onclick = () => bilNext();
    if (elBilPlay) elBilPlay.onclick = () => bilToggle();
    const elBilList = $('#bilList'); if (elBilList) elBilList.onclick = () => showMusicPanel(MP.open ? 'dock' : 'open');
    const elBilLoop = $('#bilLoop');
    if (elBilLoop) elBilLoop.onclick = () => {
      BIL.loop = !BIL.loop; saveBuiltinPref(); bilSyncState();
      toast(BIL.loop ? '연속 반복을 켰어요 · 마지막 곡 뒤 처음으로' : '연속 반복을 껐어요 · 마지막 곡 뒤 멈춰요', '🔁');
    };
    const elBilPick = $('#bilPick');
    if (elBilPick) elBilPick.addEventListener('click', (ev) => {
      const c = ev.target && ev.target.closest ? ev.target.closest('.bil-chip') : null;
      if (!c) return;
      const i = Number(c.dataset.i);
      if (i === BIL.idx && BIL.loaded) bilToggle(); else playBuiltin(i);
    });
    const bilSeek = $('#bilSeek');
    if (bilSeek) {
      const preview = () => {
        const a = BIL.el, dur = bilDurOf();
        if (a && dur > 0) { try { a.currentTime = (Number(bilSeek.value) / 1000) * dur; } catch (e) { } }
        const c = $('#bilCur'); if (c) c.textContent = fmtPlayTime(dur * Number(bilSeek.value) / 1000);
        bilSeek.style.setProperty('--p', (Number(bilSeek.value) / 10).toFixed(1) + '%');
      };
      bilSeek.addEventListener('pointerdown', () => { BIL.seeking = true; });
      bilSeek.addEventListener('input', () => { BIL.seeking = true; preview(); });
      bilSeek.addEventListener('change', () => { preview(); BIL.seeking = false; });
      bilSeek.addEventListener('pointerup', () => { BIL.seeking = false; });
      bilSeek.addEventListener('touchend', () => { BIL.seeking = false; });
    }
    // 내 파일 컴팩트 오디오 바
    const fabPrev = $('#fabPrev'), fabNext = $('#fabNext'), fabPlay = $('#fabPlay');
    if (fabPrev) fabPrev.onclick = () => locPrev();
    if (fabNext) fabNext.onclick = () => locNext(false);
    if (fabPlay) fabPlay.onclick = () => locToggle();
    const fabAdd = $('#fabAdd'); if (fabAdd) fabAdd.onclick = openLocalPick;
    const fabList = $('#fabList'); if (fabList) fabList.onclick = () => showMusicPanel(MP.open ? 'dock' : 'open');
    const fabShuffle = $('#fabShuffle');
    if (fabShuffle) fabShuffle.onclick = () => {
      LOC.shuffle = !LOC.shuffle; saveLocPref(); locSyncState();
      toast(LOC.shuffle ? '셔플을 켰어요' : '셔플을 껐어요', '🔀');
    };
    const fabRepeat = $('#fabRepeat');
    if (fabRepeat) fabRepeat.onclick = () => {
      LOC.repeat = LOC.repeat === 'all' ? 'one' : LOC.repeat === 'one' ? 'off' : 'all';
      saveLocPref(); locSyncState();
      toast(LOC.repeat === 'all' ? '전체 반복' : LOC.repeat === 'one' ? '한 곡 반복' : '반복 끄기', '🔁');
    };
    const locPick = $('#locPick');
    if (locPick) locPick.onchange = (ev) => {
      const fs = Array.from(ev.target.files || []);
      try { ev.target.value = ''; } catch (e) { }
      addLocalFiles(fs);
    };
    const seek = $('#fabSeek');
    if (seek) {
      const preview = () => {
        const a = LOC.el, dur = locDurOf();
        if (a && dur > 0) { try { a.currentTime = (Number(seek.value) / 1000) * dur; } catch (e) { } }
        const c = $('#fabCur'); if (c) c.textContent = fmtPlayTime(dur * Number(seek.value) / 1000);
        seek.style.setProperty('--p', (Number(seek.value) / 10).toFixed(1) + '%');
      };
      seek.addEventListener('pointerdown', () => { LOC.seeking = true; });
      seek.addEventListener('input', () => { LOC.seeking = true; preview(); });
      seek.addEventListener('change', () => { preview(); LOC.seeking = false; });
      seek.addEventListener('pointerup', () => { LOC.seeking = false; });
      seek.addEventListener('touchend', () => { LOC.seeking = false; });
    }
    const lockBadge = $('#lockBadge');
    if (lockBadge) {
      lockBadge.addEventListener('pointerdown', (e) => {
        try { lockBadge.setPointerCapture(e.pointerId); } catch (err) { }
        lockHoldStart(e);
      });
      lockBadge.addEventListener('pointerup', lockHoldEnd);
      lockBadge.addEventListener('pointercancel', lockHoldEnd);
      lockBadge.addEventListener('pointerleave', lockHoldEnd);
      lockBadge.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    $('#recenter').onclick = () => {
      setFollow(true);
      if (S.haveFix && M.ok && M.me) M.map.setCenter(M.me.getPosition());
    };
    $('#tgVoice').onclick = () => {
      S.setting.voice = !S.setting.voice;
      $('#tgVoice').classList.toggle('on', S.setting.voice);
      saveSetting();
      if (S.setting.voice) {
        primeTTS();
        toast('음성 코칭을 켰어요', '🔊');
        speak('음성 안내를 켰어요. 1킬로미터마다 알려 드릴게요.');
      } else {
        try { window.speechSynthesis.cancel(); } catch (e) { }
        toast('음성 코칭을 껐어요', '🔇');
      }
    };
    $('#tgVib').onclick = () => {
      S.setting.vib = !S.setting.vib;
      $('#tgVib').classList.toggle('on', S.setting.vib);
      saveSetting();
      if (S.setting.vib) vibrate(60);
    };
    $('#sndVoice').onclick = () => $('#tgVoice').click();
    $('#sndVib').onclick = () => $('#tgVib').click();
    $('#cdSkip').onclick = () => endCountdown(true);
    $('#cdCancel').onclick = () => endCountdown(false);
    $('#swAuto').onclick = () => {
      S.setting.autopause = !S.setting.autopause;
      $('#swAuto').classList.toggle('on', S.setting.autopause);
      $('#swAuto').setAttribute('aria-checked', S.setting.autopause ? 'true' : 'false');
      saveSetting();
      toast(S.setting.autopause ? '자동 일시정지를 켰어요' : '자동 일시정지를 껐어요', S.setting.autopause ? '⏸' : '▶');
    };
    $('#swSim').onclick = () => {
      SIM.on = !SIM.on;
      saveSim(); setSimUI();
      toast(SIM.on ? '실내 시뮬레이션을 켰어요 · 랭킹에는 안 올라가요' : '실내 시뮬레이션을 껐어요', SIM.on ? '🏠' : '📍');
    };
    $('#addShoe').onclick = askAddShoe;
    $('#saveBody').onclick = () => {
      const h = parseFloat($('#inHeight').value) || null;
      const w = parseFloat($('#inWeight').value) || null;
      setProfile({ height: h, weight: w });
      if (w) addBodyRecord({ w });
      renderNumbers();
      toast('저장했어요');
    };
    $('#addInbody').onclick = askInbody;
    $('#mapRetry').onclick = () => { M.loading = null; initMap().then(() => { if (S.haveFix) drawPath(); }); };
    $('#onbStart').onclick = () => finishOnboard(false);
    $('#onbSkip').onclick = () => finishOnboard(true);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        try { window.speechSynthesis.resume(); } catch (e) { }
        resizeMap(140);
        if (S.status === 'running') {
          if (!S.wake) acquireWake();
          if (!S.sim && S.watchId === null) startWatch();
          if (S.sim) startSim();
          saveActive();
        }
      } else saveActive();
    });
    window.addEventListener('resize', () => { resizeMap(140); placeMusicPanel(); });
    window.addEventListener('orientationchange', () => setTimeout(() => resizeMap(160), 220));
    window.addEventListener('online', () => {
      if (!M.ok) initMap().then(() => { if (S.haveFix) drawPath(); resizeMap(140); });
    });
    window.addEventListener('pagehide', saveActive);
  }

  /* ── 삭제 ───────────────────────────────────────────────── */
  function askDelete() {
    if (!detailRec) return;
    showModal({
      title: '이 기록을 지울까요?', body: '지운 기록은 되돌릴 수 없어요.',
      buttons: [
        { label: '그만두기', cls: 'btn-soft', onClick: closeModal },
        {
          label: '지우기', cls: 'btn-primary', onClick: () => {
            if (detailRec.shoe && !detailRec.sim) shoeSub(detailRec.shoe, detailRec.dist);
            setRuns(getRuns().filter((r) => String(r.id) !== String(detailRec.id)));
            detailRec = null; closeModal(); openLog(); toast('기록을 지웠어요');
          }
        }
      ]
    });
  }

  /* ── 이어서 달리기 ────────────────────────────────────── */
  function offerResume(a) {
    const dist = a.dist || 0;
    showModal({
      title: '달리던 기록이 있어요',
      body: '앱이 닫혀서 기록이 멈췄어요. 이어서 달릴까요?',
      grid: [
        { k: '거리', v: fmtDist(dist) + ' km' },
        { k: '시간', v: fmtClock(a.movingMs || 0) },
        { k: '시작', v: new Date(a.start).getHours() + ':' + String(new Date(a.start).getMinutes()).padStart(2, '0') }
      ],
      buttons: [
        {
          label: '이어서 달리기', cls: 'btn-primary', onClick: () => {
            closeModal();
            S.status = 'paused'; S.startWall = a.start; S.start = Date.now() - (a.movingMs || 0);
            S.dist = dist; S.movingMs = a.movingMs || 0; S.pts = a.pts || []; S.kmDone = a.kmDone || 0;
            S.goal = a.goal || 0; S.halfDone = !!a.halfDone; S.goalDone = !!a.goalDone;
            S.dest = a.dest || null; S.dest0 = a.dest0 || 0; S.arrived = !!a.arrived;
            S.sim = !!a.sim;
            S.resumeAt = 0; S.elapsedFrozen = null;
            drawDest(); renderControls(); renderNumbers(); setStatusChip();
            showView('run');
          }
        },
        {
          label: '저장하고 끝내기', cls: 'btn-soft', onClick: () => {
            closeModal();
            S.status = 'paused'; S.startWall = a.start; S.start = Date.now() - (a.movingMs || 0);
            S.dist = dist; S.movingMs = a.movingMs || 0; S.pts = a.pts || []; S.kmDone = a.kmDone || 0;
            S.goal = a.goal || 0; S.halfDone = !!a.halfDone; S.goalDone = !!a.goalDone;
            S.dest = a.dest || null; S.dest0 = a.dest0 || 0; S.arrived = !!a.arrived;
            S.sim = !!a.sim;
            S.elapsedFrozen = null;
            const r = finishRun(); if (r) openLog();
          }
        }
      ],
      mini: { label: '그냥 버리기', onClick: () => { clearActive(); closeModal(); } }
    });
  }

  /* ── 주간 리포트 ──────────────────────────────────────── */
  function weekStartOf(ts) {
    const d = new Date(ts); d.setHours(0, 0, 0, 0);
    const day = (d.getDay() + 6) % 7;          // 월요일이 주의 시작
    d.setDate(d.getDate() - day);
    return d.getTime();
  }
  function weekAgg(list) {
    let dist = 0, ms = 0, kcal = 0;
    list.forEach((r) => { dist += r.dist || 0; ms += r.moving || 0; kcal += kcalOf(r); });
    return { n: list.length, dist, ms, kcal };
  }
  function maybeWeeklyReport() {
    const runs = getRuns();
    if (!runs.length) return;
    const thisWeek = weekStartOf(Date.now());
    const from = thisWeek - 7 * 86400000;
    const list = runs.filter((r) => r.start >= from && r.start < thisWeek);
    if (!list.length) return;                  // 뛴 기록이 없는 주는 조용히 넘어간다
    const key = localDateKey(from);
    if (read(LS_WEEKREP, '') === key) return;
    write(LS_WEEKREP, key);
    showWeekReport(list, from, thisWeek);
  }
  async function drawWeekCard(list, from, to) {
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const INK = '#111417', SUB = '#6b7280', FAINT = '#9ca3af';
    const F = (w, s) => `${w} ${s}px -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`;
    const P = 80;

    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    const grad = g.createLinearGradient(0, 0, 0, H * 0.7);
    grad.addColorStop(0, '#eefaf2'); grad.addColorStop(0.5, '#f7fdf9'); grad.addColorStop(1, '#ffffff');
    g.fillStyle = grad; g.fillRect(0, 0, W, H * 0.7);

    const a = weekAgg(list);
    const prevFrom = from - 7 * 86400000;
    const prev = weekAgg(getRuns().filter((r) => r.start >= prevFrom && r.start < from));
    const diff = a.dist - prev.dist;

    g.textBaseline = 'alphabetic';
    const icon = await loadIcon();
    let tx = P;
    if (icon) {
      const sz = 76;
      g.save(); roundRect(g, P, 74, sz, sz, 18); g.clip();
      g.drawImage(icon, P, 74, sz, sz);
      g.restore();
      tx = P + sz + 20;
    }
    g.fillStyle = SUB; g.font = F(600, 27); g.fillText('오늘도', tx, 106);
    g.fillStyle = INK; g.font = F(800, 56); g.fillText('심장 ON', tx, 162);

    const fmtD = (t) => { const d = new Date(t); return `${d.getMonth() + 1}. ${d.getDate()}.`; };
    g.fillStyle = SUB; g.font = F(600, 30); g.textAlign = 'right';
    g.fillText(`지난주 · ${fmtD(from)} ~ ${fmtD(to - 1)}`, W - P, 122);
    g.textAlign = 'left';

    g.fillStyle = '#16a34a'; g.font = F(700, 34);
    g.fillText('지난주 리포트', P, 250);

    const total = (a.dist / 1000).toFixed(1);
    g.fillStyle = INK; g.font = F(800, 200);
    const tw = g.measureText(total).width;
    g.fillText(total, P - 6, 440);
    g.fillStyle = SUB; g.font = F(700, 52);
    g.fillText('km', P + tw + 8, 440);

    const cheer = a.n >= 3 ? `우와, 지난주에 ${a.n}번 달렸어요!` : `지난주에 ${a.n}번 달렸어요.`;
    g.fillStyle = INK; g.font = F(700, 44); g.fillText(cheer, P, 530);
    const cmp = !prev.n ? '비교할 지난주 기록은 없어요'
      : diff > 0 ? `그 전 주보다 ${(diff / 1000).toFixed(1)}km 더 뛰었어요`
        : diff < 0 ? `그 전 주보다 ${Math.abs(diff / 1000).toFixed(1)}km 적어요`
          : '그 전 주와 똑같이 뛰었어요';
    g.fillStyle = FAINT; g.font = F(600, 30); g.fillText(cmp, P, 580);

    const stats = [['횟수', `${a.n}회`], ['시간', fmtClock(a.ms)], ['칼로리', a.kcal.toLocaleString('ko-KR') + ' kcal']];
    let x = P;
    stats.forEach(([k, v]) => {
      g.fillStyle = FAINT; g.font = F(600, 28); g.fillText(k, x, 700);
      g.fillStyle = INK; g.font = F(700, 52); g.fillText(v, x, 762);
      x += 330;
    });

    const byDay = [0, 0, 0, 0, 0, 0, 0];
    list.forEach((r) => { const d = new Date(r.start); const i = (d.getDay() + 6) % 7; byDay[i] += r.dist || 0; });
    const maxD = Math.max.apply(null, byDay.concat([1]));
    const bx0 = P, by0 = 860, bw = W - P * 2, bh = 170, gap = 22;
    const dayW = (bw - gap * 6) / 7;
    ['월', '화', '수', '목', '금', '토', '일'].forEach((dn, i) => {
      const x0 = bx0 + i * (dayW + gap);
      g.fillStyle = '#eef0f3'; g.fillRect(x0, by0, dayW, bh);
      const hh = Math.round(bh * (byDay[i] / maxD));
      if (hh > 0) { g.fillStyle = '#16a34a'; g.fillRect(x0, by0 + bh - hh, dayW, hh); }
      g.fillStyle = byDay[i] ? INK : FAINT; g.font = F(700, 24); g.textAlign = 'center';
      g.fillText(dn, x0 + dayW / 2, by0 + bh + 34);
      g.textAlign = 'left';
    });

    g.fillStyle = FAINT; g.font = F(600, 26);
    g.fillText('지난주 · 달린 기록', P, H - 62);
    g.textAlign = 'right';
    g.fillStyle = INK; g.font = F(700, 28);
    g.fillText('오늘도 심장 ON', W - P, H - 62);
    g.textAlign = 'left';
    return cv;
  }
  async function showWeekReport(list, from, to) {
    const cv = await drawWeekCard(list, from, to);
    const url = cv.toDataURL('image/png');
    cv.toBlob((blob) => {
      const file = new File([blob], `심장ON-주간-${localDateKey(from)}.png`, { type: 'image/png' });
      showModal({
        title: '지난주 리포트',
        body: '한 주 동안 이만큼 뛰었어요. 이미지로 남겨 보세요.',
        html: `<img class="resultcard" src="${url}" alt="지난주 리포트">`,
        buttons: [
          { label: '이미지 저장', cls: 'btn-primary', onClick: () => downloadFile(file) },
          { label: '닫기', cls: 'btn-soft', onClick: closeModal }
        ]
      });
    }, 'image/png');
  }

  /* ── 코스(내 코스 · 추천 장소) ────────────────────────── */
  /* 추천 장소는 카카오 장소검색으로 실제 좌표를 확인한 곳만 넣는다. */
  const CURATED = [
    { name: '풍영정천', lat: 35.1771, lng: 126.81237, note: '광산구 월곡동 · 하천 산책로' },
    { name: '상무시민공원', lat: 35.15353, lng: 126.84091, note: '서구 치평동 · 공원 둘레' },
    { name: '광주천', lat: 35.1683, lng: 126.86422, note: '서구 동천동 · 도심 하천' },
    { name: '승촌보', lat: 35.06533, lng: 126.76158, note: '남구 승촌동 · 영산강 자전거길' },
    { name: '광주호호수생태원', lat: 35.18497, lng: 127.00046, note: '북구 충효동 · 호수 둘레' }
  ];

  function getCourses() {
    const v = read(LS_COURSES, []);
    return Array.isArray(v) ? v : [];
  }
  function askSaveCourse(rec) {
    if (!rec || !rec.pts || rec.pts.length < 2) { toast('경로가 없어 코스로 저장할 수 없어요'); return; }
    const d = new Date(rec.start);
    const dflt = `${d.getMonth() + 1}월 ${d.getDate()}일 코스`;
    showModal({
      title: '내 코스에 저장',
      body: `${fmtDist(rec.dist)}km 경로를 담아 두면 지도에서 다시 볼 수 있어요.`,
      html: `<div class="dsearch"><input id="courseName" type="text" value="${escapeHtml(dflt)}" maxlength="24" placeholder="코스 이름"></div>`,
      buttons: [
        {
          label: '저장', cls: 'btn-primary', onClick: () => {
            const el = $('#courseName');
            const name = ((el && el.value) || dflt).trim().slice(0, 24) || dflt;
            const list = getCourses().filter((c) => c.id !== 'c' + rec.id);
            list.unshift({ id: 'c' + rec.id, name, dist: rec.dist, pts: rec.pts, at: rec.start });
            write(LS_COURSES, list.slice(0, 20));
            closeModal(); renderCourses(); toast('내 코스에 담았어요');
          }
        },
        { label: '취소', cls: 'btn-soft', onClick: closeModal }
      ]
    });
    setTimeout(() => { const i = $('#courseName'); if (i) { i.focus(); i.select(); } }, 120);
  }
  function renderCourses() {
    const box = $('#courseBox');
    if (!box) return;
    const mine = getCourses();
    const mineRows = mine.length
      ? mine.map((c) => `<button class="crow" data-c="${escapeHtml(c.id)}">
          <span class="cn">${escapeHtml(c.name)}</span>
          <span class="cd">${fmtDist(c.dist)}km · ${new Date(c.at).getMonth() + 1}/${new Date(c.at).getDate()}</span>
        </button>`).join('')
      : '<p class="fine" style="margin:0 0 2px">기록 상세에서 「이 코스를 내 코스에 저장」을 누르면 여기에 쌓여요.</p>';
    const recRows = CURATED.map((p, i) => `<button class="crow" data-p="${i}">
        <span class="cn">${escapeHtml(p.name)}</span>
        <span class="cd">${escapeHtml(p.note)}</span>
      </button>`).join('');
    box.innerHTML = `<div class="bhead"><span class="sect" style="margin:0">코스</span>
      <button class="blink" id="courseHelp">설명</button></div>
      <div class="ctitle">내 코스</div>${mineRows}
      <div class="ctitle">광주 추천 장소</div>${recRows}`;
    box.querySelectorAll('[data-c]').forEach((b) => {
      b.onclick = () => {
        const c = getCourses().find((x) => x.id === b.dataset.c);
        if (c) showCourseOnMap(c);
      };
    });
    box.querySelectorAll('[data-p]').forEach((b) => {
      b.onclick = () => {
        const p = CURATED[Number(b.dataset.p)];
        if (!p) return;
        setDest({ lat: p.lat, lng: p.lng, name: p.name });
        showView('run');
        toast(`${p.name}까지 달려 볼까요?`);
      };
    });
    const help = $('#courseHelp');
    if (help) help.onclick = () => showModal({
      title: '코스',
      body: '내 코스는 저장한 경로를 지도에 그대로 띄워 다시 달릴 수 있어요. 추천 장소는 광주에서 실제로 있는 곳이고, 누르면 그곳이 목적지로 잡혀 남은 거리를 알려 드려요.',
      buttons: [{ label: '닫기', cls: 'btn-soft', onClick: closeModal }]
    });
  }
  function showCourseOnMap(c) {
    showView('run');
    if (!M.ok || !M.map) { toast('지도를 불러오지 못했어요'); return; }
    const path = (c.pts || []).map((p) => new kakao.maps.LatLng(p[0], p[1]));
    if (!path.length) { toast('경로가 없어요'); return; }
    if (M.ghost) { M.ghost.setMap(null); M.ghost = null; }
    M.ghost = new kakao.maps.Polyline({ map: M.map, path, strokeWeight: 7, strokeColor: '#111417', strokeOpacity: .55, strokeStyle: 'dashed' });
    const b = new kakao.maps.LatLngBounds();
    path.forEach((p) => b.extend(p));
    M.map.setBounds(b, 38, 38, 38, 38);
    setFollow(false);
    toast(`내 코스 · ${c.name} (${fmtDist(c.dist)}km)`);
  }

  /* ── 스트릭 · 배지 ─────────────────────────────────────── */
  const BADGES = [
    { id: 'first', name: '첫 발걸음', desc: '첫 러닝을 저장했어요', test: (s) => s.n >= 1 },
    { id: 'd5', name: '5km 돌파', desc: '한 번에 5km를 달렸어요', test: (s) => s.best >= 5000 },
    { id: 'd10', name: '10km 돌파', desc: '한 번에 10km를 달렸어요', test: (s) => s.best >= 10000 },
    { id: 's3', name: '3일 연속', desc: '3일 내리 달렸어요', test: (s) => s.streak >= 3 },
    { id: 's7', name: '일주일 개근', desc: '7일 내리 달렸어요', test: (s) => s.streak >= 7 },
    { id: 's30', name: '한 달 개근', desc: '30일 내리 달렸어요', test: (s) => s.streak >= 30 },
    { id: 'k50', name: '누적 50km', desc: '모두 합쳐 50km를 넘겼어요', test: (s) => s.total >= 50000 },
    { id: 'k100', name: '누적 100km', desc: '모두 합쳐 100km를 넘겼어요', test: (s) => s.total >= 100000 }
  ];

  function runDays(runs) {
    const set = {};
    runs.forEach((r) => { set[localDateKey(r.start)] = true; });
    return set;
  }
  function streakInfo(runs) {
    const days = runDays((runs || getRuns()).filter((r) => !r.sim));
    const key = (d) => localDateKey(d.getTime());
    const cur = new Date();
    const today = key(cur);
    const ranToday = !!days[today];
    if (!ranToday) cur.setDate(cur.getDate() - 1);
    let n = 0;
    while (days[key(cur)]) { n++; cur.setDate(cur.getDate() - 1); }
    return { streak: n, ranToday, pendingToday: !ranToday && n > 0 };
  }
  function runStats(runs) {
    const list = (runs || getRuns()).filter((r) => !r.sim);
    let total = 0, best = 0;
    list.forEach((r) => { total += r.dist || 0; if ((r.dist || 0) > best) best = r.dist || 0; });
    const st = streakInfo(list);
    return { n: list.length, total, best, streak: st.streak, ranToday: st.ranToday, pendingToday: st.pendingToday };
  }
  function earnedBadges(stats) {
    return BADGES.filter((b) => { try { return b.test(stats); } catch (e) { return false; } }).map((b) => b.id);
  }
  function savedBadges() {
    const v = read(LS_BADGES, []);
    return Array.isArray(v) ? v : [];
  }
  function checkBadges() {
    const stats = runStats();
    const got = earnedBadges(stats);
    const have = savedBadges();
    const fresh = got.filter((id) => have.indexOf(id) < 0);
    if (fresh.length) {
      const stamp = localDateKey(Date.now());
      write(LS_BADGES, have.concat(fresh.map((id) => ({ id, at: stamp }))));
    }
    return fresh.map((id) => (BADGES.find((b) => b.id === id) || {}).name).filter(Boolean);
  }
  function openBadges() {
    const have = savedBadges().map((b) => b.id);
    const rows = BADGES.map((b) => {
      const ok = have.indexOf(b.id) >= 0;
      return `<div class="brow2${ok ? ' got' : ''}">
        <span class="bmark">${ok ? '★' : '☆'}</span>
        <span class="btxt"><b>${b.name}</b><i>${b.desc}</i></span>
      </div>`;
    }).join('');
    showModal({
      title: '배지함',
      body: `${have.length} / ${BADGES.length} 개를 모았어요.`,
      html: `<div class="brows">${rows}</div>`,
      buttons: [{ label: '닫기', cls: 'btn-soft', onClick: closeModal }]
    });
  }
  function renderStreak() {
    const box = $('#streakCard');
    if (!box) return;
    const st = streakInfo();
    if (!st.streak) {
      box.innerHTML = `<span class="fl">오늘</span><b>첫 기록을 남겨 보세요</b><i>달리면 하루부터 쌓입니다</i>`;
      return;
    }
    box.innerHTML = `<span class="fl">🔥</span><b>${st.streak}일 연속</b>` +
      `<i>${st.pendingToday ? `오늘 뛰면 ${st.streak + 1}일!` : '오늘도 채웠어요'}</i>`;
  }
  function renderBadgeBox() {
    const box = $('#badgeBox');
    if (!box) return;
    const stats = runStats();
    const got = earnedBadges(stats);
    const chips = BADGES.map((b) => `<span class="bchip${got.indexOf(b.id) >= 0 ? ' got' : ''}">${b.name}</span>`).join('');
    box.innerHTML = `<div class="bhead"><span class="sect" style="margin:0">배지 ${got.length}/${BADGES.length}</span>
      <button class="blink" id="openBadges">배지함</button></div>
      <div class="bchips">${chips}</div>`;
    const btn = $('#openBadges');
    if (btn) btn.onclick = openBadges;
  }

  /* ── 오늘 날씨 (open-meteo, 키 없이) ──────────────────── */
  const WX_TEXT = (c) => {
    if (c === 0) return ['맑음', '뛰기 좋아요'];
    if (c <= 2) return ['대체로 맑음', '뛰기 좋아요'];
    if (c === 3) return ['흐림', '뛰기 괜찮아요'];
    if (c === 45 || c === 48) return ['안개', '안전하게 뛰세요'];
    if (c >= 51 && c <= 57) return ['이슬비', '미끄러움 조심'];
    if (c >= 61 && c <= 67) return ['비', '비 조심하세요'];
    if (c >= 71 && c <= 77) return ['눈', '눈길 조심'];
    if (c >= 80 && c <= 82) return ['소나기', '소나기 조심'];
    if (c === 85 || c === 86) return ['눈', '눈길 조심'];
    if (c >= 95) return ['천둥번개', '실내 운동을 권해요'];
    return ['', '오늘도 뛰어 볼까요'];
  };
  const PM_GRADE = (v) => (v == null ? null : v <= 15 ? '좋음' : v <= 35 ? '보통' : v <= 75 ? '나쁨' : '매우 나쁨');

  function wxPlace() {
    const p = getRuns()[0];
    if (S.lastFix) return { lat: S.lastFix[0], lng: S.lastFix[1] };
    return lastKnownCenter();
  }
  async function fetchWeather() {
    const c = wxPlace();
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat.toFixed(4)}&longitude=${c.lng.toFixed(4)}`
      + '&current=temperature_2m,apparent_temperature,weather_code&hourly=precipitation_probability&forecast_days=1&timezone=auto';
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) throw new Error('weather ' + r.status);
    const j = await r.json();
    const cur = j.current || {};
    let rain = null;
    try {
      const times = (j.hourly && j.hourly.time) || [], probs = (j.hourly && j.hourly.precipitation_probability) || [];
      const nowIso = (cur.time || new Date().toISOString()).slice(0, 13);
      let i = times.findIndex((t) => String(t).slice(0, 13) === nowIso);
      if (i < 0) i = 0;
      const next = probs.slice(i, i + 3).filter((v) => v != null);
      if (next.length) rain = Math.max.apply(null, next);
    } catch (e) { }
    return { at: Date.now(), temp: cur.temperature_2m, feel: cur.apparent_temperature, code: cur.weather_code, rain };
  }
  async function fetchAir() {
    const c = wxPlace();
    const u = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${c.lat.toFixed(4)}&longitude=${c.lng.toFixed(4)}&current=pm10,pm2_5&timezone=auto`;
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) throw new Error('air ' + r.status);
    const j = await r.json();
    const cur = j.current || {};
    return { pm10: cur.pm10, pm25: cur.pm2_5 };
  }
  function renderStrip(wx, air) {
    const box = $('#homeStrip');
    if (!box) return;
    const st = streakInfo();
    const bits = [];
    if (wx && isFinite(wx.temp)) {
      const [sky, advice] = WX_TEXT(wx.code);
      bits.push(`<span class="t"><b>${Math.round(wx.temp)}°</b> ${sky}</span>`);
      bits.push(`<span class="a">${advice}</span>`);
      const extra = [];
      if (wx.rain != null && wx.rain >= 30) extra.push(`비 ${wx.rain}%`);
      else if (wx.rain != null) extra.push(`비 ${wx.rain}%`);
      if (air && air.pm25 != null) extra.push(`미세먼지 ${PM_GRADE(air.pm25)}`);
      if (wx.temp >= 30) extra.push('더워요 · 물 챙기세요');
      if (wx.temp <= 0) extra.push('추워요 · 장갑 챙기세요');
      if (extra.length) bits.push(`<span class="d">${extra.join(' · ')}</span>`);
    }
    if (st.streak) bits.push(`<span class="s">🔥 ${st.streak}일 연속${st.pendingToday ? ` · 오늘 뛰면 ${st.streak + 1}일` : ''}</span>`);
    box.innerHTML = bits.join('');
    box.hidden = !bits.length;
  }
  async function loadWeather(force) {
    const cached = read(LS_WX, null);
    if (!force && cached && cached.at && Date.now() - cached.at < 30 * 60 * 1000) {
      renderStrip(cached.wx, cached.air);
      return;
    }
    try {
      const wx = await fetchWeather();
      let air = null;
      try { air = await fetchAir(); } catch (e) { air = null; }
      write(LS_WX, { at: Date.now(), wx, air });
      renderStrip(wx, air);
    } catch (e) {
      if (cached) renderStrip(cached.wx, cached.air);
      else renderStrip(null, null);
    }
  }

  /* ── 목적지 러닝 ────────────────────────────────────────── */
  const ARRIVE_M = 50;
  const DIR8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  const escapeHtml = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtM = (m) => (m == null ? '—' : (m >= 1000 ? (m / 1000).toFixed(1) + 'km' : Math.round(m) + 'm'));

  function bearingDeg(from, to) {
    const r = Math.PI / 180;
    const y = Math.sin((to[1] - from[1]) * r) * Math.cos(to[0] * r);
    const x = Math.cos(from[0] * r) * Math.sin(to[0] * r) - Math.sin(from[0] * r) * Math.cos(to[0] * r) * Math.cos((to[1] - from[1]) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }
  function here() {
    const p = S.pts[S.pts.length - 1];
    return p ? [p[0], p[1]] : S.lastFix;
  }
  function remainM() {
    const h = here();
    if (!S.dest || !h) return null;
    return haversine(h, [S.dest.lat, S.dest.lng]);
  }
  /* ── 목적지 길안내 (OSM 보행 경로) ─────────────────────── */
  // routing.openstreetmap.de 의 보행 라우터(OSRM)를 쓴다. 키가 필요 없고 CORS 가 열려 있다.
  const FOOT_API = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';

  async function fetchFoot(from, to) {
    const u = FOOT_API + `${from[1].toFixed(6)},${from[0].toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`
      + '?overview=full&geometries=geojson&alternatives=false&steps=false';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 9000);
    try {
      const r = await fetch(u, { signal: ctl.signal });
      if (!r.ok) throw new Error('http ' + r.status);
      const j = await r.json();
      const rt = j && j.routes && j.routes[0];
      const line = rt && rt.geometry && rt.geometry.coordinates;
      if (!line || line.length < 2) throw new Error('no-route');
      return { pts: line.map((c) => [c[1], c[0]]), dist: rt.distance || 0 };
    } finally { clearTimeout(t); }
  }

  function takeRoute(r) {
    G.pts = r.pts;
    G.cum = new Array(r.pts.length);
    let sum = 0;
    G.cum[r.pts.length - 1] = 0;
    for (let i = r.pts.length - 2; i >= 0; i--) { sum += haversine(r.pts[i], r.pts[i + 1]); G.cum[i] = sum; }
    G.dist = sum;
    G.idx = 0; G.remain = sum; G.failed = false; G.at = Date.now(); G.fitAt = 0;
    const h = here();
    if (h) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < r.pts.length; i++) { const d = haversine(h, r.pts[i]); if (d < bd) { bd = d; bi = i; } }
      G.idx = bi;
    }
    updateGuide(true);
    fitGuide(true);
  }

  async function ensureRoute(force) {
    if (!S.dest) return;
    const h = here();
    if (!h) return;
    const now = Date.now();
    if (G.fetching) return;
    if (!force && G.pts && now - G.at < 120000) return;
    if (!force && !G.pts && now - G.tryAt < 15000) return;
    G.tryAt = now; G.fetching = true;
    const had = !!G.pts;
    try {
      const r = await fetchFoot(h, S.dest);
      takeRoute(r);
      if (!had) toast(`걸어서 ${fmtM(G.dist)} · 길안내를 그렸어요`);
    } catch (e) {
      G.failed = true;
      if (!had) toast('길안내를 불러오지 못했어요 · 방향으로 알려 드려요');
    }
    G.fetching = false;
  }

  // 내 위치에서 가장 가까운 경로 지점을 기준으로 이미 지나온 구간을 잘라 낸다.
  function updateGuide() {
    if (!M.ok || !M.gLine) return;
    const h = here();
    if (!S.dest || !G.pts || G.pts.length < 2 || !h) { clearGuide(); return; }
    let bi = G.idx, bd = Infinity;
    const from = Math.max(0, G.idx - 30), to = Math.min(G.pts.length, G.idx + 800);
    for (let i = from; i < to; i++) {
      const d = haversine(h, G.pts[i]);
      if (d < bd) { bd = d; bi = i; }
    }
    G.idx = bi;
    G.remain = (G.cum[bi] || 0) + bd;
    const rem = G.pts.slice(bi).map((p) => new kakao.maps.LatLng(p[0], p[1]));
    if (bd < 45) rem.unshift(new kakao.maps.LatLng(h[0], h[1]));
    M.gCase.setPath(rem);
    M.gLine.setPath(rem);
    fadeTrack(true);
    fitGuide();
    renderGoal();
  }

  function clearGuide() {
    try { if (M.gCase) M.gCase.setPath([]); if (M.gLine) M.gLine.setPath([]); } catch (e) { }
    fadeTrack(false);
  }

  // 남은 안내선과 내 위치가 한눈에 들어오게 지도 줌을 맞춘다(사용자가 지도를 끌었으면 그대로 둠).
  function fitGuide(force) {
    if (!M.ok || !M.map || !S.follow || !G.pts || !G.pts.length || !S.dest) return;
    const now = Date.now();
    if (!force && now - (G.fitAt || 0) < 4500) return;
    G.fitAt = now;
    const b = new kakao.maps.LatLngBounds();
    const h = here();
    if (h) b.extend(new kakao.maps.LatLng(h[0], h[1]));
    const step = Math.max(1, Math.floor((G.pts.length - G.idx) / 40));
    for (let i = G.idx; i < G.pts.length; i += step) b.extend(new kakao.maps.LatLng(G.pts[i][0], G.pts[i][1]));
    const e = G.pts[G.pts.length - 1];
    b.extend(new kakao.maps.LatLng(e[0], e[1]));
    try { M.map.setBounds(b, 34, 34, 34, 34); } catch (err) { }
  }

  function updateNeedle() {
    if (!M.needle) return;
    const h = here();
    if (!S.dest || !h || S.arrived || (G.pts && G.pts.length > 1)) { M.needle.style.display = 'none'; return; }
    const b = bearingDeg(h, [S.dest.lat, S.dest.lng]);
    M.needle.style.display = 'block';
    M.needle.style.transform = `translate(-50%,-50%) rotate(${b}deg)`;
  }
  function drawDest() {
    if (!M.ok || !M.map) return;
    if (M.destOv) { M.destOv.setMap(null); M.destOv = null; }
    if (!S.dest) return;
    const el = document.createElement('div');
    el.className = 'destpin';
    el.innerHTML = `<span class="dp-body"></span><span class="dp-label">${escapeHtml(S.dest.name)}</span>`;
    M.destOv = new kakao.maps.CustomOverlay({
      map: M.map, position: new kakao.maps.LatLng(S.dest.lat, S.dest.lng),
      content: el, yAnchor: 1, xAnchor: .5, zIndex: 6
    });
  }
  function setDest(d) {
    S.dest = { lat: d.lat, lng: d.lng, name: d.name || '목적지' };
    S.arrived = false; S.dest0 = 0;
    G.pts = null; G.cum = null; G.idx = 0; G.remain = null; G.dist = 0; G.failed = false; G.fitAt = 0;
    clearGuide();
    if (S.goal) { S.goal = 0; S.setting.goal = 0; saveSetting(); }
    drawDest(); syncGoalChips(); renderGoal(); setStatusChip(); updateNeedle();
    if (M.map && S.status === 'idle') {
      M.map.setCenter(new kakao.maps.LatLng(d.lat, d.lng));
      M.map.setLevel(4);
    }
    toast('목적지 · ' + S.dest.name);
    ensureRoute(true);
  }
  function clearDest() {
    S.dest = null; S.arrived = false; S.dest0 = 0;
    G.pts = null; G.cum = null; G.idx = 0; G.remain = null; G.dist = 0; G.failed = false;
    clearGuide();
    if (M.destOv) { M.destOv.setMap(null); M.destOv = null; }
    updateNeedle(); syncGoalChips(); renderGoal();
  }
  function askDestPick() {
    showModal({
      title: '목적지까지',
      body: '약속 장소를 정하면 그곳까지 남은 거리와 방향을 알려 드려요. 50m 안에 들어오면 도착이라고 알려 드립니다.',
      buttons: [
        { label: '지도에서 고르기', cls: 'btn-primary', onClick: () => { closeModal(); beginMapPick(); } },
        { label: '이름으로 찾기', cls: 'btn-soft', onClick: () => { closeModal(); askDestSearch(); } }
      ],
      mini: S.dest ? { label: '목적지 지우기', onClick: () => { closeModal(); clearDest(); } } : null
    });
  }
  function beginMapPick() {
    ensureKakao().then((ok) => {
      if (!ok || !M.map) { toast('지도를 불러오지 못했어요. 이름으로 찾아 주세요.'); return; }
      M.pick = true;
      $('#pickHint').hidden = false;
    });
  }
  function takePick(latLng) {
    if (!M.pick) return;
    M.pick = false;
    $('#pickHint').hidden = true;
    const lat = latLng.getLat(), lng = latLng.getLng();
    setDest({ lat, lng, name: '고른 지점' });
    reverseName(lat, lng).then((n) => {
      if (n && S.dest && S.dest.lat === lat && S.dest.lng === lng) {
        S.dest.name = n; drawDest(); renderGoal();
      }
    }).catch(() => { });
  }
  function reverseName(lat, lng) {
    return new Promise((resolve) => {
      try {
        if (!kakao.maps.services) return resolve('');
        new kakao.maps.services.Geocoder().coord2Address(lng, lat, (res, st) => {
          if (st !== kakao.maps.services.Status.OK || !res.length) return resolve('');
          const a = res[0].road_address || res[0].address;
          if (!a) return resolve('');
          resolve(a.road_name || a.address_name || '');
        });
      } catch (e) { resolve(''); }
    });
  }
  function askDestSearch() {
    showModal({
      title: '목적지 찾기',
      body: '장소 이름이나 주소를 넣어 주세요. 예: 광주시청, 상무지구역',
      html: '<div class="dsearch"><input id="destQ" type="text" placeholder="장소 이름" autocomplete="off" enterkeyhint="search"><button class="btn btn-primary" id="destGo">찾기</button></div><div class="dlist" id="destList"></div>',
      buttons: [{ label: '닫기', cls: 'btn-soft', onClick: closeModal }],
      after: (sheet) => {
        const q = sheet.querySelector('#destQ');
        const go = () => runDestSearch(q.value.trim());
        sheet.querySelector('#destGo').onclick = go;
        q.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } };
        setTimeout(() => q.focus(), 120);
      }
    });
  }
  async function runDestSearch(q) {
    if (!q) { toast('무엇을 찾을까요?'); return; }
    const ok = await ensureKakao();
    const box = $('#destList');
    if (!ok || !kakao.maps.services) { if (box) box.innerHTML = '<p class="fine">검색을 쓸 수 없어요. 지도에서 골라 주세요.</p>'; return; }
    if (box) box.innerHTML = '<p class="fine">찾는 중…</p>';
    new kakao.maps.services.Places().keywordSearch(q, (data, status) => {
      const host = $('#destList');
      if (!host) return;
      if (status !== kakao.maps.services.Status.OK || !data.length) {
        host.innerHTML = '<p class="fine">찾지 못했어요. 다른 이름으로 해 보세요.</p>';
        return;
      }
      host.innerHTML = data.slice(0, 8).map((d, i) =>
        `<button class="drow" data-i="${i}"><b>${escapeHtml(d.place_name)}</b><span>${escapeHtml(d.road_address_name || d.address_name)}</span></button>`
      ).join('');
      host.querySelectorAll('.drow').forEach((b) => {
        b.onclick = () => {
          const d = data[Number(b.dataset.i)];
          setDest({ lat: Number(d.y), lng: Number(d.x), name: d.place_name });
          closeModal();
        };
      });
    });
  }
  function checkArrived() {
    if (S.status !== 'running' || !S.dest || S.arrived) return;
    const r = remainM();
    if (r == null || r > ARRIVE_M) return;
    S.arrived = true; S.goalDone = true;
    vibrate([180, 90, 180, 90, 320]);
    speak('목적지에 도착했어요! 수고하셨어요.');
    toast('목적지에 도착했어요');
    updateNeedle(); renderGoal(); setStatusChip();
  }

  /* ── 전국 주간 랭킹 ─────────────────────────────────────── */
  // 이번 주(월~일) 누적 거리만 익명 로그인으로 올리고, 전국 순위를 읽어 온다.
  // 위치·경로·기록은 올리지 않는다. 참여를 끄면 올린 기록을 지운다.
  const LS_NICK = 'runlog.nick.v1';
  const LS_RANK = 'runlog.rank.v1';
  const FB_VER = '10.12.2';
  const FB_CFG = {
    apiKey: 'AIzaSyCOt6SBU_DNb_3qNi0wrFjXN8BrtZAFRdg',
    authDomain: 'giyeong-apps.firebaseapp.com',
    projectId: 'giyeong-apps',
    storageBucket: 'giyeong-apps.firebasestorage.app',
    messagingSenderId: '519286222465',
    appId: '1:519286222465:web:b43695aaeace100498a780'
  };
  const RANK_TOP = 50;
  const RK = { on: false, nick: '', uid: null, week: '', list: null, mine: null, loading: false, q: false, err: '' };
  let FB = null, FBP = null;
  const KST = 9 * 3600 * 1000;
  const pad2 = (n) => String(n).padStart(2, '0');
  const rankEsc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function getNick() { const v = read(LS_NICK, ''); return typeof v === 'string' ? v.slice(0, 16) : ''; }
  function setNick(v) { write(LS_NICK, v); RK.nick = v; }
  function getRankCfg() {
    const v = read(LS_RANK, {});
    return { on: !!(v && v.on), uid: (v && v.uid) || null, week: (v && v.week) || '', syncedAt: (v && v.syncedAt) || 0, meters: (v && v.meters) || 0 };
  }
  function setRankCfg(p) {
    const v = Object.assign(getRankCfg(), p);
    write(LS_RANK, v);
    RK.on = !!v.on; RK.uid = v.uid; RK.week = v.week || RK.week;
    return v;
  }

  // 이번 주는 한국 시간 월요일 00:00 ~ 일요일 24:00. 여행 중이어도 같은 주로 묶인다.
  function weekKeyOf(ts) {
    const d = new Date(ts + KST);
    const back = (d.getUTCDay() + 6) % 7;
    const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back));
    return `${mon.getUTCFullYear()}-${pad2(mon.getUTCMonth() + 1)}-${pad2(mon.getUTCDate())}`;
  }
  function weekStartMs(ts) {
    const [y, mo, da] = weekKeyOf(ts).split('-').map(Number);
    return Date.UTC(y, mo - 1, da) - KST;
  }
  function weekLabel(k) {
    const [y, mo, da] = k.split('-').map(Number);
    const a = new Date(Date.UTC(y, mo - 1, da));
    const b = new Date(a.getTime() + 6 * 86400000);
    return `${a.getUTCMonth() + 1}.${a.getUTCDate()} ~ ${b.getUTCMonth() + 1}.${b.getUTCDate()}`;
  }
  function weeklyMeters(ts) {
    const ws = weekStartMs(ts || Date.now());
    // 실내 시뮬레이션 기록은 랭킹 거리에서 뺌다
    return getRuns().reduce((s, r) => (r.start >= ws && !r.sim ? s + (r.dist || 0) : s), 0);
  }

  /* Firebase는 랭킹 화면을 처음 열 때 내려받는다(앱 첫 화면은 가볍게). */
  function fbEnsure() {
    if (FBP) return FBP;
    FBP = Promise.all([
      import('https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-firestore.js')
    ]).then(([appM, authM, dbM]) => {
      const app = (appM.getApps && appM.getApps().length) ? appM.getApp() : appM.initializeApp(FB_CFG);
      FB = { app, authM, dbM, auth: authM.getAuth(app), db: dbM.getFirestore(app) };
      return FB;
    }).catch((e) => { FBP = null; throw e; });
    return FBP;
  }
  async function fbUid() {
    const s = await fbEnsure();
    if (s.auth.currentUser) return s.auth.currentUser.uid;
    const res = await s.authM.signInAnonymously(s.auth);
    return res.user.uid;
  }
  const withTimeout = (p, ms, msg) => Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(msg || 'timeout')), ms))
  ]);

  /* 내 이번 주 기록을 올린다(참여 중일 때만). */
  async function rankSync(silent) {
    if (!RK.on) return null;
    const nick = getNick();
    if (!nick) return null;
    const s = await fbEnsure();
    const uid = await fbUid();
    const wk = weekKeyOf(Date.now());
    const meters = Math.max(0, Math.round(weeklyMeters()));
    const cfg = getRankCfg();
    const ref = s.dbM.doc(s.db, 'runlog_board', uid + '_' + wk);
    if (cfg.syncedAt && cfg.week === wk && meters < cfg.meters) {
      // 기록을 지워 이번 주 거리가 줄면 규칙이 수정을 막는다 → 지우고 다시 올린다
      try { await s.dbM.deleteDoc(ref); } catch (e) { }
    }
    await s.dbM.setDoc(ref, { nick: nick.slice(0, 16), meters, week: wk, uid, at: Date.now() });
    setRankCfg({ uid, week: wk, syncedAt: Date.now(), meters });
    if (!silent) toast('이번 주 ' + fmtDist(meters) + 'km 올렸어요');
    return meters;
  }

  /* 참여를 끄면 올린 기록을 지운다(지울 수 있는 건 본인 기록뿐). */
  async function rankRemove() {
    const s = await fbEnsure();
    const uid = s.auth.currentUser ? s.auth.currentUser.uid : null;
    if (!uid) return;
    const wk = weekKeyOf(Date.now());
    try { await s.dbM.deleteDoc(s.dbM.doc(s.db, 'runlog_board', uid + '_' + wk)); } catch (e) { }
    setRankCfg({ syncedAt: 0, meters: 0 });
  }

  /* ── 랭킹 화면 ─────────────────────────────────────────── */
  function renderRank() {
    const wk = weekKeyOf(Date.now());
    RK.week = wk;
    const we = $('#rankWeek');
    if (we) we.textContent = weekLabel(wk) + ' · 월~일';
    paintRank();
    loadRank();
  }

  function paintRank() {
    const hero = $('#rankHero');
    if (!hero) return;
    if (!RK.on) {
      const nick = getNick();
      hero.innerHTML = `<div class="rankcard join">
        <div class="rch"><div><b>전국 랭킹에 참여할까요?</b>
          <span class="rcsub">닉네임과 이번 주 거리만 올라가요</span></div>
          <button class="sw" id="rankToggle" role="switch" aria-checked="false" aria-label="랭킹 참여"><i></i></button></div>
        <p class="rcp">위치와 경로, 지난 기록은 올라가지 않아요. 끄면 바로 지워져요.</p>
        <button class="ranknick" id="rankNickBtn">${nick ? '닉네임 ' + rankEsc(nick) + ' · 바꾸기' : '닉네임 정하기'}</button>
      </div>`;
    } else {
      const nick = rankEsc(getNick() || '러너');
      const km = fmtDist(weeklyMeters());
      let rank = '<span class="rcwait">집계 중</span>';
      let pct = '';
      if (RK.mine) {
        rank = `${RK.mine.rank}<i>위</i>`;
        if (RK.mine.total >= 3) pct = `<span class="rcpct">상위 ${Math.max(1, Math.ceil(RK.mine.rank / RK.mine.total * 100))}%</span>`;
      } else if (RK.list && RK.list.length && !RK.loading) {
        rank = '<span class="rcwait">—</span>';
      }
      hero.innerHTML = `<div class="rankcard on">
        <div class="rch"><div><b>${nick}</b><span class="rcsub">이번 주 ${km}km</span></div>
          <button class="sw on" id="rankToggle" role="switch" aria-checked="true" aria-label="랭킹 참여"><i></i></button></div>
        <div class="rcrank"><span class="k">내 순위</span><b>${rank}</b>${pct}</div>
        <button class="ranknick" id="rankNickBtn">닉네임 바꾸기</button>
      </div>`;
    }
    const tg = $('#rankToggle');
    if (tg) tg.onclick = toggleRank;
    const nb = $('#rankNickBtn');
    if (nb) nb.onclick = () => askNickname();
  }

  function paintRankList() {
    const box = $('#rankList');
    if (!box) return;
    if (RK.err) {
      box.innerHTML = `<div class="empty">${rankEsc(RK.err)}<br>인터넷 연결을 확인해 주세요.
        <div><button class="btn-ghost" id="rankRetry">다시 불러오기</button></div></div>`;
      const b = $('#rankRetry'); if (b) b.onclick = () => loadRank();
      return;
    }
    if (!RK.list) {
      box.innerHTML = `<div class="empty">전국 순위를 불러오는 중…</div>`;
      return;
    }
    if (!RK.list.length) {
      box.innerHTML = `<div class="rankempty">
        <div class="remoji"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H5.5v1.5A3.5 3.5 0 0 0 9 10M16 5h2.5v1.5A3.5 3.5 0 0 1 15 10"/><path d="M12 13v4M8.5 20h7"/></svg></div>
        <b>아직 첫 번째 러너예요!</b>
        <span>이번 주 1등의 자리가 비어 있어요.<br>오늘 한 번 달리면 바로 올라가요.</span>
        <button class="btn-ghost" id="rankGo">달리기 시작</button>
      </div>`;
      const b = $('#rankGo'); if (b) b.onclick = () => showView('run');
      return;
    }
    const top = RK.list.slice(0, RANK_TOP);
    const myUid = RK.mine ? RK.mine.uid : null;
    box.innerHTML = `<div class="sect">참가자 ${RK.list.length}명</div>` + top.map((p, i) => {
      const n = i + 1;
      const cls = 'rankrow' + (n <= 3 ? ' m' + n : '') + (myUid && p.uid === myUid ? ' self' : '');
      return `<div class="${cls}">
        <span class="no">${n}</span>
        <span class="nm">${rankEsc(p.nick)}${myUid && p.uid === myUid ? '<i class="mine">나</i>' : ''}</span>
        <span class="km">${fmtDist(p.meters)}<i>km</i></span>
      </div>`;
    }).join('') +
      (RK.list.length > RANK_TOP ? `<div class="rankmore">상위 ${RANK_TOP}명까지 보여 드려요</div>` : '');
  }

  async function loadRank() {
    if (RK.loading) { RK.q = true; return; }
    RK.loading = true;
    RK.err = '';
    paintRankList();
    try {
      const s = await withTimeout(fbEnsure(), 20000);
      const wk = weekKeyOf(Date.now());
      const snap = await withTimeout(s.dbM.getDocs(s.dbM.query(
        s.dbM.collection(s.db, 'runlog_board'),
        s.dbM.where('week', '==', wk)
      )), 15000);
      const arr = [];
      snap.forEach((d) => {
        const v = d.data() || {};
        if (typeof v.nick !== 'string' || typeof v.meters !== 'number') return;
        arr.push({ uid: v.uid || String(d.id).split('_')[0], nick: v.nick.slice(0, 16), meters: Math.max(0, Math.round(v.meters)) });
      });
      arr.sort((a, b) => b.meters - a.meters || a.nick.localeCompare(b.nick, 'ko'));
      RK.list = arr;
      const uid = s.auth.currentUser ? s.auth.currentUser.uid : null;
      RK.uid = uid;
      const i = uid ? arr.findIndex((x) => x.uid === uid) : -1;
      RK.mine = i >= 0 ? { rank: i + 1, total: arr.length, uid: arr[i].uid, nick: arr[i].nick, meters: arr[i].meters } : null;
    } catch (e) {
      RK.err = '랭킹을 불러오지 못했어요.';
    }
    RK.loading = false;
    paintRank();
    paintRankList();
    if (RK.q) { RK.q = false; loadRank(); }
  }

  async function toggleRank() {
    if (RK.on) {
      setRankCfg({ on: false });
      paintRank();
      paintRankList();
      try { await rankRemove(); } catch (e) { }
      toast('랭킹 참여를 껐어요 · 올린 기록을 지웠어요');
      loadRank();
      return;
    }
    if (!getNick()) { askNickname(() => rankOn()); return; }
    rankOn();
  }

  async function rankOn() {
    setRankCfg({ on: true });
    paintRank();
    try {
      await rankSync(true);
      toast('이번 주 ' + fmtDist(weeklyMeters()) + 'km로 참여했어요');
    } catch (e) {
      toast('랭킹에 올리지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    }
    loadRank();
  }

  function askNickname(done) {
    const cur = getNick();
    showModal({
      title: '랭킹 닉네임',
      body: '전국 랭킹에 보일 이름이에요. 16자까지, 나중에 바꿀 수 있어요.',
      html: `<input class="goalinput nick" id="nickInput" type="text" maxlength="16" autocomplete="off" placeholder="예: 광주러너" value="${rankEsc(cur)}">`,
      buttons: [
        {
          label: '저장', cls: 'btn-primary', onClick: () => {
            const el = $('#nickInput');
            const v = (el.value || '').replace(/\s+/g, ' ').trim().slice(0, 16);
            if (!v) { toast('한 글자 이상 적어 주세요'); el.focus(); return; }
            setNick(v);
            closeModal();
            paintRank();
            if (done) done();
            else if (RK.on) rankSync(true).then(() => loadRank()).catch(() => toast('닉네임을 올리지 못했어요'));
          }
        },
        { label: '취소', cls: 'btn-soft', onClick: closeModal }
      ],
      after: () => {
        setTimeout(() => {
          const el = $('#nickInput');
          if (!el) return;
          el.focus();
          el.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); const b = document.querySelector('#sheet .btn-primary'); if (b) b.click(); }
          });
        }, 140);
      }
    });
  }

  /* ── 시작 ───────────────────────────────────────────────── */
  function boot() {
    loadSetting();
    loadSim();
    loadLocPref();
    loadBuiltinPref();
    bilRenderChips();
    initMediaSession();
    applyTabUI();
    locSyncState(); locSyncProgress();
    bilSyncState(); bilSyncProgress();
    loadLocalTracks();      // 내 폰 음악(IndexedDB)은 앱을 다시 열어도 그대로 남는다
    $('#tgVoice').classList.toggle('on', S.setting.voice);
    $('#tgVib').classList.toggle('on', S.setting.vib);
    bind();
    watchPermission();
    setInterval(updateGpsChip, 1000);
    const rcfg = getRankCfg();
    RK.on = rcfg.on; RK.uid = rcfg.uid; RK.nick = getNick();
    if (RK.on && RK.nick) setTimeout(() => { rankSync(true).catch(() => { }); }, 1600);
    renderControls(); renderNumbers(); setStatusChip(); updateWakeHint(); syncGoalChips();
    setSimUI();
    if (ttsOk()) {
      refreshVoices();
      try { window.speechSynthesis.addEventListener('voiceschanged', refreshVoices); } catch (e) { }
    }
    initMap();
    renderLog();
    loadWeather(false);
    setTimeout(maybeWeeklyReport, 1500);
    if (!maybeCover()) maybeOnboard();   // 표지를 보는 중이면 처음 설정은 표지를 닫은 뒤에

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
    if (a && !coverOpen) setTimeout(() => offerResume(a), 600);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
