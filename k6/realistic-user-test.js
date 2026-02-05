import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Counter, Trend, Rate } from 'k6/metrics';

// ==================== 설정 ====================
const BASE_URL = 'ws://localhost:8087/ws';
const PERFORMANCE_ID = 1;
const OPTION_ID = 1;
const TOTAL_SEATS = 92;       // test-seats-dev 기준 (VIP 20 + R 36 + S 42 = 98이지만 실제 좌석 수에 맞춰 조정)
const MAX_SEATS_PER_USER = 4; // 1인 최대 4매

// ==================== 커스텀 메트릭 ====================
const lockAttempts = new Counter('lock_attempts');
const lockSuccess = new Counter('lock_success');
const lockFailed = new Counter('lock_failed');
const releaseCount = new Counter('release_count');
const lockSuccessRate = new Rate('lock_success_rate');
const lockLatency = new Trend('lock_latency_ms');
const initLatency = new Trend('init_latency_ms');
const fullFlowDuration = new Trend('full_flow_duration_ms');

// ==================== 시나리오 ====================
export const options = {
  scenarios: {
    // 실제 사용자처럼 행동: 접속 → 좌석 구경 → 선택 → 변심 → 다시 선택
    realistic_users: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 20 },   // 서서히 20명
        { duration: '30s', target: 50 },   // 50명까지 증가
        { duration: '30s', target: 100 },  // 100명까지 증가
        { duration: '20s', target: 100 },  // 100명 유지
        { duration: '10s', target: 0 },    // 서서히 퇴장
      ],
    },
  },
  thresholds: {
    'lock_latency_ms': ['p(95)<1000'],
    'init_latency_ms': ['p(95)<500'],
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
    const colonIndex = lines[i].indexOf(':');
    if (colonIndex !== -1) {
      headers[lines[i].substring(0, colonIndex)] = lines[i].substring(colonIndex + 1);
    }
  }

  const body = lines.slice(bodyStartIndex).join('\n');
  return { command, headers, body };
}

// 랜덤 좌석 선택 (사용 불가 좌석 제외)
function pickRandomSeats(count, occupied, sold, myLocked) {
  const unavailable = new Set([...occupied, ...sold, ...myLocked]);
  const available = [];
  for (let i = 1; i <= TOTAL_SEATS; i++) {
    if (!unavailable.has(i)) {
      available.push(i);
    }
  }

  // 셔플 후 count개 선택
  for (let i = available.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [available[i], available[j]] = [available[j], available[i]];
  }

  return available.slice(0, Math.min(count, available.length));
}

