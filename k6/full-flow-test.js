import ws from 'k6/ws';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend, Rate, Gauge } from 'k6/metrics';

// ==================== 설정 ====================
const QUEUE_URL = 'http://localhost:8085';   // Queue 서버
const WS_BASE = 'ws://localhost:8087/ws';    // RealTime 서버
const PERFORMANCE_ID = 1;
const OPTION_ID = 1;
const TOTAL_SEATS = 98;
const ALL_SEATS = Array.from({ length: TOTAL_SEATS }, (_, i) => i + 1);

const MAX_VUS = __ENV.MAX_VUS ? parseInt(__ENV.MAX_VUS) : 100;

// ==================== 메트릭 ====================
// 대기열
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
const secureRate = new Rate('seat_secure_rate');
const responseTime = new Trend('seat_response_ms');

// Race Condition
const raceSameSeat = new Counter('race_same_seat');
const raceLost = new Counter('race_lost');

// 서버 안정성
const wsConnectFailed = new Counter('ws_connect_failed');
const totalSessions = new Counter('total_sessions');

// ==================== 시나리오 ====================
export const options = {
  scenarios: {
    full_flow: {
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
    'seat_response_ms': ['p(95)<3000'],
  },
};

// ==================== SockJS/STOMP 헬퍼 ====================
function randomString(length) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function sockjsSend(socket, data) {
  socket.send(JSON.stringify([data]));
}

function createStompFrame(command, headers = {}, body = '') {
  let frame = command + '\n';
  for (const [key, value] of Object.entries(headers)) {
    frame += `${key}:${value}\n`;
  }
  frame += '\n' + body + '\0';
  return frame;
}

function parseStompFrame(data) {
  let content = data;
  if (data.startsWith('a[')) {
    try {
      const arr = JSON.parse(data.substring(1));
      content = arr[0] || '';
    } catch (e) { content = data; }
  }
  const nullIndex = content.indexOf('\0');
  const frameContent = nullIndex !== -1 ? content.substring(0, nullIndex) : content;
  const lines = frameContent.split('\n');
  const command = lines[0];
  const headers = {};
  let bodyStartIndex = 1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '') { bodyStartIndex = i + 1; break; }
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

// ==================== 1단계: 대기열 진입 & 토큰 발급 ====================
function joinQueueAndGetToken(userId) {
  const queueStart = Date.now();

  // 1. 대기열 등록
  const joinRes = http.post(
    `${QUEUE_URL}/api/queue/in`,
    JSON.stringify({ performanceId: PERFORMANCE_ID, optionId: OPTION_ID }),
    {
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': userId.toString(),
      },
      timeout: '10s',
    }
  );

  if (joinRes.status !== 200) {
    queueJoinFailed.add(1);
    console.log(`[VU ${__VU}] 대기열 등록 실패: ${joinRes.status}`);
    return null;
  }
  queueJoined.add(1);

  // 2. SSE로 토큰 발급 대기
  // k6 http는 SSE 스트리밍을 직접 지원하지 않으므로 timeout으로 처리
  // 스케줄러가 1초마다 발급하므로 보통 3~6초 내에 ISSUED 수신
  const sseRes = http.get(
    `${QUEUE_URL}/api/queue/status?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}`,
    {
      headers: {
        'X-User-Id': userId.toString(),
        'Accept': 'text/event-stream',
      },
      timeout: '15s',
    }
  );

  // SSE 응답에서 queueToken 파싱
  const body = sseRes.body || '';
  const tokenMatch = body.match(/"queueToken"\s*:\s*"([^"]+)"/);
  const statusMatch = body.match(/"status"\s*:\s*"ISSUED"/);

  if (tokenMatch && statusMatch) {
    const queueToken = tokenMatch[1];
    queueToTokenTime.add(Date.now() - queueStart);
    tokenIssued.add(1);
    console.log(`[VU ${__VU}] 토큰 발급 완료: ${queueToken.substring(0, 8)}...`);
    return queueToken;
  }

  // SSE timeout - 응답이 잘려서 토큰을 못 읽은 경우
  // data: 라인별로 재시도 파싱
  const lines = body.split('\n');
  for (const line of lines) {
    if (line.startsWith('data:')) {
      try {
        const data = JSON.parse(line.substring(5).trim());
        if (data.status === 'ISSUED' && data.queueToken) {
          queueToTokenTime.add(Date.now() - queueStart);
          tokenIssued.add(1);
          console.log(`[VU ${__VU}] 토큰 발급 완료 (재파싱): ${data.queueToken.substring(0, 8)}...`);
          return data.queueToken;
        }
      } catch (e) {}
    }
  }

  tokenFailed.add(1);
  console.log(`[VU ${__VU}] 토큰 발급 실패 (SSE 파싱 실패)`);
  return null;
}

