import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Counter, Trend, Rate, Gauge } from 'k6/metrics';

// ==================== 설정 ====================
const BASE_URL = 'ws://localhost:8087/ws';
const PERFORMANCE_ID = 1;
const OPTION_ID = 1;
const TOTAL_SEATS = 98;
const ALL_SEATS = Array.from({ length: TOTAL_SEATS }, (_, i) => i + 1);

// ==================== 커스텀 메트릭 ====================
const seatRequests = new Counter('seat_requests');
const seatSecured = new Counter('seat_secured');
const seatDenied = new Counter('seat_denied');
const seatReleased = new Counter('seat_released');
const seatChangeMind = new Counter('seat_change_mind');
const secureRate = new Rate('seat_secure_rate');
const responseTime = new Trend('response_time_ms');
const concurrentUsers = new Counter('total_sessions');

// Race Condition 추적
const raceSameSeat = new Counter('race_same_seat');       // 같은 좌석 경쟁 시도
const raceWon = new Counter('race_won');                   // 경쟁에서 이김
const raceLost = new Counter('race_lost');                 // 경쟁에서 짐
const raceRate = new Rate('race_win_rate');                 // 경쟁 승률

// 서버 한계 추적
const wsConnectFailed = new Counter('ws_connect_failed');
const stompErrors = new Counter('stomp_errors');
const peakVUs = new Gauge('peak_vus');

// ==================== 시나리오 ====================
// 환경변수로 최대 VU 수 조절 가능: k6 run -e MAX_VUS=500 full-seat-stress-test.js
const MAX_VUS = __ENV.MAX_VUS ? parseInt(__ENV.MAX_VUS) : 200;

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
    'response_time_ms': ['p(95)<3000'],
    'ws_connect_failed': ['count<100'],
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

// 랜덤 좌석 선택
function pickRandomSeats(count, unavailable) {
  const available = ALL_SEATS.filter((id) => !unavailable.has(id));
  for (let i = available.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [available[i], available[j]] = [available[j], available[i]];
  }
  return available.slice(0, Math.min(count, available.length));
}

// ==================== 메인 ====================
export default function () {
  const userId = __VU;
  concurrentUsers.add(1);
  peakVUs.add(__VU);

  const serverId = Math.floor(Math.random() * 1000);
  const sessionId = randomString(8);
  const url = `${BASE_URL}/${serverId}/${sessionId}/websocket?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}&userId=${userId}`;

  const res = ws.connect(url, {}, function (socket) {
    let subId = 0;
    let stompConnected = false;
    const occupied = new Set();
    const sold = new Set();
    const myLocked = new Set();
    let lockSentTime = 0;
    let lockTargets = [];  // 현재 Lock 시도 중인 좌석
    let actionCount = 0;
    const MAX_ACTIONS = 6;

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

      if (frame.command === 'ERROR') {
        stompErrors.add(1);
        return;
      }

      if (frame.command !== 'MESSAGE') return;

      let msg;
      try { msg = JSON.parse(frame.body); } catch (e) { return; }

      // 실시간 상태 반영
      if (msg.type === 'SEAT_LOCKED' && msg.seatIds) {
        msg.seatIds.forEach((id) => occupied.add(id));
      }
      if (msg.type === 'SEAT_RELEASED' && msg.seatIds) {
        msg.seatIds.forEach((id) => occupied.delete(id));
      }
      if (msg.type === 'SEAT_EXPIRED' && msg.seatIds) {
        msg.seatIds.forEach((id) => { occupied.delete(id); myLocked.delete(id); });
      }

      // === 초기 상태 ===
      if (msg.type === 'INITIAL_STATE') {
        if (msg.occupiedSeats) msg.occupiedSeats.forEach((id) => occupied.add(id));
        if (msg.soldSeats) msg.soldSeats.forEach((id) => sold.add(id));
        if (msg.myLockedSeats) msg.myLockedSeats.forEach((id) => myLocked.add(id));

        sleep(0.5 + Math.random() * 1.5);
        doLock(socket);
      }

      // === 선점 확보 ===
      if (msg.type === 'LOCK_SUCCESS') {
        responseTime.add(Date.now() - lockSentTime);
        seatSecured.add(1);
        secureRate.add(true);

        // Race condition 추적: 내가 시도한 좌석이 이미 occupied였는지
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

      // === 선점 거절 ===
      if (msg.type === 'LOCK_FAILED') {
        responseTime.add(Date.now() - lockSentTime);
        seatDenied.add(1);
        secureRate.add(false);

        // Race condition: 경쟁에서 진 경우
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
        // 빈 좌석 없음 → 이미 점유된 좌석에 도전 (race condition 유발)
        const contestable = [...occupied].filter((id) => !myLocked.has(id) && !sold.has(id));
        if (contestable.length > 0) {
          const idx = Math.floor(Math.random() * contestable.length);
          targets = [contestable[idx]];
          raceSameSeat.add(1);
        } else {
          return;
        }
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
      const releaseTargets = Math.random() < 0.5
        ? lockedArr
        : lockedArr.slice(0, Math.ceil(lockedArr.length / 2));

      sockjsSend(sock, createStompFrame('SEND', {
        'destination': '/app/seats/release',
        'content-type': 'application/json',
      }, JSON.stringify({
        performanceId: PERFORMANCE_ID,
        optionId: OPTION_ID,
        seatIds: releaseTargets,
      })));
      releaseTargets.forEach((id) => myLocked.delete(id));
      seatReleased.add(releaseTargets.length);
    }

    socket.on('error', () => {
      wsConnectFailed.add(1);
    });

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
    }, 30000);
  });

  check(res, { 'WebSocket 연결 성공': (r) => r && r.status === 101 });
}