// ==================== 메인: 실제 사용자 시뮬레이션 ====================
export default function () {
  const userId = __VU;
  const flowStart = Date.now();

  const serverId = Math.floor(Math.random() * 1000);
  const sessionId = randomString(8);
  const url = `${BASE_URL}/${serverId}/${sessionId}/websocket?performanceId=${PERFORMANCE_ID}&optionId=${OPTION_ID}&userId=${userId}`;

  const res = ws.connect(url, {}, function (socket) {
    let subId = 0;
    let stompConnected = false;
    let currentOccupied = new Set();
    let currentSold = new Set();
    let myLocked = new Set();
    let lockSentTime = 0;
    let initSentTime = 0;
    let phase = 'connecting';  // connecting → init → browsing → selecting → done

    socket.on('open', () => {});

    socket.on('message', (data) => {
      if (data === 'o') {
        sockjsSend(socket, createStompFrame('CONNECT', {
          'accept-version': '1.2',
          'heart-beat': '10000,10000',
        }));
        return;
      }

      if (data === 'h') return;
      if (data.startsWith('c[')) return;

      if (!data.startsWith('a[')) return;

      const frame = parseStompFrame(data);

      if (frame.command === 'CONNECTED') {
        stompConnected = true;

        sockjsSend(socket, createStompFrame('SUBSCRIBE', {
          'id': `sub-${subId++}`,
          'destination': `/user/queue/seats`,
        }));
        sockjsSend(socket, createStompFrame('SUBSCRIBE', {
          'id': `sub-${subId++}`,
          'destination': `/topic/seats.${PERFORMANCE_ID}.${OPTION_ID}`,
        }));

        initSentTime = Date.now();
        sockjsSend(socket, createStompFrame('SEND', {
          'destination': '/app/seats/init',
          'content-type': 'application/json',
        }, '{}'));
        phase = 'init';
      }

      if (frame.command === 'MESSAGE') {
        let msg;
        try {
          msg = JSON.parse(frame.body);
        } catch (e) {
          return;
        }

        // 상태 업데이트
        if (msg.type === 'SEAT_LOCKED' && msg.seatIds) {
          msg.seatIds.forEach((id) => currentOccupied.add(id));
        }
        if (msg.type === 'SEAT_RELEASED' && msg.seatIds) {
          msg.seatIds.forEach((id) => currentOccupied.delete(id));
        }
        if (msg.type === 'SEAT_EXPIRED' && msg.seatIds) {
          msg.seatIds.forEach((id) => {
            currentOccupied.delete(id);
            myLocked.delete(id);
          });
        }

        // === Phase: 초기 상태 수신 ===
        if (msg.type === 'INITIAL_STATE' && phase === 'init') {
          initLatency.add(Date.now() - initSentTime);

          if (msg.occupiedSeats) msg.occupiedSeats.forEach((id) => currentOccupied.add(id));
          if (msg.soldSeats) msg.soldSeats.forEach((id) => currentSold.add(id));
          if (msg.myLockedSeats) msg.myLockedSeats.forEach((id) => myLocked.add(id));

          console.log(`[VU ${userId}] 초기: 점유 ${currentOccupied.size}, 판매 ${currentSold.size}`);

          // 실제 사용자: 좌석 둘러보기 (1~3초 대기)
          phase = 'browsing';
          sleep(1 + Math.random() * 2);

          // === Phase: 첫 번째 좌석 선택 ===
          phase = 'selecting';
          const seatsToLock = pickRandomSeats(
            Math.ceil(Math.random() * MAX_SEATS_PER_USER),
            currentOccupied, currentSold, myLocked
          );

          if (seatsToLock.length > 0) {
            lockAttempts.add(1);
            lockSentTime = Date.now();
            sockjsSend(socket, createStompFrame('SEND', {
              'destination': '/app/seats/lock',
              'content-type': 'application/json',
            }, JSON.stringify({
              performanceId: PERFORMANCE_ID,
              optionId: OPTION_ID,
              seatIds: seatsToLock,
            })));
            console.log(`[VU ${userId}] Lock 시도: [${seatsToLock.join(',')}]`);
          }
        }

        // === Lock 결과 처리 ===
        if (msg.type === 'LOCK_SUCCESS') {
          lockLatency.add(Date.now() - lockSentTime);
          lockSuccess.add(1);
          lockSuccessRate.add(true);
          if (msg.seatIds) msg.seatIds.forEach((id) => myLocked.add(id));
          console.log(`[VU ${userId}] ✓ Lock 성공: [${msg.seatIds?.join(',')}]`);

          // 50% 확률로 변심 → Release 후 다른 좌석 선택
          if (Math.random() < 0.5 && myLocked.size > 0) {
            sleep(1 + Math.random() * 2);  // 고민 시간

            const toRelease = [...myLocked].slice(0, Math.ceil(myLocked.size / 2));
            sockjsSend(socket, createStompFrame('SEND', {
              'destination': '/app/seats/release',
              'content-type': 'application/json',
            }, JSON.stringify({
              performanceId: PERFORMANCE_ID,
              optionId: OPTION_ID,
              seatIds: toRelease,
            })));
            toRelease.forEach((id) => myLocked.delete(id));
            releaseCount.add(toRelease.length);
            console.log(`[VU ${userId}] Release(변심): [${toRelease.join(',')}]`);

            // 다른 좌석 재선택
            sleep(0.5 + Math.random());
            const newSeats = pickRandomSeats(
              toRelease.length,
              currentOccupied, currentSold, myLocked
            );
            if (newSeats.length > 0) {
              lockAttempts.add(1);
              lockSentTime = Date.now();
              sockjsSend(socket, createStompFrame('SEND', {
                'destination': '/app/seats/lock',
                'content-type': 'application/json',
              }, JSON.stringify({
                performanceId: PERFORMANCE_ID,
                optionId: OPTION_ID,
                seatIds: newSeats,
              })));
              console.log(`[VU ${userId}] 재선택 Lock: [${newSeats.join(',')}]`);
            }
          } else {
            // 결제 페이지 이동 시뮬레이션
            sleep(2);
            if (myLocked.size > 0) {
              sockjsSend(socket, createStompFrame('SEND', {
                'destination': '/app/seats/going-to-payment',
                'content-type': 'application/json',
              }, JSON.stringify({
                performanceId: PERFORMANCE_ID,
                optionId: OPTION_ID,
              })));
              console.log(`[VU ${userId}] 결제 페이지 이동`);
            }
            phase = 'done';
            fullFlowDuration.add(Date.now() - flowStart);
          }
        }

        if (msg.type === 'LOCK_FAILED') {
          lockLatency.add(Date.now() - lockSentTime);
          lockFailed.add(1);
          lockSuccessRate.add(false);
          console.log(`[VU ${userId}] ✗ Lock 실패: ${msg.reason}`);

          // 실패 시 다른 좌석 재시도
          sleep(0.5 + Math.random());
          const retrySeat = pickRandomSeats(1, currentOccupied, currentSold, myLocked);
          if (retrySeat.length > 0) {
            lockAttempts.add(1);
            lockSentTime = Date.now();
            sockjsSend(socket, createStompFrame('SEND', {
              'destination': '/app/seats/lock',
              'content-type': 'application/json',
            }, JSON.stringify({
              performanceId: PERFORMANCE_ID,
              optionId: OPTION_ID,
              seatIds: retrySeat,
            })));
            console.log(`[VU ${userId}] 재시도 Lock: [${retrySeat.join(',')}]`);
          }
        }

        if (msg.type === 'TOKEN_EXPIRED') {
          console.log(`[VU ${userId}] 토큰 만료 → 퇴장`);
          phase = 'done';
          fullFlowDuration.add(Date.now() - flowStart);
        }
      }
    });

    socket.on('error', (e) => {
      console.log(`[VU ${userId}] 에러: ${e}`);
    });

    socket.setTimeout(function () {
      if (phase !== 'done') {
        fullFlowDuration.add(Date.now() - flowStart);
      }
      if (stompConnected) {
        sockjsSend(socket, createStompFrame('DISCONNECT', {}));
      }
      socket.close();
    }, 25000);
  });

  check(res, { 'WebSocket 연결 성공': (r) => r && r.status === 101 });
}