// ==================== 2단계: WebSocket 좌석 선택 ====================
function seatSelection(userId, queueToken) {
  totalSessions.add(1);

  const serverId = Math.floor(Math.random() * 1000);
  const sessionId = randomString(8);
  const url = `${WS_BASE}/${serverId}/${sessionId}/websocket?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}&queueToken=${queueToken}`;

  const res = ws.connect(url, {}, function (socket) {
    let subId = 0;
    let stompConnected = false;
    const occupied = new Set();
    const sold = new Set();
    const myLocked = new Set();
    let lockSentTime = 0;
    let lockTargets = [];
    let actionCount = 0;
    const MAX_ACTIONS = 4;

    socket.on('open', () => {});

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
          'id': `sub-${subId++}`, 'destination': '/user/queue/seats',
        }));
        sockjsSend(socket, createStompFrame('SUBSCRIBE', {
          'id': `sub-${subId++}`,
          'destination': `/topic/seats.${PERFORMANCE_ID}.${OPTION_ID}`,
        }));
        sockjsSend(socket, createStompFrame('SEND', {
          'destination': '/app/seats/init',
          'content-type': 'application/json',
        }, '{}'));
      }

      if (frame.command !== 'MESSAGE') return;

      let msg;
      try { msg = JSON.parse(frame.body); } catch (e) { return; }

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
        if (msg.seatIds) msg.seatIds.forEach((id) => myLocked.add(id));
        actionCount++;

        if (actionCount < MAX_ACTIONS && Math.random() < 0.5) {
          sleep(1 + Math.random() * 2);
          doRelease(socket);
          sleep(0.5 + Math.random());
          doLock(socket);
        }
      }

      if (msg.type === 'LOCK_FAILED') {
        responseTime.add(Date.now() - lockSentTime);
        seatDenied.add(1);
        secureRate.add(false);
        raceLost.add(1);
        actionCount++;
        if (actionCount < MAX_ACTIONS) {
          sleep(0.3 + Math.random() * 0.7);
          doLock(socket);
        }
      }

      if (msg.type === 'TOKEN_EXPIRED') {
        console.log(`[VU ${__VU}] 토큰 만료`);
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
        } else return;
      }

      lockTargets = targets;
      seatRequests.add(1);
      lockSentTime = Date.now();
      sockjsSend(sock, createStompFrame('SEND', {
        'destination': '/app/seats/lock',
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
      sockjsSend(sock, createStompFrame('SEND', {
        'destination': '/app/seats/release',
        'content-type': 'application/json',
      }, JSON.stringify({
        performanceId: PERFORMANCE_ID,
        optionId: OPTION_ID,
        seatIds: lockedArr,
      })));
      lockedArr.forEach((id) => myLocked.delete(id));
      seatReleased.add(lockedArr.length);
    }

    socket.on('error', () => { wsConnectFailed.add(1); });

    socket.setTimeout(function () {
      if (myLocked.size > 0) {
        sockjsSend(socket, createStompFrame('SEND', {
          'destination': '/app/seats/release',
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
    }, 25000);
  });

  check(res, { 'WebSocket 연결 성공': (r) => r && r.status === 101 });
}

// ==================== 메인: 전체 플로우 ====================
export default function () {
  const userId = __VU;

  // 1단계: 대기열 → 토큰 발급
  const queueToken = joinQueueAndGetToken(userId);

  if (!queueToken) {
    console.log(`[VU ${__VU}] 토큰 없이 테스트 모드로 진행`);
    // 토큰 없이도 RealTime 서버는 테스트 모드로 연결 허용
    seatSelection(userId, '');
    return;
  }

  // 2단계: 토큰으로 좌석 선택
  seatSelection(userId, queueToken);
}

// ==================== 결과 요약 ====================
export function handleSummary(data) {
  const lines = [];
  const get = (name) => data.metrics[name]?.values || {};

  const joined = get('queue_joined').count || 0;
  const joinFail = get('queue_join_failed').count || 0;
  const issued = get('token_issued').count || 0;
  const tFailed = get('token_failed').count || 0;
  const q2t = get('queue_to_token_ms');

  const requests = get('seat_requests').count || 0;
  const secured = get('seat_secured').count || 0;
  const denied = get('seat_denied').count || 0;
  const released = get('seat_released').count || 0;
  const sr = get('seat_secure_rate').rate;
  const rt = get('seat_response_ms');

  const sameSeat = get('race_same_seat').count || 0;
  const lost = get('race_lost').count || 0;

  const connFailed = get('ws_connect_failed').count || 0;
  const sessions = get('total_sessions').count || 0;
  const wsConn = data.metrics['ws_connecting']?.values || {};

  const checksOk = data.metrics['checks']?.values?.passes || 0;
  const checksFail = data.metrics['checks']?.values?.fails || 0;

  lines.push('');
  lines.push('╔═══════════════════════════════════════════════════════════════════════════╗');
  lines.push(`║         전체 플로우 부하 테스트 (대기열 → 토큰 → 좌석) / ${MAX_VUS}명          ║`);
  lines.push('╠═══════════════════════════════════════════════════════════════════════════╣');
  lines.push('║                                                                           ║');
  lines.push('║  [ 1단계: 대기열 → 토큰 발급 ]                                              ║');
  lines.push(`║    대기열 등록 성공:    ${String(joined).padStart(6)}회                                      ║`);
  lines.push(`║    대기열 등록 실패:    ${String(joinFail).padStart(6)}회                                      ║`);
  lines.push(`║    토큰 발급 성공:      ${String(issued).padStart(6)}회                                      ║`);
  lines.push(`║    토큰 발급 실패:      ${String(tFailed).padStart(6)}회                                      ║`);
  lines.push(`║    대기→발급 시간 avg:  ${q2t.avg ? (q2t.avg / 1000).toFixed(1) + 's' : 'N/A'}                                         ║`);
  lines.push(`║    대기→발급 시간 p95:  ${q2t['p(95)'] ? (q2t['p(95)'] / 1000).toFixed(1) + 's' : 'N/A'}                                         ║`);
  lines.push('║                                                                           ║');
  lines.push('║  [ 2단계: 좌석 선점 ]                                                      ║');
  lines.push(`║    선점 요청:           ${String(requests).padStart(6)}회                                      ║`);
  lines.push(`║    선점 확보:           ${String(secured).padStart(6)}회                                      ║`);
  lines.push(`║    선점 거절:           ${String(denied).padStart(6)}회                                      ║`);
  lines.push(`║    좌석 해제:           ${String(released).padStart(6)}건                                      ║`);
  lines.push(`║    좌석 확보율:         ${sr !== undefined ? (sr * 100).toFixed(1) + '%' : 'N/A'}                                            ║`);
  lines.push('║                                                                           ║');
  lines.push('║  [ 좌석 경쟁 (Race Condition) ]                                             ║');
  lines.push(`║    동일 좌석 경쟁:      ${String(sameSeat).padStart(6)}회                                      ║`);
  lines.push(`║    경쟁 패배:           ${String(lost).padStart(6)}회                                      ║`);
  lines.push('║                                                                           ║');
  lines.push('║  [ 서버 응답 성능 ]                                                         ║');
  lines.push(`║    좌석 응답 avg:       ${rt.avg ? rt.avg.toFixed(1) + 'ms' : 'N/A'}                                           ║`);
  lines.push(`║    좌석 응답 p50:       ${rt.med ? rt.med.toFixed(1) + 'ms' : 'N/A'}                                           ║`);
  lines.push(`║    좌석 응답 p95:       ${rt['p(95)'] ? rt['p(95)'].toFixed(1) + 'ms' : 'N/A'}                                           ║`);
  lines.push(`║    좌석 응답 max:       ${rt.max ? rt.max.toFixed(1) + 'ms' : 'N/A'}                                           ║`);
  lines.push(`║    WS 연결시간 avg:     ${wsConn.avg ? wsConn.avg.toFixed(1) + 'ms' : 'N/A'}                                           ║`);
  lines.push('║                                                                           ║');
  lines.push('║  [ 서버 안정성 ]                                                            ║');
  lines.push(`║    총 세션:             ${String(sessions).padStart(6)}개                                      ║`);
  lines.push(`║    WS 연결 성공:        ${String(checksOk).padStart(6)}회                                      ║`);
  lines.push(`║    WS 연결 실패:        ${String(checksFail).padStart(6)}회                                      ║`);
  lines.push(`║    WS 에러:             ${String(connFailed).padStart(6)}회                                      ║`);

  if (checksFail > 0 || connFailed > 0) {
    lines.push('║                                                                           ║');
    lines.push('║    ⚠ 연결 실패 발생 → 서버 한계 도달 가능성                                  ║');
  }
  if (checksFail === 0 && connFailed === 0 && joinFail === 0) {
    lines.push('║                                                                           ║');
    lines.push(`║    ✓ ${MAX_VUS}명 전체 플로우 안정적 처리                                        ║`);
  }

  lines.push('║                                                                           ║');
  lines.push('╚═══════════════════════════════════════════════════════════════════════════╝');
  lines.push('');

  return {
    'stdout': lines.join('\n'),
    'full-flow-result.json': JSON.stringify(data, null, 2),
  };
}
