// EM CLASS 웹: 사진으로 출석 · 실시간 출석 (안드로이드 '사진으로 출석'과 같은 흐름)
// 얼굴 찾기·비교는 이 브라우저 안에서만 (face-api, MIT). 사진·카메라 화면·얼굴 특징값은 어디에도 올리지 않는다.
// 명단 사진의 특징값만 이 기기 IndexedDB 에 보관해 다음에 빨리 쓴다.
// index.html 이 EmFace.open(ctx) 로 연다. ctx 는 명단·출석 기록을 다루는 함수들 (index.html faceCtx).
(() => {
  'use strict';
  const BASE = new URL('.', document.currentScript.src).href; // .../face/
  // 기준값: face-api 특징값(길이 1로 맞춤)의 코사인 유사도. 같은 사람 0.88~0.97, 다른 사람 0.80 이하가 보통
  const SURE = 0.87, MAYBE = 0.80, GAP = 0.02, SAME = 0.88, MAX_OTHERS = 40, MAX_SHOWN = 5;
  const MIN_FACE = 36; // 이보다 작은 얼굴(px)은 '작은 얼굴'
  let api = null;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sim = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const norm = v => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return Float32Array.from(v, x => x / n); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('얼굴 인식 부품을 받지 못했어요. 인터넷 연결을 확인해 주세요.')); document.head.appendChild(s); });
  }
  async function engine(status) {
    if (api) return api;
    status('얼굴 인식 부품 받는 중… (처음 한 번 약 8MB)');
    if (!window.faceapi) await loadScript(BASE + 'face-api.js');
    const fa = window.faceapi;
    try { await fa.tf.setBackend('webgl'); } catch { /* 안 되면 기본 */ }
    await fa.tf.ready();
    const m = BASE + 'models';
    await Promise.all([fa.nets.tinyFaceDetector.loadFromUri(m), fa.nets.faceLandmark68Net.loadFromUri(m), fa.nets.faceRecognitionNet.loadFromUri(m)]);
    api = fa; return fa;
  }
  /** 그림(캔버스·사진·비디오)에서 얼굴을 모두: [{box, emb, small}] 큰 순서로 */
  async function detect(fa, input, inputSize) {
    const r = await fa.detectAllFaces(input, new fa.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.45 })).withFaceLandmarks().withFaceDescriptors();
    return r.map(x => ({ box: x.detection.box, emb: norm(x.descriptor), small: x.detection.box.width < MIN_FACE }))
      .sort((a, b) => b.box.width - a.box.width);
  }
  /** 큰 그림을 maxSide 이하 캔버스로 */
  function toCanvas(src, w, h, maxSide) {
    const k = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
  }
  function thumb(canvas, box, side = 112) {
    const pad = Math.max(box.width, box.height) * 0.25;
    const l = Math.max(0, box.x - pad), t = Math.max(0, box.y - pad);
    const r = Math.min(canvas.width, box.x + box.width + pad), b = Math.min(canvas.height, box.y + box.height + pad);
    const c = document.createElement('canvas'); const k = side / Math.max(r - l, b - t, 1);
    c.width = Math.max(1, Math.round((r - l) * k)); c.height = Math.max(1, Math.round((b - t) * k));
    c.getContext('2d').drawImage(canvas, l, t, r - l, b - t, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }

  /** 명단 사진의 특징값 (사진 hash 별로 이 기기에 보관). 돌려줌: refs [{id, emb}], noFace [member] */
  async function refs(fa, ctx, members, status) {
    const out = [], noFace = [];
    const withPhoto = members.filter(m => m.hash && !m.excluded);
    for (let i = 0; i < withPhoto.length; i++) {
      const m = withPhoto[i];
      status(`명단 사진 준비 중… ${i + 1}/${withPhoto.length}`, i / Math.max(1, withPhoto.length));
      const key = 'femb1:' + m.hash;
      let v = await ctx.idbGet(key);
      if (v === undefined || v === null) {
        try {
          const blob = await m.photo();
          if (!blob) continue;
          const bmp = await createImageBitmap(blob);
          const c = toCanvas(bmp, bmp.width, bmp.height, 800); bmp.close?.();
          const f = (await detect(fa, c, 416))[0];
          v = f ? Array.from(f.emb) : 'none';
          await ctx.idbPut(key, v);
        } catch { continue; }
      }
      if (v === 'none') noFace.push(m); else out.push({ id: m.id, emb: Float32Array.from(v) });
    }
    return { refs: out, noFace };
  }

  /** 안드로이드 FaceMatch.match 와 같은 규칙 */
  function match(hits, refs) {
    const guesses = hits.map(h => {
      let best = null, s1 = -1, s2 = -1;
      for (const r of refs) { const s = sim(h.emb, r.emb); if (s > s1) { s2 = s1; s1 = s; best = r; } else if (s > s2) s2 = s; }
      const id = best && s1 >= MAYBE ? best.id : null;
      return { photo: h.photo, face: h.face, id, score: s1, sure: !!id && !h.small && s1 >= SURE && s1 - s2 >= GAP };
    });
    const groups = new Map();
    guesses.forEach(g => { if (g.id) { const k = g.photo + '|' + g.id; (groups.get(k) || groups.set(k, []).get(k)).push(g); } });
    groups.forEach(list => { if (list.filter(g => g.sure).length < 2) return; const top = list.reduce((a, b) => b.score > a.score ? b : a); list.forEach(g => { if (g !== top) g.sure = false; }); });
    const matched = new Map();
    guesses.filter(g => g.sure).forEach(g => { const c = matched.get(g.id); if (!c || g.score > c.score) matched.set(g.id, g); });
    const embOf = new Map(hits.map(h => [h.photo + ':' + h.face, h.emb]));
    // 같은 사람이 다른 사진(장면)에도 찍힌 얼굴: 대표 얼굴 key → 나머지 (대표 포함 MAX_SHOWN 개까지, 웹 1.21.0)
    const more = new Map(), keyOf = g => g.photo + ':' + g.face;
    const pickMore = (rep, others) => {
      const o = others.filter(g => g !== rep).sort((a, b) => b.score - a.score), seen = new Set([rep.photo]);
      const first = o.filter(g => !seen.has(g.photo) && seen.add(g.photo));
      return [...first, ...o.filter(g => !first.includes(g))].slice(0, MAX_SHOWN - 1);
    };
    matched.forEach((rep, id) => {
      const same = guesses.filter(g => g.id === id && g !== rep);
      const sure = pickMore(rep, same.filter(g => g.sure));
      const list = [...sure, ...pickMore(rep, same.filter(g => !g.sure)).slice(0, MAX_SHOWN - 1 - sure.length)];
      if (list.length) more.set(keyOf(rep), list);
    });
    const distinct = list => { const kept = []; for (const g of list) { const e = embOf.get(keyOf(g)); const k = kept.find(k => sim(e, embOf.get(keyOf(k))) >= SAME);
      if (!k) kept.push(g); else { const l = more.get(keyOf(k)) || more.set(keyOf(k), []).get(keyOf(k)); if (l.length < MAX_SHOWN - 1) l.push(g); } } return kept; };
    const unsure = distinct(guesses.filter(g => !g.sure && g.id && !matched.has(g.id)).sort((a, b) => b.score - a.score));
    const unknown = distinct(guesses.filter(g => !g.id));
    return { matched, unsure, unknown, more };
  }

  /** 실시간: 장면마다 얼굴을 모음 (안드로이드 LiveCollector 와 같음) */
  function collector(refs) {
    const sure = new Map(); let others = [];
    return {
      add(item) {
        let best = null, s1 = -1, s2 = -1;
        for (const r of refs) { const s = sim(item.emb, r.emb); if (s > s1) { s2 = s1; s1 = s; best = r; } else if (s > s2) s2 = s; }
        const id = best && s1 >= MAYBE ? best.id : null;
        const isSure = !!id && !item.small && s1 >= SURE && s1 - s2 >= GAP;
        const it = { ...item, id, score: s1 };
        if (isSure) {
          const prev = sure.get(id); if (!prev || s1 > prev.score) sure.set(id, it);
          others = others.filter(o => sim(o.emb, item.emb) < SAME);
          return prev ? null : id;
        }
        if ([...sure.values()].some(s => sim(s.emb, item.emb) >= SAME)) return null;
        const i = others.findIndex(o => sim(o.emb, item.emb) >= SAME);
        if (i >= 0) { if (s1 > others[i].score && !item.small) others[i] = it; } else if (others.length < MAX_OTHERS) others.push(it);
        return null;
      },
      sure: () => [...sure.values()], otherCount: () => others.length, all: () => [...sure.values(), ...others],
    };
  }

  const CSS = `
  #fx { position: fixed; inset: 0; z-index: 30; background: var(--bg, #f4f5fa); display: flex; flex-direction: column; color: var(--text, #1b1f2a); }
  #fx .fx-top { background: var(--navy, #16213e); color: #fff; padding: calc(10px + env(safe-area-inset-top)) 12px 10px; display: flex; align-items: center; gap: 8px; }
  #fx .fx-top b { font-size: 17px; } #fx .fx-top small { display: block; opacity: .8; font-size: 12px; }
  #fx .fx-top button { background: none; border: 0; color: #fff; font-size: 22px; padding: 4px 8px; cursor: pointer; }
  #fx .fx-body { flex: 1; overflow-y: auto; padding: 12px 12px calc(16px + env(safe-area-inset-bottom)); }
  #fx .fx-btn { display: block; width: 100%; border: 0; border-radius: 14px; padding: 14px; font-size: 16px; font-weight: 700; cursor: pointer; margin: 8px 0; background: var(--indigo, #3949ab); color: #fff; }
  #fx .fx-btn small { display: block; font-weight: 400; font-size: 12px; opacity: .85; }
  #fx .fx-btn.ghost { background: #fff; color: var(--indigo, #3949ab); border: 1px solid var(--indigo, #3949ab); }
  #fx .fx-btn:disabled { opacity: .45; cursor: default; }
  #fx .fx-row { display: flex; gap: 8px; align-items: center; }
  #fx .fx-card { background: #fff; border-radius: 14px; padding: 10px; margin: 8px 0; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  #fx .fx-face { display: flex; gap: 8px; align-items: center; }
  #fx .fx-face img.t { width: 52px; height: 52px; border-radius: 10px; object-fit: cover; }
  #fx .fx-face .grow { flex: 1; min-width: 0; } #fx .fx-face .nm { font-weight: 700; font-size: 16px; } #fx .fx-face .sub { font-size: 12px; color: var(--sub, #5f6577); }
  #fx .fx-badge { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 8px; white-space: nowrap; }
  #fx .ok { color: #2e7d32; background: rgba(46,125,50,.12); } #fx .need { color: #e65100; background: rgba(230,81,0,.12); } #fx .gone { color: #757575; background: rgba(117,117,117,.12); }
  #fx .wait { color: #1565c0; background: rgba(21,101,192,.12); }
  #fx .fx-more { display: flex; gap: 6px; flex-wrap: wrap; } #fx .fx-more img.t { width: 52px; height: 52px; border-radius: 10px; object-fit: cover; }
  #fx .fx-acts { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
  #fx .fx-acts button { border: 1px solid #c5c8d4; background: #fff; border-radius: 9px; padding: 6px 12px; font-size: 14px; cursor: pointer; }
  #fx .fx-acts button.on { background: #e8eaf6; border-color: var(--indigo, #3949ab); font-weight: 700; }
  #fx .fx-acts button:disabled { opacity: .4; cursor: default; }
  #fx .fx-count { display: flex; justify-content: space-around; text-align: center; } #fx .fx-count b { display: block; font-size: 26px; }
  #fx .fx-sec { font-weight: 800; margin: 14px 2px 4px; }
  #fx .fx-muted { color: var(--sub, #5f6577); font-size: 13px; }
  #fx .fx-bar { height: 6px; background: #dde; border-radius: 3px; overflow: hidden; margin: 10px 0; } #fx .fx-bar i { display: block; height: 100%; background: var(--indigo, #3949ab); }
  #fx .fx-foot { padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid #e3e5ee; }
  #fx select, #fx input[type=date] { font-size: 15px; padding: 8px; border-radius: 9px; border: 1px solid #c5c8d4; background: #fff; }
  #fx .live { position: relative; flex: 1; background: #000; overflow: hidden; }
  #fx .live video { width: 100%; height: 100%; object-fit: cover; }
  #fx .live .lt { position: absolute; top: 0; left: 0; right: 0; background: rgba(0,0,0,.45); color: #fff; padding: calc(8px + env(safe-area-inset-top)) 8px 8px; display: flex; align-items: center; }
  #fx .live .lt button { background: none; border: 0; color: #fff; font-size: 15px; padding: 6px 10px; cursor: pointer; }
  #fx .live .lt div { flex: 1; text-align: center; } #fx .live .lt small { display: block; opacity: .85; font-size: 12px; }
  #fx .live .flash { position: absolute; top: 45%; left: 50%; transform: translate(-50%,-50%); background: rgba(46,125,50,.85); color: #fff; font-size: 22px; font-weight: 800; padding: 10px 18px; border-radius: 14px; }
  #fx .live .lb { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,.6); color: #fff; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); }
  #fx .live .strip { display: flex; gap: 8px; overflow-x: auto; margin: 6px 0; } #fx .live .strip div { width: 60px; flex: none; text-align: center; font-size: 11px; }
  #fx .live .strip img { width: 56px; height: 56px; border-radius: 10px; object-fit: cover; }
  #fx .pick input { width: 100%; font-size: 15px; padding: 9px; border-radius: 9px; border: 1px solid #c5c8d4; margin-bottom: 8px; }
  #fx .pick .it { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-bottom: 1px solid #eee; cursor: pointer; }
  #fx .pick .it .grow { flex: 1; }
  #fx .fx-modal { position: absolute; inset: 0; background: rgba(10,15,30,.45); display: flex; align-items: flex-end; justify-content: center; z-index: 2; }
  #fx .fx-modal > div { background: #fff; width: 100%; max-width: 560px; max-height: 85%; display: flex; flex-direction: column; border-radius: 18px 18px 0 0; padding: 14px; }
  #fx .fx-modal .list { overflow-y: auto; flex: 1; }
  `;

  /**
   * ctx: {
   *   members(worship) → [{ id, name, group, kid, excluded, hash, photo: async () => Blob|null, avatar: () => html }],
   *   already(member, date) → bool, apply(members, date) → void (출석으로 넣기), idbGet, idbPut, toast, sunday() → 'yyyy-mm-dd'
   * }
   */
  function open(ctx, opts = {}) {
    document.getElementById('fx')?.remove();
    if (!document.getElementById('fx-css')) { const st = document.createElement('style'); st.id = 'fx-css'; st.textContent = CSS; document.head.appendChild(st); }
    const root = document.createElement('div'); root.id = 'fx'; document.body.appendChild(root);
    // 제목 왼쪽 교회 로고: 처음 화면으로 (웹 1.19.0)
    root.addEventListener('click', e => { if (e.target.id === 'fxHome') { back(); ctx.home(); } });
    const S = { worship: opts.worship || 0, date: opts.date || ctx.sunday(), busy: null, progress: 0, outcome: null, checked: new Map(), chosen: new Map(), dismissed: new Set(), stream: null, stop: null };
    const close = () => { stopLive(); root.remove(); window.removeEventListener('popstate', onPop); };
    const onPop = () => close();
    history.pushState({ fx: 1 }, ''); window.addEventListener('popstate', onPop);
    const back = () => { if (history.state?.fx) history.back(); else close(); };
    let members = [], byId = new Map();
    const loadMembers = () => { members = ctx.members(S.worship); byId = new Map(members.map(m => [m.id, m])); };
    loadMembers();
    const wName = () => S.worship === 0 ? 'HG Kids 예배 (아이들 · 성인)' : 'HG Adult 예배';
    const already = m => ctx.already(m, S.date);
    const status = (msg, p) => { S.busy = msg; if (p != null) S.progress = p; paintBusy(); };
    function paintBusy() { const b = root.querySelector('#fxBusy'); if (b) { b.querySelector('span').textContent = S.busy || ''; b.querySelector('i').style.width = Math.round((S.progress || 0) * 100) + '%'; } }
    const top = (title, sub) => `<div class="fx-top"><button id="fxBack" aria-label="뒤로">‹</button>${ctx.home ? '<img id="fxHome" src="logo.png" alt="처음 화면으로" style="width:32px;height:32px;border-radius:50%;cursor:pointer">' : ''}<div style="flex:1"><b>${esc(title)}</b><small>${esc(sub)}</small></div></div>`;

    // ── 처음: 예배 · 날짜 · 실시간 / 사진·동영상 ──
    function paintStart() {
      const withPhoto = members.filter(m => m.hash && !m.excluded).length;
      root.innerHTML = top('사진으로 출석', '⛪ ' + wName()) + `<div class="fx-body">
        <div class="fx-row"><select id="fxW" style="flex:1"><option value="0" ${S.worship === 0 ? 'selected' : ''}>HG Kids 예배 (아이들 · 성인)</option><option value="1" ${S.worship === 1 ? 'selected' : ''}>HG Adult 예배</option></select>
          <input type="date" id="fxD" value="${S.date}"></div>
        <div class="fx-muted" style="margin:8px 2px">비교할 명단: 사진이 있는 ${withPhoto}명 / 전체 ${members.length}명. 사진·카메라 화면은 이 기기 안에서만 보고 어디에도 올리지 않아요.</div>
        <button class="fx-btn" id="fxLive" ${withPhoto ? '' : 'disabled'}>📡 실시간 출석 · 카메라 비추기<small>찍지 않고 비추기만 하면 한 사람씩 찾아요</small></button>
        <div class="fx-muted" style="margin:10px 2px 0">또는 사진·동영상으로</div>
        <button class="fx-btn ghost" id="fxPick" ${withPhoto ? '' : 'disabled'}>🖼️ 사진·동영상 고르기 (여러 개)</button>
        <button class="fx-btn ghost" id="fxShot" ${withPhoto ? '' : 'disabled'}>📷 카메라로 찍기</button>
        <input type="file" id="fxFiles" accept="image/*,video/*" multiple hidden><input type="file" id="fxCam" accept="image/*" capture="environment" hidden>
        <div id="fxBusy" style="${S.busy ? '' : 'display:none'}"><div class="fx-bar"><i style="width:${Math.round(S.progress * 100)}%"></i></div><span class="fx-muted"></span></div>
        ${withPhoto ? '' : '<div class="fx-muted">명단에 얼굴 사진이 있어야 비교할 수 있어요.</div>'}
        <div class="fx-muted" style="margin-top:14px">얼굴인식에서 빼는 사람(제외 목록)은 안드로이드 앱의 '사진으로 출석 → 제외 관리'에서 정하고, 여기서도 그대로 따라요.</div>
      </div>`;
      paintBusy();
      root.querySelector('#fxBack').onclick = back;
      root.querySelector('#fxW').onchange = e => { S.worship = +e.target.value; loadMembers(); paintStart(); };
      root.querySelector('#fxD').onchange = e => { if (e.target.value) S.date = e.target.value; };
      root.querySelector('#fxLive').onclick = () => run(startLive);
      root.querySelector('#fxPick').onclick = () => root.querySelector('#fxFiles').click();
      root.querySelector('#fxShot').onclick = () => root.querySelector('#fxCam').click();
      root.querySelector('#fxFiles').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) run(() => analyzeFiles(f)); };
      root.querySelector('#fxCam').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) run(() => analyzeFiles(f)); };
    }
    let running = false;
    async function run(fn) {
      if (running) return; running = true;
      root.querySelectorAll('.fx-btn').forEach(b => b.disabled = true);
      root.querySelector('#fxBusy').style.display = '';
      try { await fn(); } catch (e) { ctx.toast(e.message || '오류가 났어요.'); S.busy = null; if (!S.outcome && !S.stream) paintStart(); } finally { running = false; }
    }
    async function prepare() {
      const fa = await engine(status);
      const r = await refs(fa, ctx, members, status);
      if (!r.refs.length) throw new Error('비교할 명단 사진에서 얼굴을 찾지 못했어요. 정면 얼굴 사진을 넣어 주세요.');
      return { fa, ...r };
    }

    // ── 사진·동영상 ──
    async function analyzeFiles(files) {
      const { fa, refs: rs, noFace } = await prepare();
      const hits = []; let photo = 0, failed = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        status(`사진·동영상 보는 중… ${i + 1}/${files.length}`, i / files.length);
        try {
          const frames = f.type.startsWith('video') ? await videoFrames(f) : [await imageCanvas(f)];
          for (const c of frames) {
            const found = await detect(fa, c, f.type.startsWith('video') ? 416 : 608);
            found.forEach((x, fi) => hits.push({ photo, face: fi, emb: x.emb, small: x.small, thumb: thumb(c, x.box) }));
            photo++;
          }
        } catch { failed++; }
      }
      S.busy = null;
      showOutcome(hits, rs, noFace, files.length, failed, false);
    }
    async function imageCanvas(file) { const bmp = await createImageBitmap(file); const c = toCanvas(bmp, bmp.width, bmp.height, 1600); bmp.close?.(); return c; }
    async function videoFrames(file) {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
      const url = URL.createObjectURL(file); v.src = url;
      try {
        await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('동영상을 열 수 없어요')); });
        const dur = isFinite(v.duration) ? v.duration : 0;
        const n = Math.max(1, Math.min(30, Math.floor(dur))); const out = [];
        for (let i = 0; i < n; i++) {
          v.currentTime = Math.min(dur - 0.05, (i + 0.5) * (dur / n));
          await new Promise(res => { v.onseeked = res; setTimeout(res, 1500); });
          out.push(toCanvas(v, v.videoWidth, v.videoHeight, 1280));
        }
        return out;
      } finally { URL.revokeObjectURL(url); }
    }

    // ── 실시간 ──
    async function startLive() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저는 카메라를 쓸 수 없어요.');
      const { fa, refs: rs, noFace } = await prepare();
      S.busy = null;
      const col = collector(rs);
      let front = false, frames = 0, last = null, shown = { faces: 0, small: 0 }, flashT = 0, stopped = false;
      root.innerHTML = `<div class="live"><video playsinline muted autoplay></video>
        <div class="lt"><button id="lvCancel">취소</button><div><b>실시간 출석</b><small id="lvHint">한 사람씩 천천히 비춰 주세요</small></div><button id="lvFlip">앞 카메라</button></div>
        <div class="flash" id="lvFlash" style="display:none"></div>
        <div class="lb"><b id="lvCount">인식 0명</b><div class="strip" id="lvStrip"></div><div id="lvTip" class="fx-muted" style="color:#ddd">명단에 사진이 있는 사람을 찾으면 여기에 쌓여요. 잘못 맞은 사람은 다음 화면에서 고칠 수 있어요.</div>
          <button class="fx-btn" id="lvDone">다 비췄어요 · 확인하기 (0개)</button></div></div>`;
      const video = root.querySelector('video');
      async function cam() {
        S.stream?.getTracks().forEach(t => t.stop());
        try {
          S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: front ? 'user' : 'environment', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
        } catch (e) { throw new Error('카메라를 열 수 없어요. 브라우저의 카메라 권한을 허용해 주세요.'); }
        video.srcObject = S.stream; await video.play().catch(() => {});
        root.querySelector('#lvFlip').textContent = front ? '뒤 카메라' : '앞 카메라';
      }
      await cam();
      const paint = () => {
        const sure = col.sure(), others = col.otherCount();
        root.querySelector('#lvCount').textContent = `인식 ${sure.length}명` + (others ? ` · 확인 필요 ${others}개` : '');
        root.querySelector('#lvHint').textContent = shown.faces ? `지금 화면에 얼굴 ${shown.faces}개` : shown.small ? '얼굴이 너무 작아요 · 조금 더 가까이' : '한 사람씩 천천히 비춰 주세요';
        root.querySelector('#lvStrip').innerHTML = sure.slice().reverse().map(s => `<div><img src="${s.thumb}" alt=""><br>${esc(byId.get(s.id)?.name || '?')}</div>`).join('');
        root.querySelector('#lvTip').style.display = sure.length ? 'none' : '';
        root.querySelector('#lvDone').textContent = `다 비췄어요 · 확인하기 (${sure.length + others}개)`;
      };
      const end = done => {
        stopped = true; stopLive();
        if (done) { const items = col.all(); showOutcome(items.map(x => ({ photo: x.photo, face: x.face, emb: x.emb, small: x.small, thumb: x.thumb })), rs, noFace, frames, 0, true); }
        else paintStart();
      };
      S.stop = () => { stopped = true; };
      root.querySelector('#lvCancel').onclick = () => end(false);
      root.querySelector('#lvDone').onclick = () => end(true);
      root.querySelector('#lvFlip').onclick = () => { front = !front; cam().catch(e => ctx.toast(e.message)); };
      (async () => {
        while (!stopped) {
          const t0 = performance.now();
          if (video.readyState >= 2 && video.videoWidth) {
            const c = toCanvas(video, video.videoWidth, video.videoHeight, 960);
            try {
              const found = await detect(fa, c, 416);
              const big = found.filter(x => !x.small);
              const pi = frames++; let newId = null;
              big.forEach((x, fi) => { const id = col.add({ photo: pi, face: fi, emb: x.emb, small: false, thumb: thumb(c, x.box) }); if (id) newId = id; });
              shown = { faces: big.length, small: found.length - big.length };
              if (newId) {
                const fl = root.querySelector('#lvFlash'); fl.textContent = '✓ ' + (byId.get(newId)?.name || '?'); fl.style.display = '';
                clearTimeout(flashT); flashT = setTimeout(() => { fl.style.display = 'none'; }, 1600);
              }
              if (!stopped) paint();
            } catch { /* 한 장면 실패는 넘어감 */ }
          }
          await sleep(Math.max(60, 300 - (performance.now() - t0)));
        }
      })();
    }
    function stopLive() { S.stop?.(); S.stop = null; S.stream?.getTracks().forEach(t => t.stop()); S.stream = null; }

    // ── 결과: 채택 · 변경 · 삭제 ──
    function showOutcome(hits, rs, noFace, photos, failed, live) {
      const r = match(hits, rs);
      const faceOf = new Map(hits.map(h => [h.photo + ':' + h.face, h]));
      const row = g => ({ g, key: g.photo + ':' + g.face, face: faceOf.get(g.photo + ':' + g.face),
        more: (r.more.get(g.photo + ':' + g.face) || []).map(x => faceOf.get(x.photo + ':' + x.face)).filter(Boolean) });
      const matched = [...r.matched].map(([id, g]) => [byId.get(id), row(g)]).filter(x => x[0])
        .sort((a, b) => (a[0].kid === b[0].kid ? 0 : a[0].kid ? -1 : 1) || a[0].group.localeCompare(b[0].group, 'ko') || a[0].name.localeCompare(b[0].name, 'ko'));
      // 처음엔 아무것도 고르지 않은 상태 (웹 1.21.0): 사람마다 직접 채택 · 변경 · 삭제
      S.checked = new Map(); S.chosen = new Map(); S.dismissed = new Set();
      S.outcome = { matched, unsure: r.unsure.map(row), unknown: r.unknown.map(row), photos, failed, noFace, refs: rs.length, live };
      paintOutcome();
    }
    function paintOutcome() {
      const o = S.outcome; const ch = S.chosen, ck = S.checked, dm = S.dismissed;
      const matchedRows = o.matched.filter(([, rw]) => !ch.has(rw.key));
      const picked = [...o.matched.map(x => x[1]), ...o.unsure, ...o.unknown].filter(rw => ch.has(rw.key)).map(rw => [rw, byId.get(ch.get(rw.key))]).filter(x => x[1]);
      const unsure = o.unsure.filter(rw => !ch.has(rw.key) && !dm.has(rw.key));
      const unknown = o.unknown.filter(rw => !ch.has(rw.key) && !dm.has(rw.key));
      const gone = [...o.unsure, ...o.unknown].filter(rw => !ch.has(rw.key) && dm.has(rw.key));
      const adopted = matchedRows.filter(([m]) => ck.get(m.id) || already(m)).length + picked.length;
      const deleted = matchedRows.filter(([m]) => ck.get(m.id) === false && !already(m)).length + gone.length;
      const undecided = matchedRows.filter(([m]) => !ck.has(m.id) && !already(m)).length;
      const need = unsure.length + unknown.length + undecided;
      const ids = new Set(); matchedRows.forEach(([m]) => { if (ck.get(m.id)) ids.add(m.id); }); picked.forEach(([, m]) => ids.add(m.id));
      const targets = [...ids].map(id => byId.get(id)).filter(m => m && !already(m));
      const pct = s => Math.round(s * 100) + '%';
      const card = (rw, m, badge, sub, acts) => `<div class="fx-card"><div class="fx-face"><img class="t" src="${rw.face.thumb}" alt="">${m ? m.avatar() : ''}
        <div class="grow"><div class="nm">${esc(m?.name || '?')}</div><div class="sub">${esc(sub)}</div></div><span class="fx-badge ${badge[1]}">${badge[0]}</span></div>
        ${rw.more?.length ? `<div class="fx-muted" style="margin:6px 0 2px">다른 사진에서도 ${rw.more.length}장</div><div class="fx-more">${rw.more.map(f => `<img class="t" src="${f.thumb}" alt="">`).join('')}</div>` : ''}<div class="fx-acts">${acts}</div></div>`;
      const btn = (act, key, label, on, dis) => `<button data-a="${act}" data-k="${esc(key)}" class="${on ? 'on' : ''}" ${dis ? 'disabled' : ''}>${on && act === 'adopt' ? '✓ ' : ''}${label}</button>`;
      const trio = (key, adopted, deleted, enabled, adoptOk = true) => btn('adopt', key, '채택', adopted, !enabled || !adoptOk) + btn('change', key, '변경', false, !enabled) + btn('del', key, '삭제', deleted, !enabled);
      let h = `<div class="fx-muted">${o.live ? `실시간 카메라 · 장면 ${o.photos}개` : `사진·동영상 ${o.photos}개`} · 비교한 명단 ${o.refs}명${o.failed ? ` · 못 연 파일 ${o.failed}개` : ''}</div>
        <div class="fx-card fx-count"><div><b style="color:#2e7d32">${adopted}</b>채택</div><div><b style="color:#e65100">${need}</b>확인 필요</div><div><b style="color:#757575">${deleted}</b>삭제</div></div>
        <div class="fx-muted">사람마다 채택 · 변경 · 삭제를 골라 주세요. 채택한 사람만 '출석 반영'으로 들어가요.${undecided ? ` (인식된 사람 중 아직 안 고른 ${undecided}명은 확인 필요로 세요)` : ''}</div>
        <div class="fx-sec">인식된 사람 ${matchedRows.length + picked.length}명</div>`;
      if (!matchedRows.length && !picked.length) h += `<div class="fx-muted">아직 맞은 사람이 없어요. 아래 '확인 필요'에서 채택하거나 이름을 골라 주세요.</div>`;
      matchedRows.forEach(([m, rw]) => {
        const done = already(m), on = ck.get(m.id) === true, off = ck.get(m.id) === false;
        h += card(rw, m, done ? ['이미 출석', 'ok'] : on ? ['✓ 채택', 'ok'] : off ? ['삭제', 'gone'] : ['고르기 전', 'wait'], `${m.group} · ${pct(rw.g.score)}${done ? ' · 이미 출석' : ''}`, trio('m:' + m.id, on || done, off && !done, !done));
      });
      picked.forEach(([rw, m]) => { const done = already(m); h += card(rw, m, done ? ['이미 출석', 'ok'] : ['✓ 채택', 'ok'], `${m.group} · 직접 고름${done ? ' · 이미 출석' : ''}`, trio('p:' + rw.key, true, false, true)); });
      if (unsure.length + unknown.length) {
        h += `<div class="fx-sec">확인 필요 ${unsure.length + unknown.length}개</div>`;
        unsure.forEach(rw => { const hint = byId.get(rw.g.id); h += card(rw, hint, ['확인 필요', 'need'], hint ? `${hint.group} · ${pct(rw.g.score)}? 닮았어요` : '', trio('u:' + rw.key, false, false, true, !!hint)); });
        unknown.forEach(rw => { h += card(rw, null, ['확인 필요', 'need'], rw.face.small ? "얼굴이 작아요 · 명단에서 못 찾음" : "명단에서 못 찾음 · '변경'으로 이름 고르기", trio('n:' + rw.key, false, false, true, false)); });
      }
      if (gone.length) {
        h += `<div class="fx-sec">삭제한 얼굴 ${gone.length}개</div>`;
        gone.forEach(rw => { h += card(rw, null, ['삭제', 'gone'], '출석에 넣지 않아요', `<button data-a="undo" data-k="${esc(rw.key)}">되돌리기</button>`); });
      }
      if (o.noFace.length) h += `<div class="fx-muted" style="color:#c62828;margin-top:10px">명단 사진에서 얼굴을 못 찾은 사람 ${o.noFace.length}명: ${esc(o.noFace.slice(0, 10).map(m => m.name).join(', '))}${o.noFace.length > 10 ? ' 외' : ''} (정면 얼굴 사진으로 바꾸면 찾을 수 있어요)</div>`;
      const doneNames = picked.map(x => x[1]).filter(already);
      root.innerHTML = top('사진으로 출석', `⛪ ${wName()} · ${S.date}`) + `<div class="fx-body">${h}</div>
        <div class="fx-foot">${!targets.length && doneNames.length ? `<div class="fx-muted" style="margin-bottom:6px">${esc(doneNames.map(m => m.name).join(', '))}님은 이미 출석으로 되어 있어요.</div>` : ''}
        <div class="fx-row"><button class="fx-btn ghost" id="fxReset" style="width:auto;padding:14px 16px;white-space:nowrap">처음부터</button><button class="fx-btn" id="fxApply" ${targets.length ? '' : 'disabled'}>출석 반영 (${targets.length}명)</button></div></div>`;
      root.querySelector('#fxBack').onclick = back;
      root.querySelector('#fxReset').onclick = () => { S.outcome = null; paintStart(); };
      root.querySelector('#fxApply').onclick = () => { ctx.apply(targets, S.date); ctx.toast(`${targets.length}명을 ${S.date} 출석으로 넣었어요.`); S.outcome = null; paintStart(); };
      const rowOf = key => [...o.matched.map(x => x[1]), ...o.unsure, ...o.unknown].find(rw => rw.key === key);
      root.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
        const [kind, ...rest] = b.dataset.k.split(':'); const k = rest.join(':'); const a = b.dataset.a;
        if (a === 'undo') { dm.delete(b.dataset.k); }
        else if (kind === 'm') { const m = byId.get(k); const rw = o.matched.find(x => x[0].id === k)[1];
          if (a === 'adopt') ck.set(k, true); else if (a === 'del') ck.set(k, false); else return pick(rw); }
        else if (kind === 'p') { const rw = rowOf(k);
          if (a === 'change') return pick(rw);
          if (a === 'del') { ch.delete(k); const mm = o.matched.find(x => x[1].key === k); if (mm) ck.set(mm[0].id, false); else dm.add(k); } }
        else { const rw = rowOf(k);
          if (a === 'adopt' && rw.g.id) ch.set(k, rw.g.id); else if (a === 'change') return pick(rw); else if (a === 'del') dm.add(k); }
        paintOutcome();
      });
    }
    /** 이름 고르기 (가나다순) */
    function pick(rw) {
      const box = document.createElement('div'); box.className = 'fx-modal';
      const list = members.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      box.innerHTML = `<div class="pick"><div class="fx-row" style="margin-bottom:8px"><img src="${rw.face.thumb}" style="width:56px;height:56px;border-radius:10px;object-fit:cover"><b style="flex:1">누구인가요?</b><button class="fx-btn ghost" id="pkX" style="width:auto;margin:0;padding:8px 14px">닫기</button></div>
        <input id="pkQ" placeholder="이름 검색"><div class="list" id="pkL"></div>${S.chosen.has(rw.key) ? '<button class="fx-btn ghost" id="pkNone">고른 이름 지우기</button>' : ''}</div>`;
      root.appendChild(box);
      const paintL = q => { box.querySelector('#pkL').innerHTML = list.filter(m => !q || m.name.toLowerCase().includes(q) || m.group.toLowerCase().includes(q))
        .map(m => `<div class="it" data-id="${esc(m.id)}">${m.avatar()}<div class="grow"><b>${esc(m.name)}</b><div class="fx-muted">${esc(m.group)}${already(m) ? ' · 이미 출석' : ''}</div></div></div>`).join('') || '<div class="fx-muted">맞는 사람이 없어요.</div>'; };
      paintL('');
      box.querySelector('#pkQ').oninput = e => paintL(e.target.value.trim().toLowerCase());
      box.querySelector('#pkX').onclick = () => box.remove();
      box.addEventListener('click', e => { if (e.target === box) box.remove(); });
      box.querySelector('#pkNone')?.addEventListener('click', () => { S.chosen.delete(rw.key); box.remove(); paintOutcome(); });
      box.querySelector('#pkL').onclick = e => { const it = e.target.closest('[data-id]'); if (!it) return; S.chosen.set(rw.key, it.dataset.id); S.dismissed.delete(rw.key); box.remove(); paintOutcome(); };
    }

    paintStart();
    if (opts.live) run(startLive);
  }

  window.EmFace = { open, _test: { match, collector, sim, norm } };
})();
