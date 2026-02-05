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
// 시작 OPTION_ID부터 연속 옵션 개수 지정. 예: OPTION_ID=1, OPTION_COUNT=3 => 1,2,3
const OPTION_COUNT = __ENV.OPTION_COUNT ? parseInt(__ENV.OPTION_COUNT) : 1;
const EFFECTIVE_OPTION_COUNT = Number.isFinite(OPTION_COUNT) && OPTION_COUNT > 0 ? OPTION_COUNT : 1;
const OPTION_IDS = Array.from({ length: EFFECTIVE_OPTION_COUNT }, (_, i) => OPTION_ID + i);
const TOTAL_SEATS = __ENV.TOTAL_SEATS ? parseInt(__ENV.TOTAL_SEATS) : 98;
const ALL_SEATS = Array.from({ length: TOTAL_SEATS }, (_, i) => i + 1);

// 옵션당 200명 기준 동시 접속 수 (기본: 옵션 수 * 200)
const DEFAULT_MAX_VUS = 200 * OPTION_IDS.length;
// 필요 시 MAX_VUS override 가능
const MAX_VUS = __ENV.MAX_VUS ? parseInt(__ENV.MAX_VUS) : DEFAULT_MAX_VUS;
const LOGIN_FAIL_DELAY_SEC = __ENV.LOGIN_FAIL_DELAY_SEC ? parseFloat(__ENV.LOGIN_FAIL_DELAY_SEC) : 2;
const QUEUE_FAIL_DELAY_SEC = __ENV.QUEUE_FAIL_DELAY_SEC ? parseFloat(__ENV.QUEUE_FAIL_DELAY_SEC) : 2;
const TOKEN_FAIL_DELAY_SEC = __ENV.TOKEN_FAIL_DELAY_SEC ? parseFloat(__ENV.TOKEN_FAIL_DELAY_SEC) : 3;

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

