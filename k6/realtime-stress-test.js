import ws from 'k6/ws';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend, Rate, Gauge } from 'k6/metrics';

// ==================== 설정 ====================
// HTTP API 베이스 URL 목록 (로그인/대기열). 예: -e API_BASES="http://gw1:8080,http://gw2:8080"
const API_BASES = (__ENV.API_BASES
  ? __ENV.API_BASES.split(',').map((s) => s.trim()).filter(Boolean)
  : [__ENV.API_BASE || 'http://172.22.16.1:8080']);
// Host 헤더 강제 주입 (예: -e HOST_HEADER=api.ddib.store)
const HOST_HEADER = __ENV.HOST_HEADER;
// 분산된 실시간 서버 엔드포인트를 콤마로 나열: -e WS_BASE_URLS="ws://rt1/ws,ws://rt2/ws"
const WS_BASE_URLS = (__ENV.WS_BASE_URLS
  ? __ENV.WS_BASE_URLS.split(',').map((s) => s.trim()).filter(Boolean)
  : ['ws://172.22.16.1:8080/ws']);

const PERFORMANCE_ID = __ENV.PERFORMANCE_ID ? parseInt(__ENV.PERFORMANCE_ID) : 1;
const OPTION_ID = __ENV.OPTION_ID ? parseInt(__ENV.OPTION_ID) : 1;
const TOTAL_SEATS = __ENV.TOTAL_SEATS ? parseInt(__ENV.TOTAL_SEATS) : 98;
const ALL_SEATS = Array.from({ length: TOTAL_SEATS }, (_, i) => i + 1);

// VU 수 조절: k6 run -e MAX_VUS=300 realtime-stress-test.js
const MAX_VUS = __ENV.MAX_VUS ? parseInt(__ENV.MAX_VUS) : 200;

// ==================== 메트릭 ====================
// 로그인 / 대기열
const loginSuccess = new Counter('login_success');
const loginFailed = new Counter('login_failed');
const loginTime = new Trend('login_time_ms');

const queueJoined = new Counter('queue_joined');
const queueJoinFailed = new Counter('queue_join_failed');
const tokenIssued = new Counter('token_issued');
const tokenFailed = new Counter('token_failed');
const queueToTokenTime = new Trend('queue_to_token_ms');

// 좌석
const seatRequests = new Counter('seat_requests');
const seatSecured = new Counter('seat_secured');
const seatDenied = new Counter('seat_denied');
const seatReleased = new Counter('seat_released');
const seatChangeMind = new Counter('seat_change_mind');
const secureRate = new Rate('seat_secure_rate');
const responseTime = new Trend('seat_response_ms');
const concurrentUsers = new Counter('total_sessions');

// Race Condition
const raceSameSeat = new Counter('race_same_seat');
const raceWon = new Counter('race_won');
const raceLost = new Counter('race_lost');
const raceRate = new Rate('race_win_rate');

// 연결/안정성
const wsConnectFailed = new Counter('ws_connect_failed');
const stompErrors = new Counter('stomp_errors');
const peakVUs = new Gauge('peak_vus');

// 엔드포인트 분배 추적 (태그)
const baseChoice = new Counter('base_choice');

// ==================== 시나리오 ====================
export const options = {
  scenarios: {
    seat_war: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: Math.floor(MAX_VUS * 0.25) },
        { duration: '10s', target: Math.floor(MAX_VUS * 0.5) },
        { duration: '10s', target: MAX_VUS },
        { duration: '60s', target: MAX_VUS },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    seat_response_ms: ['p(95)<3000'],
    ws_connect_failed: ['count<100'],
  },
};

// ==================== 헬퍼 ====================
function randomString(length) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < length; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
  return result;
}

function sockjsSend(socket, data) {
  socket.send(JSON.stringify([data]));
}

function createStompFrame(command, headers = {}, body = '') {
  let frame = command + '\n';
  for (const [key, value] of Object.entries(headers)) frame += `${key}:${value}\n`;
  frame += '\n' + body + '\0';
  return frame;
}

