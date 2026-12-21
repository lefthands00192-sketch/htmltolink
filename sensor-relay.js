/**
 * =====================================================================
 *  HTML 실험실 — 맨 바깥 창(GitHub Pages)용 센서 전달  sensor-relay.js  (2판)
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
 *  넣는 방법 (처음 한 번만 — 그 뒤로는 GitHub를 고칠 일이 없음)
 *   1) 이 파일을 GitHub 저장소의 index.html 과 같은 폴더에 올립니다.
 *   2) index.html 의 </body> 바로 위에 다음 한 줄을 넣습니다.
 *        <script src="sensor-relay.js" charset="utf-8"></script>
 *   3) index.html 에서 웹앱(script.google.com)을 띄우는 <iframe> 에 다음 속성을 넣습니다.
 *        allow="geolocation *; accelerometer *; gyroscope *; magnetometer *; fullscreen *" allowfullscreen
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
    }
  });
})();