// ==================== 결과 요약 ====================
export function handleSummary(data) {
  const lines = [];
  lines.push('\n');
  lines.push('╔══════════════════════════════════════════════════════════╗');
  lines.push('║           실제 사용자 시뮬레이션 테스트 결과                ║');
  lines.push('╠══════════════════════════════════════════════════════════╣');

  const get = (name) => data.metrics[name]?.values || {};

  lines.push(`║  Lock 시도:        ${String(get('lock_attempts').count || 0).padStart(6)}회                         ║`);
  lines.push(`║  Lock 성공:        ${String(get('lock_success').count || 0).padStart(6)}회                         ║`);
  lines.push(`║  Lock 실패:        ${String(get('lock_failed').count || 0).padStart(6)}회                         ║`);
  lines.push(`║  Release(변심):    ${String(get('release_count').count || 0).padStart(6)}건                         ║`);
  lines.push('║──────────────────────────────────────────────────────────║');

  const sr = get('lock_success_rate').rate;
  lines.push(`║  Lock 성공률:      ${sr !== undefined ? (sr * 100).toFixed(1) + '%' : 'N/A'}                             ║`);

  const ll = get('lock_latency_ms');
  lines.push(`║  Lock 응답 avg:    ${ll.avg ? ll.avg.toFixed(1) + 'ms' : 'N/A'}                           ║`);
  lines.push(`║  Lock 응답 p95:    ${ll['p(95)'] ? ll['p(95)'].toFixed(1) + 'ms' : 'N/A'}                           ║`);

  const il = get('init_latency_ms');
  lines.push(`║  Init 응답 avg:    ${il.avg ? il.avg.toFixed(1) + 'ms' : 'N/A'}                           ║`);
  lines.push(`║  Init 응답 p95:    ${il['p(95)'] ? il['p(95)'].toFixed(1) + 'ms' : 'N/A'}                           ║`);

  const fl = get('full_flow_duration_ms');
  lines.push(`║  전체 플로우 avg:  ${fl.avg ? (fl.avg / 1000).toFixed(1) + 's' : 'N/A'}                            ║`);

  lines.push('╚══════════════════════════════════════════════════════════╝');
  lines.push('\n');

  return {
    'stdout': lines.join('\n'),
    'realistic-user-result.json': JSON.stringify(data, null, 2),
  };
}