function chooseOptionId(vu) {
  const idx = (vu - 1) % OPTION_IDS.length;
  return OPTION_IDS[idx];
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
    timeout: '20s',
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

function joinQueue(userId, optionId, accessToken, apiBase) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (HOST_HEADER) headers.Host = HOST_HEADER;

  const res = http.post(
    `${apiBase}/api/queue/in`,
    JSON.stringify({ performanceId: PERFORMANCE_ID, optionId }),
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

function waitQueueToken(userId, optionId, accessToken, startTs, apiBase) {
  const headers = { Accept: 'text/event-stream' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (HOST_HEADER) headers.Host = HOST_HEADER;

  const res = http.get(
    `${apiBase}/api/queue/status?performanceId=${PERFORMANCE_ID}&optionId=${optionId}`,
    {
      headers,
      timeout: '120s',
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

function seatSelection(userId, optionId, queueToken) {
  if (!queueToken) return;

  concurrentUsers.add(1);
  peakVUs.add(__VU);

  const baseUrl = chooseBaseUrl(userId);
  baseChoice.add(1, { base: baseUrl });

  const serverId = Math.floor(Math.random() * 1000);
  const sessionId = randomString(8);
  const encodedToken = encodeURIComponent(queueToken);
  const url = `${baseUrl}/${serverId}/${sessionId}/websocket?performanceId=${PERFORMANCE_ID}&optionId=${optionId}&queueToken=${encodedToken}&userId=${userId}`;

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
          destination: `/topic/seats.${PERFORMANCE_ID}.${optionId}`,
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
        optionId,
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
        optionId,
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
          optionId,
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
  const optionId = chooseOptionId(__VU);
  const apiBase = chooseApiBase(userId);

  // 로그인
  const accessToken = login(userId, apiBase);
  if (!accessToken) {
    sleep(LOGIN_FAIL_DELAY_SEC);
    return;
  }

  // 대기열 입장
  const queued = joinQueue(userId, optionId, accessToken, apiBase);
  if (!queued) {
    sleep(QUEUE_FAIL_DELAY_SEC);
    return;
  }

  const queueStart = Date.now();
  const queueToken = waitQueueToken(userId, optionId, accessToken, queueStart, apiBase);

  if (!queueToken) {
    // test-seats-token.html과 동일하게 유효 토큰이 없으면 소켓 연결을 시도하지 않음
    sleep(TOKEN_FAIL_DELAY_SEC);
    return;
  }

  seatSelection(userId, optionId, queueToken);
}

// ==================== 결과 요약 ====================
export function handleSummary(data) {
  const metrics = (data && data.metrics) ? data.metrics : {};
  const lines = [];

  const asNumber = (v, fallback = 0) => (typeof v === 'number' && isFinite(v) ? v : fallback);
  const formatMs = (v) => (typeof v === 'number' && isFinite(v) ? `${v.toFixed(1)}ms` : 'N/A');
  const formatSec = (v) => (typeof v === 'number' && isFinite(v) ? `${(v / 1000).toFixed(1)}s` : 'N/A');
  const formatPercent = (v) => (typeof v === 'number' && isFinite(v) ? `${(v * 100).toFixed(1)}%` : 'N/A');

  const get = (name) => {
    const metric = metrics[name];
    return (metric && metric.values) ? metric.values : {};
  };

  const loginOk = asNumber(get('login_success').count);
  const loginFail = asNumber(get('login_failed').count);
  const loginT = get('login_time_ms');

  const joined = asNumber(get('queue_joined').count);
  const joinFail = asNumber(get('queue_join_failed').count);
  const issued = asNumber(get('token_issued').count);
  const tFailed = asNumber(get('token_failed').count);
  const q2t = get('queue_to_token_ms');

  const requests = asNumber(get('seat_requests').count);
  const secured = asNumber(get('seat_secured').count);
  const denied = asNumber(get('seat_denied').count);
  const released = asNumber(get('seat_released').count);
  const changeMind = asNumber(get('seat_change_mind').count);
  const sr = get('seat_secure_rate').rate;
  const rt = get('seat_response_ms');

  const sameSeat = asNumber(get('race_same_seat').count);
  const won = asNumber(get('race_won').count);
  const lost = asNumber(get('race_lost').count);
  const rr = get('race_win_rate').rate;

  const connFailed = asNumber(get('ws_connect_failed').count);
  const sErrors = asNumber(get('stomp_errors').count);
  const sessions = asNumber(get('total_sessions').count);
  const wsConnMetric = metrics.ws_connecting;
  const wsConn = (wsConnMetric && wsConnMetric.values) ? wsConnMetric.values : {};
  const wsSessionsMetric = metrics.ws_sessions;
  const wsSessions = (wsSessionsMetric && wsSessionsMetric.values) ? wsSessionsMetric.values : {};

  const checksMetric = metrics.checks;
  const checksValues = (checksMetric && checksMetric.values) ? checksMetric.values : {};
  const checksOk = asNumber(checksValues.passes);
  const checksFail = asNumber(checksValues.fails);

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
  baseDist.sort((a, b) => b.count - a.count);

  lines.push('');
  lines.push('=== Realtime Stress Test Summary ===');
  lines.push(`flow: login -> queue -> token -> realtime seat`);
  lines.push(`target vus: ${MAX_VUS} | ws endpoints: ${WS_BASE_URLS.length}`);
  lines.push(`options: ${OPTION_IDS.join(',')} (count=${OPTION_IDS.length})`);
  lines.push('');
  lines.push('[login]');
  lines.push(`- success: ${loginOk}`);
  lines.push(`- failed: ${loginFail}`);
  lines.push(`- response avg: ${formatMs(loginT.avg)}`);
  lines.push('');
  lines.push('[queue -> token]');
  lines.push(`- queue joined: ${joined}`);
  lines.push(`- queue join failed: ${joinFail}`);
  lines.push(`- token issued: ${issued}`);
  lines.push(`- token failed: ${tFailed}`);
  lines.push(`- queue->token avg: ${formatSec(q2t.avg)}`);
  lines.push(`- queue->token p95: ${formatSec(q2t['p(95)'])}`);
  lines.push('');
  lines.push('[endpoint distribution]');
  baseDist.forEach(({ base, count }) => {
    lines.push(`- ${base}: ${count}`);
  });
  lines.push('');
  lines.push('[seat lock]');
  lines.push(`- lock requests: ${requests}`);
  lines.push(`- lock success: ${secured}`);
  lines.push(`- lock failed: ${denied}`);
  lines.push(`- released seats: ${released}`);
  lines.push(`- change mind: ${changeMind}`);
  lines.push(`- secure rate: ${formatPercent(sr)}`);
  lines.push('');
  lines.push('[race]');
  lines.push(`- same seat race: ${sameSeat}`);
  lines.push(`- race win: ${won}`);
  lines.push(`- race lose: ${lost}`);
  lines.push(`- race win rate: ${formatPercent(rr)}`);
  lines.push('');
  lines.push('[latency]');
  lines.push(`- seat response avg: ${formatMs(rt.avg)}`);
  lines.push(`- seat response p50: ${formatMs(rt.med)}`);
  lines.push(`- seat response p95: ${formatMs(rt['p(95)'])}`);
  lines.push(`- seat response max: ${formatMs(rt.max)}`);
  lines.push(`- ws connect avg: ${formatMs(wsConn.avg)}`);
  lines.push(`- ws connect p95: ${formatMs(wsConn['p(95)'])}`);
  lines.push('');
  lines.push('[stability]');
  lines.push(`- total session attempts: ${sessions}`);
  lines.push(`- total ws sessions: ${asNumber(wsSessions.count)}`);
  lines.push(`- check passed: ${checksOk}`);
  lines.push(`- check failed: ${checksFail}`);
  lines.push(`- ws runtime errors: ${connFailed}`);
  lines.push(`- stomp errors: ${sErrors}`);
  lines.push('');

  const warnings = [];
  if (checksFail > 0 || connFailed > 0 || sErrors > 0) {
    warnings.push('connection failures/errors detected (possible server capacity issue)');
  }
  if (asNumber(rt['p(95)']) > 1000) {
    warnings.push('seat response p95 is over 1s (high server load)');
  }
  if (warnings.length === 0 && joinFail === 0) {
    lines.push(`[health] OK (${MAX_VUS} users flow handled stably)`);
  } else {
    lines.push('[health] WARN');
    warnings.forEach((w) => lines.push(`- ${w}`));
    if (joinFail > 0) lines.push('- queue join failures exist');
  }

  lines.push('');

  return {
    stdout: lines.join('\n'),
    'realtime-stress-result.json': JSON.stringify(data, null, 2),
  };
}
