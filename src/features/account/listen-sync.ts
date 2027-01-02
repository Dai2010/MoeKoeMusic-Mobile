import { AppState } from 'react-native';

import { getApiSession } from '@/lib/kugou-api';

import { fetchListenGrade, reportListenGrade } from './listen-time-api';

const REPORT_INTERVAL_MS = 60_000;
const IDLE_FLUSH_DELAY_MS = 2000;
const MAX_DIFF_SECONDS_PER_REPORT = 300;
const TICK_INTERVAL_MS = 10_000;

let running = false;
let lastActiveAt = 0;
let pendingMs = 0;
let ledgerSeconds = 0;
let accountKey = '';
let reporting = false;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let idleFlushTimer: ReturnType<typeof setTimeout> | null = null;
let appStateWatched = false;

function currentAccountKey(): string {
  const session = getApiSession();
  if (!session.userid || session.userid === '0' || !session.token) {
    return '';
  }
  return session.userid;
}

function resetForAccount(nextKey: string) {
  running = false;
  lastActiveAt = 0;
  pendingMs = 0;
  ledgerSeconds = 0;
  accountKey = nextKey;
}

function accrueActiveTime() {
  if (!running) {
    return;
  }
  const now = Date.now();
  if (now > lastActiveAt) {
    pendingMs += now - lastActiveAt;
  }
  lastActiveAt = now;
}

function clearIdleFlushTimer() {
  if (idleFlushTimer) {
    clearTimeout(idleFlushTimer);
    idleFlushTimer = null;
  }
}

function ensureTickTimer() {
  if (tickTimer) {
    return;
  }
  tickTimer = setInterval(() => {
    if (running) {
      accrueActiveTime();
      if (pendingMs >= REPORT_INTERVAL_MS) {
        void flushListenTime();
      }
    }
  }, TICK_INTERVAL_MS);
}

function watchAppState() {
  if (appStateWatched) {
    return;
  }
  appStateWatched = true;
  AppState.addEventListener('change', (nextState) => {
    if (nextState !== 'active') {
      accrueActiveTime();
      if (pendingMs >= 1000) {
        void flushListenTime();
      }
    }
  });
}

async function flushListenTime() {
  const key = currentAccountKey();
  if (!key) {
    return;
  }
  if (key !== accountKey) {
    resetForAccount(key);
    return;
  }
  if (reporting) {
    return;
  }

  const diffSeconds = Math.min(
    Math.floor(pendingMs / 1000),
    MAX_DIFF_SECONDS_PER_REPORT
  );
  if (diffSeconds <= 0) {
    return;
  }

  reporting = true;
  try {
    const grade = await fetchListenGrade();
    if (!grade) {
      return;
    }
    if (currentAccountKey() !== key) {
      return;
    }
    if (grade.seconds > ledgerSeconds) {
      ledgerSeconds = grade.seconds;
    }

    const reported = await reportListenGrade(ledgerSeconds, diffSeconds);
    if (reported) {
      ledgerSeconds = Math.max(ledgerSeconds + diffSeconds, reported.seconds);
      pendingMs = Math.max(0, pendingMs - diffSeconds * 1000);
      return;
    }

    // 网络异常时请求可能已在服务端记账，丢弃该窗口避免重复累计。
    pendingMs = Math.max(0, pendingMs - diffSeconds * 1000);
  } finally {
    reporting = false;
  }
}

/** 播放器状态变化时调用：只有真实播放在线歌曲时才累计时长。 */
export function listenSyncSetActive(active: boolean) {
  watchAppState();
  ensureTickTimer();

  const key = currentAccountKey();
  if (!key) {
    running = false;
    clearIdleFlushTimer();
    return;
  }
  if (key !== accountKey) {
    resetForAccount(key);
  }

  if (active) {
    clearIdleFlushTimer();
    if (!running) {
      running = true;
      lastActiveAt = Date.now();
    }
    return;
  }

  if (!running) {
    return;
  }
  accrueActiveTime();
  running = false;
  // 短暂切歌/保存进度不立刻结算；暂停一段时间后再上报，避免频繁请求。
  clearIdleFlushTimer();
  idleFlushTimer = setTimeout(() => {
    idleFlushTimer = null;
    if (!running && pendingMs >= 1000) {
      void flushListenTime();
    }
  }, IDLE_FLUSH_DELAY_MS);
}

export function listenSyncFlushNow() {
  accrueActiveTime();
  clearIdleFlushTimer();
  if (pendingMs >= 1000) {
    void flushListenTime();
  }
}
