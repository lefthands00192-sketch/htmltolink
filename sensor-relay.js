/**
 * =====================================================================
 *  HTML 실험실 — 맨 바깥 창(GitHub Pages)용 권한 도우미  sensor-relay.js  (4판)
 * ---------------------------------------------------------------------
 *  왜 필요한가?
 *   · 휴대폰(특히 아이폰)은 '다른 웹 안에 들어간 화면(iframe)'에는
 *     기울기·회전·가속도 센서 값을 주지 않습니다.
 *   · 그래서 맨 바깥 창인 이 GitHub 페이지가 대신 허락을 받고 센서 값을 안쪽으로 보냅니다.
 *
 *  두 가지 방식을 이 파일 하나가 함께 처리합니다 (허락 단추·센서 듣기는 하나로 합침)
 *   ① skybridge 방식 (skybridge 연결 안내 2판)
 *      안쪽 HTML → { skybridge:1, type:'sensor-start' | 'sensor-stop' | 'hello' }
 *      맨 바깥  → { skybridge:1, type:'ori', alpha, beta, gamma, heading, absolute, angle }
 *               { skybridge:1, type:'sensor-state', state:'on'|'wait'|'denied'|'none' }
 *               { skybridge:1, type:'hello-ok', caps:['sensor'] }
 *   ② 웹앱 방식 (HTML 코드를 고치지 않은 보통 HTML — 웹앱이 대신 부탁함)
 *      웹앱     → { simlab:1, type:'sensor-start' | 'sensor-stop' }
 *      맨 바깥  → { simlab:1, type:'sensor', kind:'orientation'|'motion', ... }
 *               { simlab:1, type:'sensor-state', state:'granted'|'denied' }
 *
 *   ③ 권한 도우미 (3판에서 추가) — 웹앱 화면이 { simlab:1, type:'cap', op, rid, args } 로 부탁하면
 *      위치·카메라·마이크·클립보드·진동·화면 켜두기·내려받기를 이 창에서 대신 하고
 *      { simlab:1, type:'cap-msg', msg } 로 돌려줌. 무엇을 할 수 있는지는 { type:'caps' } 로 알려 줌
 *   ④ 이 창이 저절로 아래로 밀려 하얀 부분이 보이지 않게 늘 맨 위에 붙여 둠 (3판에서 추가)
 *   ⑤ 공유하기 · 알림 · 화면 방향 고정 · HTML이 만든 파일을 새 창으로 보기 (4판에서 추가)
 *   ⑥ 휴대폰 [붙여넣어 바꾸기]: 웹앱 단추 바로 위에 이 창의 투명 단추를 겹쳐 둠 (4판에서 추가)
 *      → 누른 순간 이 창이 클립보드를 읽어 보냄 (아이폰은 안쪽 화면에서 누른 것을 바깥 창이 쓸 수 없어서)
 *
 *  넣는 방법 (처음 한 번만 — 새 판이 나오면 이 파일만 바꿔 올리면 됨)
 *   1) 이 파일을 GitHub 저장소의 index.html 과 같은 폴더에 올립니다.
 *   2) index.html 의 </body> 바로 위에 다음 한 줄을 넣습니다.
 *        <script src="sensor-relay.js" charset="utf-8"></script>
 *   3) index.html 에서 웹앱(script.google.com)을 띄우는 <iframe> 에 다음 속성을 넣습니다.
 *        allow="geolocation *; accelerometer *; gyroscope *; magnetometer *; fullscreen *; camera *; microphone *; screen-wake-lock *; autoplay *; clipboard-read *; clipboard-write *; web-share *" allowfullscreen
 *      (이미 allow 가 있으면 그 안에 위 항목을 ; 로 이어서 추가)
 * =====================================================================
 */