function parseStompFrame(data) {
  let content = data;
  if (data.startsWith('a[')) {
    try {
      const arr = JSON.parse(data.substring(1));
      content = arr[0] || '';
    } catch (e) {
      content = data;
    }
  }
  const nullIndex = content.indexOf('\0');
  const frameContent = nullIndex !== -1 ? content.substring(0, nullIndex) : content;
  const lines = frameContent.split('\n');
  const command = lines[0];
  const headers = {};
  let bodyStartIndex = 1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '') {
      bodyStartIndex = i + 1;
      break;
    }
    const ci = lines[i].indexOf(':');
    if (ci !== -1) headers[lines[i].substring(0, ci)] = lines[i].substring(ci + 1);
  }
  const body = lines.slice(bodyStartIndex).join('\n');
  return { command, headers, body };
}

function pickRandomSeats(count, unavailable) {
  const available = ALL_SEATS.filter((id) => !unavailable.has(id));
  for (let i = available.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [available[i], available[j]] = [available[j], available[i]];
  }
  return available.slice(0, Math.min(count, available.length));
}

function chooseBaseUrl(userId) {
  if (WS_BASE_URLS.length === 1) return WS_BASE_URLS[0];
  const idx = userId % WS_BASE_URLS.length;
  return WS_BASE_URLS[idx];
}

function chooseApiBase(userId) {
  if (API_BASES.length === 1) return API_BASES[0];
  const idx = userId % API_BASES.length;
  return API_BASES[idx];
}

function extractAccessToken(res) {
  // 1) JSON body: accessToken / access_token
  try {
    const json = res.json();
    if (json.accessToken) return json.accessToken;
    if (json.access_token) return json.access_token;
  } catch (e) {}

  // 2) Authorization 헤더 형태: "Bearer xxx"
  const headers = (res && res.headers) ? res.headers : {};
  const authHeader = headers.Authorization || headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) return authHeader.substring(7);

  // 3) 기타 헤더에 토큰 값이 오는 경우 대비
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase().includes('token')) return v;
  }

  // 4) 쿠키
  const cookies = (res && res.cookies) ? res.cookies : {};
  const cookieNames = Object.keys(cookies);
  for (const name of cookieNames) {
    const cookie = cookies[name];
    if (cookie && cookie.length > 0 && cookie[0].value) return cookie[0].value;
  }

  return null;
}

// ==================== 단계 함수 ====================
function login(userId, apiBase) {
  const start = Date.now();
  const url = `${apiBase}/api/auth/test/login?userId=${userId}`;
  const headers = {};
  if (HOST_HEADER) headers.Host = HOST_HEADER;
  const res = http.post(url, null, {
    timeout: '10s',
    headers,
  });
  const token = extractAccessToken(res);

  if (token) {
    loginSuccess.add(1);
    loginTime.add(Date.now() - start);
    return token;
  }

  loginFailed.add(1);
  return null;
}

function joinQueue(userId, accessToken, apiBase) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (HOST_HEADER) headers.Host = HOST_HEADER;

  const res = http.post(
    `${apiBase}/api/queue/in`,
    JSON.stringify({ performanceId: PERFORMANCE_ID, optionId: OPTION_ID }),
    {
      headers,
      timeout: '10s',
    }
  );

  if (res.status === 200) {
    queueJoined.add(1);
    return true;
  }
  queueJoinFailed.add(1);
  return false;
}

function waitQueueToken(userId, accessToken, startTs, apiBase) {
  const headers = { Accept: 'text/event-stream' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (HOST_HEADER) headers.Host = HOST_HEADER;

  const res = http.get(
    `${apiBase}/api/queue/status?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}`,
    {
      headers,
      timeout: '60s',
    }
  );

  const body = res.body || '';
  const tokenMatch = body.match(/"queueToken"\s*:\s*"([^"\\]+)"/);
  const statusMatch = body.match(/"status"\s*:\s*"ISSUED"/);

  if (tokenMatch && statusMatch) {
    const token = tokenMatch[1];
    queueToTokenTime.add(Date.now() - startTs);
    tokenIssued.add(1);
    return token;
  }

  // SSE 줄 단위 재파싱
  const lines = body.split('\n');
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    try {
      const data = JSON.parse(line.substring(5).trim());
      if (data.status === 'ISSUED' && data.queueToken) {
        queueToTokenTime.add(Date.now() - startTs);
        tokenIssued.add(1);
        return data.queueToken;
      }
    } catch (e) {}
  }

  tokenFailed.add(1);
  return null;
}