// ==================== 결과 요약 ====================
export function handleSummary(data) {
  const lines = [];
  const get = (name) => data.metrics[name]?.values || {};

  const requests = get('seat_requests').count || 0;
  const secured = get('seat_secured').count || 0;
  const denied = get('seat_denied').count || 0;
  const released = get('seat_released').count || 0;
  const changeMind = get('seat_change_mind').count || 0;
  const sessions = get('total_sessions').count || 0;

  const sameSeat = get('race_same_seat').count || 0;
  const won = get('race_won').count || 0;
  const lost = get('race_lost').count || 0;
  const rr = get('race_win_rate').rate;

  const connFailed = get('ws_connect_failed').count || 0;
  const sErrors = get('stomp_errors').count || 0;

  const sr = get('seat_secure_rate').rate;
  const rt = get('response_time_ms');
  const wsConn = data.metrics['ws_connecting']?.values || {};
  const wsSessions = data.metrics['ws_sessions']?.values || {};

  const checksOk = data.metrics['checks']?.values?.passes || 0;
  const checksFail = data.metrics['checks']?.values?.fails || 0;

  lines.push('');
  lines.push('╔═══════════════════════════════════════════════════════════════════════╗');
  lines.push(`║          실시간 좌석 예매 부하 테스트 결과 (98석 / ${MAX_VUS}명)              ║`);
  lines.push('╠═══════════════════════════════════════════════════════════════════════╣');
  lines.push('║                                                                       ║');
  lines.push('║  [ 예매 현황 ]                                                        ║');
  lines.push(`║    선점 요청:         ${String(requests).padStart(6)}회                                    ║`);
  lines.push(`║    선점 확보:         ${String(secured).padStart(6)}회                                    ║`);
  lines.push(`║    선점 거절:         ${String(denied).padStart(6)}회                                    ║`);
  lines.push(`║    좌석 해제:         ${String(released).padStart(6)}건                                    ║`);
  lines.push(`║    변심:              ${String(changeMind).padStart(6)}회                                    ║`);
  lines.push(`║    좌석 확보율:       ${sr !== undefined ? (sr * 100).toFixed(1) + '%' : 'N/A'}                                          ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 좌석 경쟁 (Race Condition) ]                                        ║');
  lines.push(`║    동일 좌석 경쟁:    ${String(sameSeat).padStart(6)}회  (빈 좌석 없어서 점유석 도전)       ║`);
  lines.push(`║    경쟁 승리:         ${String(won).padStart(6)}회                                    ║`);
  lines.push(`║    경쟁 패배:         ${String(lost).padStart(6)}회                                    ║`);
  lines.push(`║    경쟁 승률:         ${rr !== undefined ? (rr * 100).toFixed(1) + '%' : 'N/A'}                                          ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 서버 응답 성능 ]                                                     ║');
  lines.push(`║    응답시간 avg:      ${rt.avg ? rt.avg.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    응답시간 p50:      ${rt.med ? rt.med.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    응답시간 p95:      ${rt['p(95)'] ? rt['p(95)'].toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    응답시간 max:      ${rt.max ? rt.max.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    WS 연결시간 avg:   ${wsConn.avg ? wsConn.avg.toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push(`║    WS 연결시간 p95:   ${wsConn['p(95)'] ? wsConn['p(95)'].toFixed(1) + 'ms' : 'N/A'}                                         ║`);
  lines.push('║                                                                       ║');
  lines.push('║  [ 서버 안정성 ]                                                       ║');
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
  if (checksFail === 0 && connFailed === 0 && sErrors === 0) {
    lines.push('║                                                                       ║');
    lines.push(`║    ✓ ${MAX_VUS}명 동시접속 안정적 처리                                      ║`);
  }

  lines.push('║                                                                       ║');
  lines.push('╚═══════════════════════════════════════════════════════════════════════╝');
  lines.push('');

  return {
    'stdout': lines.join('\n'),
    'full-seat-stress-result.json': JSON.stringify(data, null, 2),
  };
}