(function () {
  'use strict';
  if (window.__htmlLabSensorRelay) return;   // 두 번 넣어도 한 번만 동작
  window.__htmlLabSensorRelay = 1;

  // ----- ② 웹앱 방식: 웹앱(구글 앱스스크립트) 화면에서 온 요청만 받음 -----
  //  · 앱스스크립트 웹앱 화면 주소는 https://○○○.googleusercontent.com 형태
  //  · 다른 주소를 쓰면 이 파일을 넣기 전에 window.SENSOR_RELAY_ORIGINS = [/정규식/] 로 바꿀 수 있음
  var ALLOW = window.SENSOR_RELAY_ORIGINS || [/^https:\/\/[a-z0-9.-]+\.googleusercontent\.com$/i];
  function allowed(origin) { return ALLOW.some(function (re) { return re.test(origin); }); }

  var R = {
    sb: [],             // ① skybridge 방식으로 센서를 부탁한 안쪽 HTML 창들
    lab: null,          // ② 웹앱 방식으로 부탁한 웹앱 창 { win, origin }
    listening: false,   // 지금 센서를 듣고 있는지
    granted: false,     // 허락을 받았는지
    asking: false,      // 허락 단추를 띄워 둔 상태
    sheet: null         // [센서 허용하기] 안내 상자
  };

  // ----- 보내기 -----
  function sbPost(win, msg) { try { msg.skybridge = 1; win.postMessage(msg, '*'); } catch (e) {} }
  function sbBroadcast(msg) {
    R.sb = R.sb.filter(function (w) { return w && !w.closed; });
    R.sb.forEach(function (w) { sbPost(w, Object.assign({}, msg)); });
  }
  function labPost(msg) {
    if (!R.lab) return;
    msg.simlab = 1;
    try { R.lab.win.postMessage(msg, R.lab.origin); } catch (e) {}
  }
  function screenAngle() { return (screen.orientation && screen.orientation.angle) || window.orientation || 0; }
  function xyz(o) { return o ? { x: o.x, y: o.y, z: o.z } : null; }

  // ----- 센서 값 → 두 방식으로 전달 -----
  var hasAbsolute = 'ondeviceorientationabsolute' in window;
  function sbOri(e) {   // ① skybridge: 가능하면 절대 방향(나침반) 값
    if (e.alpha == null || e.beta == null || !R.sb.length) return;
    sbBroadcast({ type: 'ori', alpha: e.alpha, beta: e.beta, gamma: e.gamma,
      heading: e.webkitCompassHeading == null ? null : e.webkitCompassHeading,
      absolute: e.type === 'deviceorientationabsolute' || e.absolute === true, angle: screenAngle() });
  }
  function onOrient(e) {   // 보통 방향 값: ② 웹앱 방식은 항상, ① 은 절대 방향이 없는 기기에서만
    if (e.alpha == null && e.beta == null && e.gamma == null) return;
    if (R.lab) labPost({ type: 'sensor', kind: 'orientation', alpha: e.alpha, beta: e.beta, gamma: e.gamma,
      absolute: !!e.absolute, heading: (typeof e.webkitCompassHeading === 'number') ? e.webkitCompassHeading : null });
    if (!hasAbsolute) sbOri(e);
  }
  function onMotion(e) {   // 가속도·회전: ② 웹앱 방식만 (skybridge 약속에는 없음)
    if (!R.lab || (!e.acceleration && !e.accelerationIncludingGravity && !e.rotationRate)) return;
    labPost({ type: 'sensor', kind: 'motion', acc: xyz(e.acceleration), accG: xyz(e.accelerationIncludingGravity),
      rot: e.rotationRate ? { alpha: e.rotationRate.alpha, beta: e.rotationRate.beta, gamma: e.rotationRate.gamma } : null,
      interval: e.interval });
  }
  function listen() {
    if (R.listening) return;
    R.listening = true;
    window.addEventListener('deviceorientation', onOrient);
    if (hasAbsolute) window.addEventListener('deviceorientationabsolute', sbOri);
    window.addEventListener('devicemotion', onMotion);
  }
  function stopIfIdle() {
    R.sb = R.sb.filter(function (w) { return w && !w.closed; });
    if (R.sb.length || R.lab) return;
    R.listening = false;
    window.removeEventListener('deviceorientation', onOrient);
    window.removeEventListener('deviceorientationabsolute', sbOri);
    window.removeEventListener('devicemotion', onMotion);
    hideSheet();
  }

  // ----- 허락 결과를 두 방식 모두에게 알림 -----
  function tell(state) {   // state: 'on' | 'wait' | 'denied' | 'none'
    sbBroadcast({ type: 'sensor-state', state: state });
    if (state === 'on') labPost({ type: 'sensor-state', state: 'granted' });
    else if (state === 'denied' || state === 'none') labPost({ type: 'sensor-state', state: 'denied' });
  }
  function granted() { R.granted = true; R.asking = false; hideSheet(); listen(); tell('on'); }
  function denied() { R.asking = false; hideSheet(); tell('denied'); }

  // ----- 허락 받기 -----
  var needsPrompt = typeof window.DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  // 단추를 누른 '그 순간'에 불러야 하는 부분 (아이폰 규칙) — 방향·움직임 둘 다
  function askNow() {
    var tasks = [];
    try { tasks.push(DeviceOrientationEvent.requestPermission()); } catch (e) { tasks.push(Promise.resolve('denied')); }
    if (typeof window.DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      try { tasks.push(DeviceMotionEvent.requestPermission()); } catch (e) {}
    }
    return Promise.all(tasks.map(function (p) { return p.catch(function () { return 'denied'; }); }))
      .then(function (r) { return r.indexOf('granted') !== -1 ? 'granted' : 'denied'; });
  }
  function start() {
    if (!window.DeviceOrientationEvent) { tell('none'); return; }
    if (R.granted) { listen(); tell('on'); return; }       // 이미 허락받음 → 바로
    if (!needsPrompt) { granted(); return; }               // 안드로이드 등: 허락 창 없이 바로
    if (R.asking) { tell('wait'); showSheet(); return; }   // 이미 단추를 띄워 둠 (단추는 하나만)
    // 전에 허락한 적이 있으면 단추 없이 바로 (아니면 단추를 눌러야 물을 수 있음)
    var p;
    try { p = DeviceOrientationEvent.requestPermission(); } catch (e) { p = Promise.reject(e); }
    p.then(function (r) { if (r === 'granted') granted(); else { R.asking = true; showSheet(); tell('wait'); } },
           function () { R.asking = true; showSheet(); tell('wait'); });
  }

  // ----- [센서 허용하기] 안내 상자 (단추는 하나만) -----
  function showSheet() {
    if (R.sheet) { R.sheet.style.display = 'flex'; var ob = R.sheet.querySelector('[data-ok]'); if (ob) ob.disabled = false; return; }
    var sheet = R.sheet = document.createElement('div');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', '센서 사용 허용');
    sheet.style.cssText = 'position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);'
      + 'z-index:2147483647;display:flex;flex-direction:column;gap:12px;'
      + 'width:min(440px,calc(100% - 24px));padding:16px;border-radius:16px;'
      + 'background:#1b2433;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);'
      + 'font:600 15px/1.45 Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all';
    var text = document.createElement('div');
    text.innerHTML = '<b style="font-size:16px">📱 휴대폰 센서를 쓰는 실험입니다</b><br><span style="font-weight:500;opacity:.85">허용하면 휴대폰을 기울이고 움직이는 값이 실험에 들어갑니다.</span>';
    var ok = document.createElement('button');
    ok.type = 'button';
    ok.setAttribute('data-ok', '1');
    ok.textContent = '센서 허용하기';
    ok.style.cssText = 'flex:1;min-height:48px;padding:0 18px;border:0;border-radius:12px;background:#ffd66b;color:#1b2433;font:800 16px Pretendard,sans-serif;cursor:pointer';
    var no = document.createElement('button');
    no.type = 'button';
    no.textContent = '닫기';
    no.style.cssText = 'flex:0 0 auto;min-height:48px;padding:0 18px;border:2px solid rgba(255,255,255,.5);border-radius:12px;background:transparent;color:#fff;font:700 15px Pretendard,sans-serif;cursor:pointer';
    ok.addEventListener('click', function () {
      ok.disabled = true;
      askNow().then(function (r) { if (r === 'granted') granted(); else denied(); });   // 누른 그 순간에 허락 팝업
    });
    no.addEventListener('click', denied);
    var row = document.createElement('div');   // 단추 줄: [닫기] [센서 허용하기──────]
    row.style.cssText = 'display:flex;gap:8px';
    row.appendChild(no);
    row.appendChild(ok);
    sheet.appendChild(text);
    sheet.appendChild(row);
    document.body.appendChild(sheet);
  }
  function hideSheet() { if (R.sheet) R.sheet.style.display = 'none'; }

  // =====================================================================
  //  [권한 도우미 엔진] 위치·카메라·마이크·클립보드·진동·화면 켜두기·내려받기를
  //  '이 창'에서 대신 해 주는 부분. 맨 바깥 창(sensor-relay.js)과 웹앱 화면(index.html)에
  //  똑같은 코드가 들어 있음 (맨 바깥 창이 없을 때는 웹앱 화면이 직접 처리)
  //   · emit(msg, 넘길것들) 로 결과를 돌려줌
  //     msg = { kind:'res', rid, ok, data | err }          ← 한 번 묻고 답하는 것
  //           { kind:'stream', sid, type:'geo'|'frame'|'audio'|'wake-released'|'ended', ... }  ← 계속 오는 것
  //   · 위치·카메라·마이크·클립보드 읽기는 실험마다 한 번 '허용할까요?' 상자를 띄움
  //     (사이트 전체 허락을 한 번 받으면 모든 HTML이 몰래 쓰지 못하게)
  //   ※ 구글 웹앱 규칙 때문에 이 부분의 글자·정규식에는 빗금 두 개를 쓰지 않음
  // =====================================================================
  function htmlLabCapEngine(emit) {
    var geoWatch = {};   // sid → watchPosition 번호
    var media = {};      // sid → { stream, stop:[], inflight }
    var wakes = {};      // sid → 화면 켜두기 표
    var okKinds = {};    // '실험 열쇠|종류' → true(허용) / false(거절)
    var sheetBox = null;

    function errObj(e) {
      return { code: (e && e.code) || 0, name: (e && e.name) || 'Error', message: (e && e.message) || String(e || '') };
    }
    function answer(rid, work) {
      Promise.resolve().then(function () { return typeof work === 'function' ? work() : work; }).then(
        function (d) { if (rid) emit({ kind: 'res', rid: rid, ok: true, data: d === undefined ? null : d }); },
        function (e) { if (rid) emit({ kind: 'res', rid: rid, ok: false, err: errObj(e) }); });
    }
    function denyErr(msg) { var e = new Error(msg || '허용하지 않았어요.'); e.name = 'NotAllowedError'; e.code = 1; return e; }

    // ----- '허용할까요?' 상자 (단추를 누른 그 순간에 일을 시작해야 아이폰에서도 됨) -----
    var WHAT = { geo: '📍 위치(GPS)를', camera: '📷 카메라를', mic: '🎤 마이크를', clip: '📋 복사해 둔 글을' };
    function sheet(title, sub, okText, onOk, onNo) {
      closeSheet();
      var box = sheetBox = document.createElement('div');
      box.setAttribute('role', 'dialog');
      box.style.cssText = 'position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);'
        + 'z-index:2147483647;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;'
        + 'width:min(440px,calc(100% - 24px));padding:16px;border-radius:16px;'
        + 'background:#1b2433;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);'
        + 'font:600 15px/1.45 Pretendard,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all;overflow-wrap:anywhere';
      var t = document.createElement('div');
      var b = document.createElement('b'); b.style.fontSize = '16px'; b.textContent = title;
      var s = document.createElement('span'); s.style.cssText = 'display:block;font-weight:500;opacity:.85;margin-top:2px'; s.textContent = sub;
      t.appendChild(b); t.appendChild(s);
      var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px';
      var no = document.createElement('button'); no.type = 'button'; no.textContent = '거절';
      no.style.cssText = 'flex:0 0 auto;min-height:48px;padding:0 18px;border:2px solid rgba(255,255,255,.5);border-radius:12px;background:transparent;color:#fff;font:700 15px Pretendard,sans-serif;cursor:pointer';
      var ok = document.createElement('button'); ok.type = 'button'; ok.textContent = okText;
      ok.style.cssText = 'flex:1;min-width:0;min-height:48px;padding:0 14px;border:0;border-radius:12px;background:#ffd66b;color:#1b2433;font:800 16px Pretendard,sans-serif;cursor:pointer';
      ok.addEventListener('click', function () { closeSheet(); onOk(); });
      no.addEventListener('click', function () { closeSheet(); onNo(); });
      row.appendChild(no); row.appendChild(ok);
      box.appendChild(t); box.appendChild(row);
      (document.body || document.documentElement).appendChild(box);
    }
    function closeSheet() { if (sheetBox) { sheetBox.remove(); sheetBox = null; } }

    // 허용을 묻고, 허용하면 그 순간에 work() 실행
    function withOk(a, kind, work) {
      return new Promise(function (resolve, reject) {
        var key = String(a.key || '') + '|' + kind;
        function run() { try { Promise.resolve(work()).then(resolve, reject); } catch (e) { reject(e); } }
        if (a.noAsk || okKinds[key] === true) { run(); return; }
        if (okKinds[key] === false) { reject(denyErr()); return; }
        var name = a.title ? '「' + String(a.title).slice(0, 40) + '」' : '이 실험';
        sheet(name + '에서 ' + WHAT[kind] + ' 쓰려고 해요', '허용하면 이 실험을 닫을 때까지 쓸 수 있어요.', '허용하기',
          function () { okKinds[key] = true; run(); },
          function () { okKinds[key] = false; reject(denyErr()); });
      });
    }

    // ----- 위치 -----
    function posObj(p) {
      var c = p.coords || {};
      return { timestamp: p.timestamp, coords: { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy,
        altitude: c.altitude, altitudeAccuracy: c.altitudeAccuracy, heading: c.heading, speed: c.speed } };
    }
    function geoErr(e) { return { code: (e && e.code) || 2, name: 'GeolocationPositionError', message: (e && e.message) || '위치를 알 수 없어요.' }; }
    function geoGet(opts) {
      return new Promise(function (ok, no) {
        if (!navigator.geolocation) { no({ code: 2, message: '이 기기는 위치를 지원하지 않아요.' }); return; }
        navigator.geolocation.getCurrentPosition(function (p) { ok(posObj(p)); }, function (e) { no(geoErr(e)); }, opts || {});
      });
    }
    function geoWatchStart(sid, opts) {
      if (!navigator.geolocation) throw { code: 2, message: '이 기기는 위치를 지원하지 않아요.' };
      geoClear(sid);
      geoWatch[sid] = navigator.geolocation.watchPosition(
        function (p) { emit({ kind: 'stream', sid: sid, type: 'geo', pos: posObj(p) }); },
        function (e) { emit({ kind: 'stream', sid: sid, type: 'geo', err: geoErr(e) }); }, opts || {});
      return true;
    }
    function geoClear(sid) {
      if (geoWatch[sid] != null && navigator.geolocation) navigator.geolocation.clearWatch(geoWatch[sid]);
      delete geoWatch[sid];
    }

    // ----- 카메라·마이크: 진짜 장치를 이 창에서 열고, 화면 한 장씩 / 소리 조각씩 보냄 -----
    function startMedia(sid, a) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(denyErr('이 기기·브라우저는 카메라·마이크를 지원하지 않아요.'));
      stopMedia(sid);
      var want = { video: a.video || false, audio: !!a.audio };
      return navigator.mediaDevices.getUserMedia(want).then(function (stream) {
        var m = media[sid] = { stream: stream, stop: [], inflight: 0 };
        var info = {};
        if (stream.getVideoTracks().length) info.video = startVideo(sid, m, stream, a.fps);
        if (stream.getAudioTracks().length) info.audio = startAudio(sid, m, stream);
        stream.getTracks().forEach(function (t) { t.addEventListener('ended', function () { emit({ kind: 'stream', sid: sid, type: 'ended' }); }); });
        return info;
      });
    }
    function startVideo(sid, m, stream, fps) {
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
      v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
      v.srcObject = stream;
      (document.body || document.documentElement).appendChild(v);
      var pr = v.play(); if (pr && pr.catch) pr.catch(function () {});
      var cv = null, cx = null;
      var gap = 1000 / Math.max(5, Math.min(60, Number(fps) || 30));
      var last = 0, alive = true, busy = false;
      function grab() {
        if (v.videoWidth && window.createImageBitmap) {
          return createImageBitmap(v).catch(function () { return viaCanvas(); });
        }
        return viaCanvas();
      }
      function viaCanvas() {
        if (!cv) { cv = document.createElement('canvas'); cx = cv.getContext('2d'); }
        if (cv.width !== v.videoWidth) cv.width = v.videoWidth;
        if (cv.height !== v.videoHeight) cv.height = v.videoHeight;
        cx.drawImage(v, 0, 0);
        return window.createImageBitmap ? createImageBitmap(cv) : Promise.reject(new Error('그림을 만들 수 없어요.'));
      }
      function tick() {
        if (!alive) return;
        var now = Date.now();
        // 받는 쪽이 앞의 화면을 다 그렸을 때만 다음 화면을 보냄 (느린 기기에서 밀리지 않게)
        if (!busy && v.videoWidth && m.inflight < 2 && now - last >= gap) {
          last = now; busy = true;
          grab().then(function (bm) {
            busy = false;
            if (!alive) { if (bm.close) bm.close(); return; }
            m.inflight++;
            emit({ kind: 'stream', sid: sid, type: 'frame', bitmap: bm }, [bm]);
          }, function () { busy = false; });
        }
        setTimeout(tick, 8);
      }
      tick();
      m.stop.push(function () { alive = false; try { v.pause(); } catch (e) {} v.srcObject = null; v.remove(); });
      var tr = stream.getVideoTracks()[0];
      var st = tr && tr.getSettings ? tr.getSettings() : {};
      return { width: st.width || 0, height: st.height || 0, facingMode: st.facingMode || '' };
    }
    function startAudio(sid, m, stream) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      var ctx = new AC();
      var src = ctx.createMediaStreamSource(stream);
      var proc = ctx.createScriptProcessor(2048, 1, 1);
      var mute = ctx.createGain(); mute.gain.value = 0;   // 스피커로는 내보내지 않음 (울림 방지)
      proc.onaudioprocess = function (ev) {
        var d = new Float32Array(ev.inputBuffer.getChannelData(0));
        emit({ kind: 'stream', sid: sid, type: 'audio', sr: ctx.sampleRate, data: d }, [d.buffer]);
      };
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
        // 아이폰: 화면을 한 번 눌러야 소리를 받을 수 있음 → 단추로 안내
        setTimeout(function () {
          if (ctx.state === 'suspended' && media[sid]) {
            sheet('🎤 마이크 소리를 받으려면 한 번 눌러 주세요', '휴대폰 규칙 때문에 한 번 눌러야 소리가 들어와요.', '소리 받기 시작',
              function () { ctx.resume().catch(function () {}); }, function () {});
          }
        }, 400);
      }
      m.stop.push(function () { try { proc.disconnect(); src.disconnect(); ctx.close(); } catch (e) {} });
      return { sampleRate: ctx.sampleRate };
    }
    function stopMedia(sid) {
      var m = media[sid];
      if (!m) return;
      delete media[sid];
      m.stop.forEach(function (f) { try { f(); } catch (e) {} });
      m.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    }

    // ----- 클립보드 -----
    function execCopy(text) {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
      (document.body || document.documentElement).appendChild(ta);
      ta.select(); try { ta.setSelectionRange(0, text.length); } catch (e) {}
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      return ok;
    }
    function clipWrite(text) {
      text = String(text == null ? '' : text);
      var p = (navigator.clipboard && navigator.clipboard.writeText) ? navigator.clipboard.writeText(text) : Promise.reject(new Error('x'));
      return p.then(function () { return true; }, function () { if (execCopy(text)) return true; throw denyErr('복사를 할 수 없어요.'); });
    }
    function clipRead(a) {
      function read() {
        if (!navigator.clipboard || !navigator.clipboard.readText) return Promise.reject(denyErr('이 브라우저는 클립보드 읽기를 지원하지 않아요.'));
        return navigator.clipboard.readText();
      }
      if (a.noAsk) {
        // 웹앱 자신의 [붙여넣어 바꾸기]: 바로 읽어 보고, 막히면 단추를 눌러서 읽기 (아이폰은 누른 순간에만 읽을 수 있음)
        return read().catch(function () {
          return new Promise(function (resolve, reject) {
            sheet('📋 복사해 둔 코드를 붙여 넣을게요', '아래 단추를 누르고, 휴대폰에 [붙여넣기]가 뜨면 한 번 더 눌러 주세요.', '붙여넣기',
              function () { read().then(resolve, reject); }, function () { reject(denyErr()); });
          });
        });
      }
      return withOk(a, 'clip', read);
    }

    // ----- 내려받기 -----
    function download(blob, name) {
      var url = URL.createObjectURL(blob);
      var el = document.createElement('a');
      el.href = url; el.download = String(name || 'download'); el.style.display = 'none';
      (document.body || document.documentElement).appendChild(el);
      el.click(); el.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
      return true;
    }

    // ----- 공유하기 · 알림 · 화면 방향 고정 · 만든 파일을 새 창으로 -----
    function notSup(msg) { var e = new Error(msg); e.name = 'NotSupportedError'; return e; }
    function shareNow(d) {
      if (!navigator.share) throw notSup('이 기기는 공유하기를 지원하지 않아요.');
      d = d || {};
      var data = {};
      if (d.title) data.title = String(d.title);
      if (d.text) data.text = String(d.text);
      if (d.url) data.url = String(d.url);
      if (d.files && d.files.length) {
        var fs = Array.prototype.slice.call(d.files).filter(function (f) { return f instanceof Blob; });
        if (fs.length && (!navigator.canShare || navigator.canShare({ files: fs }))) data.files = fs;
      }
      return navigator.share(data).then(function () { return true; });
    }
    function notifyPerm() {
      if (!('Notification' in window)) return Promise.resolve('unsupported');
      if (Notification.permission !== 'default') return Promise.resolve(Notification.permission);
      return new Promise(function (ok) {
        var p = Notification.requestPermission(function (r) { ok(r); });
        if (p && p.then) p.then(ok, function () { ok('denied'); });
      });
    }
    function notifyShow(n) {
      n = n || {};
      if (!('Notification' in window) || Notification.permission !== 'granted') throw denyErr('알림이 허용되지 않았어요.');
      var opt = { body: String(n.body || '') };
      if (n.tag) opt.tag = String(n.tag);
      if (n.silent) opt.silent = true;
      if (typeof n.icon === 'string' && /^(https?:|data:image)/.test(n.icon)) opt.icon = n.icon;
      var x = new Notification(String(n.title || '알림'), opt);
      x.onclick = function () { try { window.focus(); } catch (e) {} x.close(); };
      return true;
    }
    function orientLock(type) {
      var so = screen.orientation;
      if (!so || !so.lock) return Promise.reject(notSup('이 기기는 화면 방향 고정을 지원하지 않아요.'));
      var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
      var inFs = document.fullscreenElement || document.webkitFullscreenElement;
      var go = (inFs || !req) ? Promise.resolve() : Promise.resolve(req.call(de)).catch(function () {});
      return go.then(function () { return so.lock(String(type || 'landscape')); }).then(function () { return true; });
    }
    // HTML이 만든 파일(blob)을 새 창에서 보기. 웹 페이지처럼 실행될 수 있는 종류는 '안전 상자' 안에서 보여 줌
    function openBlob(blob, name) {
      if (!(blob instanceof Blob)) throw new Error('파일이 아니에요.');
      var type = String(blob.type || '').toLowerCase();
      var risky = !type || /html|xml|svg|javascript|ecmascript/.test(type);
      if (/html|xml|svg|text\//.test(type) && type.indexOf('charset') < 0) blob = new Blob([blob], { type: type + ';charset=utf-8' });   // 글자 깨짐 막기
      var url = URL.createObjectURL(blob), page = url;
      if (risky) {
        var wrap = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
          + '<title>' + String(name || '파일').replace(/[<>&"]/g, '') + '</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style></head>'
          + '<body><iframe sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock" src="' + url + '"></iframe></body></html>';
        page = URL.createObjectURL(new Blob([wrap], { type: 'text/html' }));
      }
      var w = null;
      try { w = window.open(page, '_blank'); } catch (e) {}
      if (!w) { download(blob, name); return 'download'; }
      try { w.opener = null; } catch (e) {}
      setTimeout(function () { URL.revokeObjectURL(url); if (page !== url) URL.revokeObjectURL(page); }, 120000);
      return 'open';
    }

    function stopAll() {
      Object.keys(geoWatch).forEach(geoClear);
      Object.keys(media).forEach(stopMedia);
      Object.keys(wakes).forEach(function (sid) { try { wakes[sid].release(); } catch (e) {} delete wakes[sid]; });
      okKinds = {};
      closeSheet();
    }

    function handle(op, a, rid) {
      a = a || {};
      switch (op) {
        case 'geo-get': return answer(rid, function () { return withOk(a, 'geo', function () { return geoGet(a.opts); }); });
        case 'geo-watch': return answer(rid, function () { return withOk(a, 'geo', function () { return geoWatchStart(a.sid, a.opts); }); });
        case 'geo-clear': geoClear(a.sid); return answer(rid, true);
        case 'media': return answer(rid, function () {
          return withOk(a, a.video ? 'camera' : 'mic', function () {
            if (a.video && a.audio) {   // 카메라+마이크: 두 가지를 한 번에 물음
              okKinds[String(a.key || '') + '|mic'] = true;
            }
            return startMedia(a.sid, a);
          });
        });
        case 'media-stop': stopMedia(a.sid); return answer(rid, true);
        case 'ack': { var m = media[a.sid]; if (m && m.inflight > 0) m.inflight--; return; }
        case 'vibrate': return answer(rid, function () { return !!(navigator.vibrate && navigator.vibrate(a.pattern)); });
        case 'wake': return answer(rid, function () {
          if (!navigator.wakeLock || !navigator.wakeLock.request) throw denyErr('이 기기는 화면 켜두기를 지원하지 않아요.');
          return navigator.wakeLock.request('screen').then(function (w) {
            wakes[a.sid] = w;
            w.addEventListener('release', function () { delete wakes[a.sid]; emit({ kind: 'stream', sid: a.sid, type: 'wake-released' }); });
            return true;
          });
        });
        case 'wake-release': if (wakes[a.sid]) { try { wakes[a.sid].release(); } catch (e) {} } return answer(rid, true);
        case 'clip-write': return answer(rid, function () { return clipWrite(a.text); });
        case 'clip-read': return answer(rid, function () { return clipRead(a); });
        case 'download': return answer(rid, function () { return download(a.blob, a.name); });
        case 'share': return answer(rid, function () { return shareNow(a.share); });
        case 'notify-perm': return answer(rid, function () { return notifyPerm(); });
        case 'notify': return answer(rid, function () { return notifyShow(a.note); });
        case 'orient-lock': return answer(rid, function () { return orientLock(a.orient); });
        case 'orient-unlock': try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {} return answer(rid, true);
        case 'open-blob': return answer(rid, function () { return openBlob(a.blob, a.name); });
        case 'stop-all': stopAll(); return answer(rid, true);
      }
      answer(rid, Promise.reject(new Error('모르는 요청이에요.')));
    }
    return { handle: handle, stopAll: stopAll,
      ops: ['geo-get', 'geo-watch', 'geo-clear', 'media', 'media-stop', 'ack', 'vibrate', 'wake', 'wake-release', 'clip-write', 'clip-read', 'download',
            'share', 'notify-perm', 'notify', 'orient-lock', 'orient-unlock', 'open-blob', 'stop-all'] };
  }

  // ----- ③ 권한 도우미: 웹앱 화면의 부탁을 이 창(맨 바깥)에서 처리 -----
  //  · 맨 바깥 창은 휴대폰이 권한을 가장 잘 주는 곳이라 여기서 처리함
  var capWin = null, capOrigin = '';
  var CAP = htmlLabCapEngine(function (msg, transfer) {
    if (!capWin) return;
    try { capWin.postMessage({ simlab: 1, type: 'cap-msg', msg: msg }, capOrigin, transfer || []); } catch (e) {}
  });

  // ----- ④ 이 창은 늘 맨 위에 (아이폰에서 글자 칸을 누르면 바깥 창까지 밀려 올라가 아래가 하얗게 보이는 것 막기) -----
  var pinTimer = 0;
  function pinTop() {
    var vv = window.visualViewport;
    if (vv && vv.scale > 1.01) return;                       // 손가락으로 확대한 상태는 그대로
    if (vv && vv.height < window.innerHeight * 0.8) return;  // 키보드가 떠 있는 동안은 그대로 (입력 칸이 가려지지 않게)
    var de = document.documentElement, b = document.body;
    if (window.scrollX || window.scrollY || de.scrollTop || (b && b.scrollTop)) {
      window.scrollTo(0, 0); de.scrollTop = 0; if (b) b.scrollTop = 0;
    }
  }
  function schedulePin() { clearTimeout(pinTimer); pinTimer = setTimeout(pinTop, 150); }
  window.addEventListener('scroll', schedulePin, { passive: true });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', schedulePin);
  window.addEventListener('orientationchange', function () { setTimeout(pinTop, 400); });

  // ----- ⑥ 휴대폰 [붙여넣어 바꾸기] 투명 단추 -----
  //  웹앱이 단추의 자리(웹앱 화면 기준)를 알려 주면, 웹앱을 띄운 iframe 위치를 더해 같은 자리에 투명 단추를 둠
  var spot = null, spotWin = null, spotOrigin = '';
  function topFrameOf(src) {   // 메시지를 보낸 창이 들어 있는 이 페이지의 iframe
    var w = src;
    try { while (w && w.parent && w.parent !== window) w = w.parent; } catch (e) { return null; }
    var fs = document.getElementsByTagName('iframe');
    for (var i = 0; i < fs.length; i++) if (fs[i].contentWindow === w) return fs[i];
    return null;
  }
  function spotHide() { if (spot) spot.style.display = 'none'; }
  function spotShow(src, origin, r) {
    var vv = window.visualViewport;
    if (vv && (vv.scale > 1.01 || vv.height < window.innerHeight * 0.8)) { spotHide(); return; }   // 확대·키보드 중에는 쓰지 않음
    var fr = topFrameOf(src);
    if (!fr) { spotHide(); return; }
    var b = fr.getBoundingClientRect();
    // 웹앱 화면 크기가 이 iframe 크기와 같을 때만 (중간에 다른 틀이 있어 자리가 어긋날 수 있으면 쓰지 않음)
    if (Math.abs(b.width - r.vw) > 3 || Math.abs(b.height - r.vh) > 3) { spotHide(); return; }
    if (!spot) {
      spot = document.createElement('button');
      spot.type = 'button';
      spot.setAttribute('aria-label', '붙여넣어 바꾸기');
      spot.style.cssText = 'position:fixed;z-index:2147483646;margin:0;padding:0;border:0;border-radius:10px;'
        + 'background:rgba(255,255,255,0.01);-webkit-tap-highlight-color:rgba(0,0,0,0.08);cursor:pointer;touch-action:manipulation';
      spot.addEventListener('click', function () {
        var w = spotWin, o = spotOrigin;
        function back(m) { m.simlab = 1; m.type = 'paste-text'; try { w.postMessage(m, o); } catch (e) {} }
        if (!navigator.clipboard || !navigator.clipboard.readText) { back({ ok: false }); return; }
        back({ busy: true });
        navigator.clipboard.readText().then(function (t) { back({ ok: true, text: String(t || '') }); }, function (e) { back({ ok: false, name: (e && e.name) || '' }); });
      });
      document.body.appendChild(spot);
    }
    spotWin = src; spotOrigin = origin;
    spot.style.left = (b.left + fr.clientLeft + r.x) + 'px';
    spot.style.top = (b.top + fr.clientTop + r.y) + 'px';
    spot.style.width = r.w + 'px';
    spot.style.height = r.h + 'px';
    spot.style.display = 'block';
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { var vv = window.visualViewport; if (vv.height < window.innerHeight * 0.8) spotHide(); });

  // ----- 안쪽에서 온 메시지 -----
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object' || !e.source || e.source === window) return;

    // ① skybridge 방식 (안쪽 HTML이 직접 보냄 — 주소가 없는 화면이라 주소로는 거르지 않음)
    if (d.skybridge === 1) {
      if (d.type === 'hello') { sbPost(e.source, { type: 'hello-ok', caps: ['sensor'] }); return; }
      if (d.type === 'sensor-start') { if (R.sb.indexOf(e.source) < 0) R.sb.push(e.source); start(); return; }
      if (d.type === 'sensor-stop') { R.sb = R.sb.filter(function (w) { return w !== e.source; }); stopIfIdle(); }
      return;
    }

    // ② 웹앱 방식 (웹앱 화면에서 온 것만)
    if (d.simlab && allowed(e.origin)) {
      if (d.type === 'sensor-start') { R.lab = { win: e.source, origin: e.origin }; start(); }
      else if (d.type === 'sensor-stop') { R.lab = null; stopIfIdle(); }
      else if (d.type === 'caps') {   // 무엇을 대신 할 수 있는지 알려 줌
        try { e.source.postMessage({ simlab: 1, type: 'reply', id: d.id, data: { caps: CAP.ops.concat(['paste-spot']), v: 4 } }, e.origin); } catch (x) {}
      } else if (d.type === 'paste-spot') {
        var r = d.rect;
        if (r && isFinite(r.x) && isFinite(r.y) && r.w > 0 && r.h > 0 && r.w < 600 && r.h < 200) spotShow(e.source, e.origin, r); else spotHide();
      } else if (d.type === 'cap' && typeof d.op === 'string') {
        capWin = e.source; capOrigin = e.origin;
        CAP.handle(d.op, d.args, d.rid);
      }
    }
  });
})();