function seatSelection(userId, queueToken) {
  if (!queueToken) return;

  concurrentUsers.add(1);
  peakVUs.add(__VU);

  const baseUrl = chooseBaseUrl(userId);
  baseChoice.add(1, { base: baseUrl });

  const serverId = Math.floor(Math.random() * 1000);
  const sessionId = randomString(8);
  const encodedToken = encodeURIComponent(queueToken);
  const url = `${baseUrl}/${serverId}/${sessionId}/websocket?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}&queueToken=${encodedToken}&userId=${userId}`;

  const wsParams = HOST_HEADER ? { headers: { Host: HOST_HEADER } } : {};

  const res = ws.connect(url, wsParams, function (socket) {
    let subId = 0;
    let stompConnected = false;
    const occupied = new Set();
    const sold = new Set();
    const myLocked = new Set();
    let lockSentTime = 0;
    let lockTargets = [];
    let actionCount = 0;
    const MAX_ACTIONS = 6;

    socket.on('message', (data) => {
      if (data === 'o') {
        sockjsSend(socket, createStompFrame('CONNECT', {
          'accept-version': '1.2',
          'heart-beat': '10000,10000',
        }));
        return;
      }
      if (data === 'h' || data.startsWith('c[') || !data.startsWith('a[')) return;

      const frame = parseStompFrame(data);

      if (frame.command === 'CONNECTED') {
        stompConnected = true;
        sockjsSend(socket, createStompFrame('SUBSCRIBE', {
          id: `sub-${subId++}`,
          destination: '/user/queue/seats',
        }));
        sockjsSend(socket, createStompFrame('SUBSCRIBE', {
          id: `sub-${subId++}`,
          destination: `/topic/seats.${PERFORMANCE_ID}.${OPTION_ID}`,
        }));
        sockjsSend(socket, createStompFrame('SEND', {
          destination: '/app/seats/init',
          'content-type': 'application/json',
        }, '{}'));
      }

      if (frame.command === 'ERROR') {
        stompErrors.add(1);
        console.log(`[VU ${__VU}] [user ${userId}] STOMP ERROR frame received: ${frame.body}`);
        return;
      }

      if (frame.command !== 'MESSAGE') return;

      let msg;
      try {
        msg = JSON.parse(frame.body);
      } catch (e) {
        return;
      }

      if (msg.type === 'SEAT_LOCKED' && msg.seatIds) msg.seatIds.forEach((id) => occupied.add(id));
      if (msg.type === 'SEAT_RELEASED' && msg.seatIds) msg.seatIds.forEach((id) => occupied.delete(id));
      if (msg.type === 'SEAT_EXPIRED' && msg.seatIds) msg.seatIds.forEach((id) => { occupied.delete(id); myLocked.delete(id); });

      if (msg.type === 'INITIAL_STATE') {
        if (msg.occupiedSeats) msg.occupiedSeats.forEach((id) => occupied.add(id));
        if (msg.soldSeats) msg.soldSeats.forEach((id) => sold.add(id));
        if (msg.myLockedSeats) msg.myLockedSeats.forEach((id) => myLocked.add(id));
        sleep(0.5 + Math.random() * 1.5);
        doLock(socket);
      }

      if (msg.type === 'LOCK_SUCCESS') {
        responseTime.add(Date.now() - lockSentTime);
        seatSecured.add(1);
        secureRate.add(true);

        const wasContested = lockTargets.some((id) => occupied.has(id));
        if (wasContested) {
          raceWon.add(1);
          raceRate.add(true);
        }

        if (msg.seatIds) msg.seatIds.forEach((id) => myLocked.add(id));

        actionCount++;
        if (actionCount < MAX_ACTIONS) {
          if (Math.random() < 0.7) {
            sleep(1 + Math.random() * 2);
            seatChangeMind.add(1);
            doRelease(socket);
            sleep(0.5 + Math.random());
            doLock(socket);
          } else {
            sleep(2 + Math.random() * 3);
            doRelease(socket);
          }
        }
      }

      if (msg.type === 'LOCK_FAILED') {
        responseTime.add(Date.now() - lockSentTime);
        seatDenied.add(1);
        secureRate.add(false);
        raceLost.add(1);
        raceRate.add(false);

        actionCount++;
        if (actionCount < MAX_ACTIONS) {
          sleep(0.3 + Math.random() * 0.7);
          doLock(socket);
        }
      }
    });

    function doLock(sock) {
      const unavailable = new Set([...occupied, ...sold, ...myLocked]);
      const count = Math.ceil(Math.random() * 4);
      let targets = pickRandomSeats(count, unavailable);

      if (targets.length === 0) {
        const contestable = [...occupied].filter((id) => !myLocked.has(id) && !sold.has(id));
        if (contestable.length > 0) {
          targets = [contestable[Math.floor(Math.random() * contestable.length)]];
          raceSameSeat.add(1);
        } else {
          return;
        }
      }

      lockTargets = targets;
      seatRequests.add(1);
      lockSentTime = Date.now();
      sockjsSend(sock, createStompFrame('SEND', {
        destination: '/app/seats/lock',
        'content-type': 'application/json',
      }, JSON.stringify({
        performanceId: PERFORMANCE_ID,
        optionId: OPTION_ID,
        seatIds: targets,
      })));
    }

    function doRelease(sock) {
      if (myLocked.size === 0) return;
      const lockedArr = [...myLocked];
      const releaseTargets = Math.random() < 0.5 ? lockedArr : lockedArr.slice(0, Math.ceil(lockedArr.length / 2));

      sockjsSend(sock, createStompFrame('SEND', {
        destination: '/app/seats/release',
        'content-type': 'application/json',
      }, JSON.stringify({
        performanceId: PERFORMANCE_ID,
        optionId: OPTION_ID,
        seatIds: releaseTargets,
      })));
      releaseTargets.forEach((id) => myLocked.delete(id));
      seatReleased.add(releaseTargets.length);
    }

    socket.on('error', (e) => {
      wsConnectFailed.add(1);
      const errMsg = e ? String(e) : 'unknown error';
      console.log(`[VU ${__VU}] [user ${userId}] WebSocket runtime error: ${errMsg} | ${url}`);
    });

    socket.setTimeout(function () {
      if (myLocked.size > 0) {
        sockjsSend(socket, createStompFrame('SEND', {
          destination: '/app/seats/release',
          'content-type': 'application/json',
        }, JSON.stringify({
          performanceId: PERFORMANCE_ID,
          optionId: OPTION_ID,
          seatIds: [...myLocked],
        })));
        seatReleased.add(myLocked.size);
        sleep(0.5);
      }
      if (stompConnected) {
        sockjsSend(socket, createStompFrame('DISCONNECT', {}));
      }
      socket.close();
    }, 30000);
  });

  const wsConnected = check(res, { 'WebSocket 연결 성공': (r) => r && r.status === 101 });
  if (!wsConnected) {
    const status = res && typeof res.status !== 'undefined' ? res.status : 'N/A';
    const err = res && res.error ? String(res.error) : 'N/A';
    const body = res && res.body ? String(res.body).slice(0, 300) : '';
    console.log(`[VU ${__VU}] [user ${userId}] WebSocket handshake failed: status=${status}, error=${err}, url=${url}`);
    if (body) {
      console.log(`[VU ${__VU}] [user ${userId}] WebSocket handshake response body: ${body}`);
    }
  }
}

// ==================== 메인 ====================
export default function () {
  // 모든 VU가 서로 다른 userId로 순차 로그인 (VU1 -> user1, VU2 -> user2, ...)
  const userId = __VU;
  const apiBase = chooseApiBase(userId);

  // 로그인
  const accessToken = login(userId, apiBase);

  // 대기열 입장
  const queued = joinQueue(userId, accessToken, apiBase);
  const queueStart = Date.now();
  const queueToken = queued ? waitQueueToken(userId, accessToken, queueStart, apiBase) : null;

  if (!queueToken) {
    // test-seats-token.html과 동일하게 유효 토큰이 없으면 소켓 연결을 시도하지 않음
    return;
  }

  seatSelection(userId, queueToken);
}

// ==================== 결과 요약 ====================
export function handleSummary(data) {
  const lines = [];
  const metrics = (data && data.metrics) ? data.metrics : {};
  const get = (name) => {
    const metric = metrics[name];
    return (metric && metric.values) ? metric.values : {};
  };

  const loginOk = get('login_success').count || 0;
  const loginFail = get('login_failed').count || 0;
  const loginT = get('login_time_ms');

  const joined = get('queue_joined').count || 0;
  const joinFail = get('queue_join_failed').count || 0;
  const issued = get('token_issued').count || 0;
  const tFailed = get('token_failed').count || 0;
  const q2t = get('queue_to_token_ms');

  const requests = get('seat_requests').count || 0;
  const secured = get('seat_secured').count || 0;
  const denied = get('seat_denied').count || 0;
  const released = get('seat_released').count || 0;
  const changeMind = get('seat_change_mind').count || 0;
  const sr = get('seat_secure_rate').rate;
  const rt = get('seat_response_ms');

  const sameSeat = get('race_same_seat').count || 0;
  const won = get('race_won').count || 0;
  const lost = get('race_lost').count || 0;
  const rr = get('race_win_rate').rate;

  const connFailed = get('ws_connect_failed').count || 0;
  const sErrors = get('stomp_errors').count || 0;
  const sessions = get('total_sessions').count || 0;
  const wsConnMetric = metrics.ws_connecting;
  const wsConn = (wsConnMetric && wsConnMetric.values) ? wsConnMetric.values : {};
  const wsSessionsMetric = metrics.ws_sessions;
  const wsSessions = (wsSessionsMetric && wsSessionsMetric.values) ? wsSessionsMetric.values : {};

  const checksMetric = metrics.checks;
  const checksValues = (checksMetric && checksMetric.values) ? checksMetric.values : {};
  const checksOk = checksValues.passes || 0;
  const checksFail = checksValues.fails || 0;

  // 엔드포인트 분배 요약 (태그 기반)
  const baseDist = [];
  Object.keys(metrics).forEach((key) => {
    if (!key.startsWith('base_choice{base:')) return;
    const metric = metrics[key];
    const values = (metric && metric.values) ? metric.values : {};
    const count = values.count || 0;
    const baseMatch = key.match(/base_choice\{base:(.*)\}/);
    const base = baseMatch ? baseMatch[1] : key;
    baseDist.push({ base, count });
  });
  if (baseDist.length === 0) baseDist.push({ base: WS_BASE_URLS.join(','), count: requests });

  lines.push('');
  lines.push('╔═══════════════════════════════════════════════════════════════════════╗');
  lines.push(`║  로그인 → 대기열 → 토큰 → 실시간 좌석 부하 (WS ${WS_BASE_URLS.length}개) / ${MAX_VUS}명  ║`);
  lines.push('╠═══════════════════════════════════════════════════════════════════════╣');
  lines.push('║                                                                       ║');
  lines.push('║  [ 로그인 ]                                                           ║');
  lines.push(`║    성공:              ${String(loginOk).padStart(6)}회                                    ║`);
  lines.push(`║    실패:              ${String(loginFail).padStart(6)}회                                    ║`);
  lines.push(`║    응답시간 avg:      ${loginT.avg ? loginT.avg.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 대기열 → 토큰 ]                                                    ║');
  lines.push(`║    대기열 등록 성공:  ${String(joined).padStart(6)}회                                    ║`);
  lines.push(`║    대기열 등록 실패:  ${String(joinFail).padStart(6)}회                                    ║`);
  lines.push(`║    토큰 발급 성공:    ${String(issued).padStart(6)}회                                    ║`);
  lines.push(`║    토큰 발급 실패:    ${String(tFailed).padStart(6)}회                                    ║`);
  lines.push(`║    대기→발급 시간 avg:${q2t.avg ? (q2t.avg / 1000).toFixed(1) + 's' : 'N/A'}                                         ║`);
  lines.push(`║    대기→발급 시간 p95:${q2t['p(95)'] ? (q2t['p(95)'] / 1000).toFixed(1) + 's' : 'N/A'}                                         ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 엔드포인트 분배 ]                                                  ║');
  baseDist.forEach(({ base, count }) => {
    lines.push(`║    ${base.padEnd(35).slice(0, 35)} : ${String(count).padStart(6)} 회               ║`);
  });
  lines.push('║                                                                       ║');
  lines.push('║  [ 좌석 선점 ]                                                        ║');
  lines.push(`║    선점 요청:         ${String(requests).padStart(6)}회                                    ║`);
  lines.push(`║    선점 확보:         ${String(secured).padStart(6)}회                                    ║`);
  lines.push(`║    선점 거절:         ${String(denied).padStart(6)}회                                    ║`);
  lines.push(`║    좌석 해제:         ${String(released).padStart(6)}건                                    ║`);
  lines.push(`║    변심:              ${String(changeMind).padStart(6)}회                                    ║`);
  lines.push(`║    좌석 확보율:       ${sr !== undefined ? (sr * 100).toFixed(1) + '%' : 'N/A'}                                          ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 좌석 경쟁 ]                                                        ║');
  lines.push(`║    동일 좌석 경쟁:    ${String(sameSeat).padStart(6)}회                                    ║`);
  lines.push(`║    경쟁 승리:         ${String(won).padStart(6)}회                                    ║`);
  lines.push(`║    경쟁 패배:         ${String(lost).padStart(6)}회                                    ║`);
  lines.push(`║    경쟁 승률:         ${rr !== undefined ? (rr * 100).toFixed(1) + '%' : 'N/A'}                                          ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 서버 응답 성능 ]                                                   ║');
  lines.push(`║    좌석 응답 avg:     ${rt.avg ? rt.avg.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    좌석 응답 p50:     ${rt.med ? rt.med.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    좌석 응답 p95:     ${rt['p(95)'] ? rt['p(95)'].toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    좌석 응답 max:     ${rt.max ? rt.max.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    WS 연결시간 avg:   ${wsConn.avg ? wsConn.avg.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    WS 연결시간 p95:   ${wsConn['p(95)'] ? wsConn['p(95)'].toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 서버 안정성 ]                                                     ║');
  lines.push(`║    총 WS 세션:        ${String(wsSessions.count || 0).padStart(6)}개                                    ║`);
  lines.push(`║    연결 성공:         ${String(checksOk).padStart(6)}회                                    ║`);
  lines.push(`║    연결 실패:         ${String(checksFail).padStart(6)}회                                    ║`);
  lines.push(`║    WS 에러:           ${String(connFailed).padStart(6)}회                                    ║`);
  lines.push(`║    STOMP 에러:        ${String(sErrors).padStart(6)}회                                    ║`);

  if (checksFail > 0 || connFailed > 0 || sErrors > 0) {
    lines.push('║                                                                       ║');
    lines.push('║    ⚠ 연결 실패/에러 발생 → 서버 한계 도달 가능성                        ║');
  }
  if (rt['p(95)'] && rt['p(95)'] > 1000) {
    lines.push('║    ⚠ p95 응답시간 1초 초과 → 서버 부하 높음                             ║');
  }
  if (checksFail === 0 && connFailed === 0 && sErrors === 0 && joinFail === 0) {
    lines.push('║                                                                       ║');
    lines.push(`║    ✓ ${MAX_VUS}명 전체 플로우 안정적 처리                                  ║`);
  }

  lines.push('║                                                                       ║');
  lines.push('╚═══════════════════════════════════════════════════════════════════════╝');
  lines.push('');

  return {
    stdout: lines.join('\n'),
    'realtime-stress-result.json': JSON.stringify(data, null, 2),
  };
}
