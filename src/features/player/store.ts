import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioLockScreenOptions,
  type AudioMetadata,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';

import { showToast } from '@/components/ui/toast';
import { sizedImage } from '@/lib/format';

import { fetchPlaylistTracks } from '@/features/playlist/playlist-api';
import { listenSyncFlushNow, listenSyncSetActive } from '@/features/account/listen-sync';

import { fetchTrackAvailability, type TrackAvailabilityResult } from './availability-api';
import { loadLyricLines } from './lyrics';
import { PlaybackUnavailableError, resolveSongSource } from './song-url';
import {
  clearStoredPlayerState,
  readStoredPlayerQueue,
  readStoredPlayerState,
  writeStoredPlayerQueue,
  writeStoredPlayerState,
  type PlayerSnapshot,
} from './storage';
import type {
  LyricLine,
  LyricsMode,
  LyricsStatus,
  PlayMode,
  PlayerQueueSource,
  PlayerTrack,
} from './types';

export type PlayerState = {
  queue: PlayerTrack[];
  index: number;
  track: PlayerTrack | null;
  playing: boolean;
  buffering: boolean;
  loading: boolean;
  mode: PlayMode;
  error: string;
  lyrics: LyricLine[];
  lyricsStatus: LyricsStatus;
  /** 歌词副行显示偏好：翻译或音译（罗马音）。主界面迷你歌词与歌词页共用。 */
  lyricsMode: LyricsMode;
};

export type ProgressState = {
  positionMs: number;
  durationMs: number;
};

const INITIAL_PLAYER_STATE: PlayerState = {
  queue: [],
  index: -1,
  track: null,
  playing: false,
  buffering: false,
  loading: false,
  mode: 'sequence',
  error: '',
  lyrics: [],
  lyricsStatus: 'idle',
  lyricsMode: 'translation',
};

const INITIAL_PROGRESS_STATE: ProgressState = {
  positionMs: 0,
  durationMs: 0,
};

function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    getInitialState: () => initial,
    setState(partial: Partial<T>) {
      let changed = false;
      for (const key of Object.keys(partial) as (keyof T)[]) {
        if (!Object.is(state[key], partial[key])) {
          changed = true;
          break;
        }
      }

      if (!changed) {
        return;
      }

      state = { ...state, ...partial };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const playerStore = createStore(INITIAL_PLAYER_STATE);
const progressStore = createStore(INITIAL_PROGRESS_STATE);

let audioPlayer: AudioPlayer | null = null;
let loadSequence = 0;
let failStreak = 0;
let advanceTimer: ReturnType<typeof setTimeout> | null = null;
// 每次“建立新队列”都会自增；后台补齐歌单剩余曲目时靠它判断队列是否已被替换。
let queueGeneration = 0;
// 当前曲目是否已经加载到原生播放器（启动恢复的曲目为 false，首次播放再解析地址）。
let currentTrackLoaded = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let queuePersistTimer: ReturnType<typeof setTimeout> | null = null;
let queueDirty = false;
let queueSource: PlayerQueueSource | null = null;
/** 最近一次同步到的远端歌单曲目 hash 顺序，用来区分远端新增与用户手动删改。 */
let queueSourceHashes: string[] = [];
/** 本次进程内已确认过的版权状态（hash 大写 -> 是否无版权）。 */
const availabilityCache = new Map<string, boolean>();
/** 全屏播放页是否在前台，决定播放失败跳过时是否用 Toast 提醒。 */
let playerScreenVisible = false;
let lastPersistAt = 0;
let appStateWatched = false;
let hydratePromise: Promise<void> | null = null;
const PERSIST_INTERVAL_MS = 4000;
const MAX_PLAYLIST_REFRESH_PAGES = 80;

function buildSnapshot(): PlayerSnapshot | null {
  const { track, mode, lyricsMode, index } = playerStore.getState();
  if (!track) {
    return null;
  }

  const { positionMs, durationMs } = progressStore.getState();
  return {
    track,
    mode,
    lyricsMode,
    positionMs,
    durationMs,
    queueIndex: index,
    source: queueSource,
  };
}

function persistQueueNow() {
  if (queuePersistTimer) {
    clearTimeout(queuePersistTimer);
    queuePersistTimer = null;
  }
  if (!queueDirty) {
    return;
  }

  const { queue } = playerStore.getState();
  if (!queue.length) {
    return;
  }

  queueDirty = false;
  void writeStoredPlayerQueue({ tracks: queue, sourceHashes: queueSourceHashes });
}

function scheduleQueuePersist(delay = 500) {
  queueDirty = true;
  if (queuePersistTimer) {
    clearTimeout(queuePersistTimer);
  }
  queuePersistTimer = setTimeout(() => {
    queuePersistTimer = null;
    persistQueueNow();
  }, delay);
}

/** 把已知的无版权状态补到新曲目上，避免队列刷新后置灰丢失。 */
function applyKnownAvailability(track: PlayerTrack): PlayerTrack {
  if (track.unavailable) {
    availabilityCache.set(track.hash.toUpperCase(), true);
    return track;
  }
  if (availabilityCache.get(track.hash.toUpperCase())) {
    return { ...track, unavailable: true };
  }
  return track;
}

function stripUnavailable(track: PlayerTrack): PlayerTrack {
  if (!track.unavailable) {
    return track;
  }
  const next: PlayerTrack = { ...track };
  delete next.unavailable;
  return next;
}

function markTrackUnavailable(hash: string) {
  const target = hash.toUpperCase();
  availabilityCache.set(target, true);
  const { queue } = playerStore.getState();
  let changed = false;
  const nextQueue = queue.map((item) => {
    if (item.hash.toUpperCase() !== target || item.unavailable) {
      return item;
    }
    changed = true;
    return { ...item, unavailable: true };
  });
  if (changed) {
    playerStore.setState({ queue: nextQueue });
    scheduleQueuePersist(400);
  }
}

function persistNow() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  const snapshot = buildSnapshot();
  if (!snapshot) {
    return;
  }

  lastPersistAt = Date.now();
  void writeStoredPlayerState(snapshot);
  persistQueueNow();
}

function schedulePersist(delay = 700) {
  if (persistTimer) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, delay);
}

/** 播放中进度 500ms 刷新一次，这里限制落盘频率，避免频繁写安全存储。 */
function persistProgressThrottled() {
  if (persistTimer) {
    return;
  }
  const elapsed = Date.now() - lastPersistAt;
  if (elapsed >= PERSIST_INTERVAL_MS) {
    persistNow();
    return;
  }
  schedulePersist(PERSIST_INTERVAL_MS - elapsed);
}

function isPlayMode(value: unknown): value is PlayMode {
  return value === 'sequence' || value === 'shuffle' || value === 'single';
}

function isLyricsMode(value: unknown): value is LyricsMode {
  return value === 'translation' || value === 'romanization';
}

function normalizeQueueSource(value: unknown): PlayerQueueSource | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (record.type === 'playlist' && typeof record.id === 'string' && record.id) {
    return { type: 'playlist', id: record.id };
  }
  return null;
}

function normalizeSourceHashes(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string' && Boolean(item));
}

function normalizeStoredTrack(value: unknown): PlayerTrack | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const hash = typeof record.hash === 'string' ? record.hash : '';
  const title = typeof record.title === 'string' ? record.title : '';
  if (!hash || !title) {
    return null;
  }

  const track: PlayerTrack = {
    hash,
    title,
    artist: typeof record.artist === 'string' && record.artist ? record.artist : '未知歌手',
    coverUrl: typeof record.coverUrl === 'string' ? record.coverUrl : null,
  };

  if (typeof record.album === 'string' && record.album) track.album = record.album;
  if (typeof record.albumId === 'string' && record.albumId) track.albumId = record.albumId;
  if (typeof record.albumAudioId === 'string' && record.albumAudioId) {
    track.albumAudioId = record.albumAudioId;
  }
  if (typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)) {
    track.durationMs = record.durationMs;
  }
  if (record.vip === true) track.vip = true;
  if (record.unavailable === true) track.unavailable = true;
  if (record.quality === 'sq' || record.quality === 'hq') track.quality = record.quality;
  if (typeof record.fileid === 'string' && record.fileid) track.fileid = record.fileid;
  if (record.source === 'cloud') track.source = 'cloud';
  return track;
}

/** 启动恢复后重新拉取歌单最新曲目，保留当前歌曲与播放进度。 */
async function refreshPlaylistQueue(
  source: PlayerQueueSource,
  generation: number
): Promise<void> {
  try {
    const tracks: PlayerTrack[] = [];
    const seen = new Set<string>();
    let dryPages = 0;

    for (let page = 1; page <= MAX_PLAYLIST_REFRESH_PAGES; page += 1) {
      if (
        queueGeneration !== generation ||
        queueSource?.type !== 'playlist' ||
        queueSource.id !== source.id
      ) {
        return;
      }

      const result = await fetchPlaylistTracks(source.id, page);
      if (queueGeneration !== generation) {
        return;
      }

      let fresh = 0;
      for (const item of result.tracks) {
        if (!item.hash || seen.has(item.hash)) {
          continue;
        }
        seen.add(item.hash);
        tracks.push(item);
        fresh += 1;
      }

      if (!result.tracks.length || !result.hasMore) {
        break;
      }
      if (fresh === 0) {
        dryPages += 1;
        if (dryPages >= 2) {
          break;
        }
      } else {
        dryPages = 0;
      }
    }

    if (
      !tracks.length ||
      queueGeneration !== generation ||
      queueSource?.type !== 'playlist' ||
      queueSource.id !== source.id
    ) {
      return;
    }

    const state = playerStore.getState();
    const currentTrack = state.track;
    if (!currentTrack) {
      return;
    }

    const previousUnavailable = new Set(
      state.queue
        .filter((item) => item.unavailable)
        .map((item) => item.hash.toUpperCase())
    );
    const withAvailability = (item: PlayerTrack): PlayerTrack =>
      previousUnavailable.has(item.hash.toUpperCase()) ||
      availabilityCache.get(item.hash.toUpperCase())
        ? { ...item, unavailable: true }
        : item;

    const previousSourceHashes = queueSourceHashes;
    const remoteHashes = tracks.map((item) => item.hash);
    const unmodified =
      state.queue.length === previousSourceHashes.length &&
      state.queue.every((item, itemIndex) => item.hash === previousSourceHashes[itemIndex]);

    let nextQueue: PlayerTrack[];
    let nextIndex: number;

    if (unmodified) {
      nextQueue = tracks.map(withAvailability);
      nextIndex = tracks.findIndex((item) => item.hash === currentTrack.hash);
    } else {
      const remoteHashSet = new Set(remoteHashes);
      const baselineSet = new Set(previousSourceHashes);
      const removedFromRemote = new Set(
        previousSourceHashes.filter((hash) => !remoteHashSet.has(hash))
      );
      const seen = new Set<string>();
      nextQueue = [];

      for (const item of state.queue) {
        if (removedFromRemote.has(item.hash) && item.hash !== currentTrack.hash) {
          continue;
        }
        if (seen.has(item.hash)) {
          continue;
        }
        seen.add(item.hash);
        nextQueue.push(item);
      }

      for (const item of tracks) {
        if (baselineSet.has(item.hash) || seen.has(item.hash)) {
          continue;
        }
        seen.add(item.hash);
        nextQueue.push(withAvailability(item));
      }

      nextIndex = nextQueue.findIndex((item) => item.hash === currentTrack.hash);
    }

    if (nextIndex < 0) {
      const insertAt = Math.min(Math.max(state.index, 0), nextQueue.length);
      nextQueue = [...nextQueue.slice(0, insertAt), currentTrack, ...nextQueue.slice(insertAt)];
      nextIndex = insertAt;
    }

    const queueChanged =
      nextIndex !== state.index ||
      nextQueue.length !== state.queue.length ||
      nextQueue.some((item, itemIndex) => item.hash !== state.queue[itemIndex]?.hash);
    const baselineChanged =
      remoteHashes.length !== previousSourceHashes.length ||
      remoteHashes.some((hash, hashIndex) => hash !== previousSourceHashes[hashIndex]);
    if (!queueChanged && !baselineChanged) {
      return;
    }

    queueSourceHashes = remoteHashes;
    if (queueChanged) {
      playerStore.setState({ queue: nextQueue, index: nextIndex });
      schedulePersist(400);
    }
    scheduleQueuePersist(400);
  } catch {
    // 拉取失败时保留本地保存的队列快照。
  }
}

/** 根布局启动时调用一次：恢复上次退出时的队列与进度（暂停态），迷你播放器保持可见。 */
export function hydratePlayer(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = (async () => {
      if (!appStateWatched) {
        appStateWatched = true;
        AppState.addEventListener('change', (nextState) => {
          if (nextState !== 'active') {
            persistNow();
          }
        });
      }

      const stored = await readStoredPlayerState();
      if (!stored || playerStore.getState().track) {
        return;
      }

      const track = normalizeStoredTrack(stored.track);
      if (!track) {
        void clearStoredPlayerState();
        return;
      }

      const storedQueue = await readStoredPlayerQueue();
      let queue = Array.isArray(storedQueue?.tracks)
        ? storedQueue.tracks
            .map(normalizeStoredTrack)
            .filter((item): item is PlayerTrack => Boolean(item))
        : [];
      let index =
        typeof stored.queueIndex === 'number' && Number.isFinite(stored.queueIndex)
          ? Math.trunc(stored.queueIndex)
          : -1;
      if (index < 0 || index >= queue.length || queue[index]?.hash !== track.hash) {
        index = queue.findIndex((item) => item.hash === track.hash);
      }
      if (!queue.length) {
        queue = [track];
        index = 0;
      } else if (index < 0) {
        const insertAt =
          typeof stored.queueIndex === 'number' && Number.isFinite(stored.queueIndex)
            ? Math.min(Math.max(Math.trunc(stored.queueIndex), 0), queue.length)
            : 0;
        queue = [...queue.slice(0, insertAt), track, ...queue.slice(insertAt)];
        index = insertAt;
      }

      const durationMs =
        Math.max(0, Number(stored.durationMs) || 0) || track.durationMs || 0;
      let positionMs = Math.max(0, Number(stored.positionMs) || 0);
      if (durationMs > 0) {
        positionMs = Math.min(positionMs, durationMs);
        if (positionMs >= durationMs - 1000) {
          positionMs = 0;
        }
      }

      currentTrackLoaded = false;
      queueSource = normalizeQueueSource(stored.source);
      const storedSourceHashes = normalizeSourceHashes(storedQueue?.sourceHashes);
      queueSourceHashes =
        storedSourceHashes.length > 0
          ? storedSourceHashes
          : queueSource?.type === 'playlist'
            ? queue.map((item) => item.hash)
            : [];
      queueDirty = false;
      const generation = ++queueGeneration;
      playerStore.setState({
        queue,
        index,
        track,
        playing: false,
        buffering: false,
        loading: false,
        error: '',
        mode: isPlayMode(stored.mode) ? stored.mode : 'sequence',
        lyricsMode: isLyricsMode(stored.lyricsMode) ? stored.lyricsMode : 'translation',
      });
      progressStore.setState({ positionMs, durationMs });

      if (queueSource?.type === 'playlist') {
        void refreshPlaylistQueue(queueSource, generation);
      }
    })().catch(() => undefined);
  }
  return hydratePromise;
}

// 通知栏键位与 VLC 对齐：上一首 / 快退10秒 / 播放暂停 / 快进10秒 / 下一首。
// 上一首、下一首由 scripts/patch-expo-audio.mjs 打在 expo-audio 的原生补丁转发回来。
const LOCK_SCREEN_OPTIONS: AudioLockScreenOptions = {
  showSeekForward: true,
  showSeekBackward: true,
};

function lockScreenMetadataFor(track: PlayerTrack): AudioMetadata {
  return {
    title: track.title,
    artist: track.artist,
    albumTitle: track.album,
    artworkUrl: sizedImage(track.coverUrl, 480) ?? undefined,
  };
}

function ensureAudioPlayer(): AudioPlayer {
  if (audioPlayer) {
    return audioPlayer;
  }

  audioPlayer = createAudioPlayer(null, { updateInterval: 500 });
  audioPlayer.addListener('playbackStatusUpdate', handlePlaybackStatus);
  (
    audioPlayer as unknown as {
      addListener: (
        eventName: string,
        listener: (payload: Record<string, unknown>) => void
      ) => unknown;
    }
  ).addListener('lockScreenCommand', handleLockScreenCommand);
  void setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'mixWithOthers',
  });

  return audioPlayer;
}

function handlePlaybackStatus(status: AudioStatus) {
  const current = progressStore.getState();
  progressStore.setState({
    positionMs: Math.max(0, Math.round(status.currentTime * 1000)),
    durationMs: status.duration > 0 ? Math.round(status.duration * 1000) : current.durationMs,
  });

  const state = playerStore.getState();
  const playing = status.playing;
  const buffering = status.isBuffering && !status.playing;
  listenSyncSetActive(
    playing && currentTrackLoaded && Boolean(state.track) && state.track?.source !== 'cloud'
  );
  if (state.playing !== playing || state.buffering !== buffering) {
    playerStore.setState({ playing, buffering });
    if (!playing) {
      schedulePersist(250);
    }
  }

  if (status.didJustFinish) {
    handleTrackFinished();
  }
  if (currentTrackLoaded) {
    persistProgressThrottled();
  }
}

function handleLockScreenCommand(event: Record<string, unknown>) {
  const command = typeof event.command === 'string' ? event.command : '';
  if (command === 'next') {
    void skip(1);
  } else if (command === 'previous') {
    void skip(-1);
  }
}

function handleTrackFinished() {
  const { mode, queue } = playerStore.getState();

  if (mode === 'single' || queue.length <= 1) {
    const player = ensureAudioPlayer();
    void player.seekTo(0);
    player.play();
    return;
  }

  void skip(1, true);
}

function pickNextIndex(step: 1 | -1, auto: boolean): number {
  const { queue, index, mode } = playerStore.getState();
  if (!queue.length) {
    return -1;
  }

  if (mode === 'shuffle' && queue.length > 1 && (auto || step === 1)) {
    let candidate = index;
    while (candidate === index) {
      candidate = Math.floor(Math.random() * queue.length);
    }
    return candidate;
  }

  return (index + step + queue.length) % queue.length;
}

async function loadTrackAt(index: number, options?: { autoplay?: boolean; startAtMs?: number }) {
  const { queue } = playerStore.getState();
  const track = queue[index];
  if (!track) {
    return;
  }

  if (advanceTimer) {
    clearTimeout(advanceTimer);
    advanceTimer = null;
  }

  listenSyncSetActive(false);
  const sequence = ++loadSequence;
  currentTrackLoaded = false;
  const startAtMs = Math.max(0, options?.startAtMs ?? 0);
  playerStore.setState({
    index,
    track,
    loading: true,
    error: '',
    lyrics: [],
    lyricsStatus: 'idle',
  });
  progressStore.setState({ positionMs: startAtMs, durationMs: track.durationMs ?? 0 });

  try {
    const source = await resolveSongSource(track);
    if (sequence !== loadSequence) {
      return;
    }

    const player = ensureAudioPlayer();
    player.replace({ uri: source.uri });
    // 每次换曲重新激活即可同步刷新锁屏元数据;Android 侧同时启动前台服务,
    // 保证息屏后台连续播放不受系统 3 分钟限制。
    player.setActiveForLockScreen(true, lockScreenMetadataFor(track), LOCK_SCREEN_OPTIONS);
    if (startAtMs > 0) {
      const limit = source.durationMs > 0 ? Math.max(0, source.durationMs - 500) : startAtMs;
      const targetMs = Math.min(startAtMs, limit);
      if (targetMs > 0) {
        try {
          await player.seekTo(targetMs / 1000);
        } catch {
          // 进度恢复失败时退回从头播放。
        }
        if (sequence !== loadSequence) {
          return;
        }
        progressStore.setState({ positionMs: targetMs });
      }
    }
    currentTrackLoaded = true;
    if (options?.autoplay !== false) {
      player.play();
    }

    failStreak = 0;
    playerStore.setState({ loading: false });
    if (source.durationMs > 0) {
      progressStore.setState({ durationMs: source.durationMs });
    }
    schedulePersist(400);
  } catch (error) {
    if (sequence !== loadSequence) {
      return;
    }

    currentTrackLoaded = false;
    failStreak += 1;
    playerStore.setState({
      loading: false,
      playing: false,
      buffering: false,
      lyricsStatus: 'empty',
      error: error instanceof Error ? error.message : '播放失败，请稍后重试',
    });

    const { queue: currentQueue } = playerStore.getState();
    const maxStreak = Math.min(currentQueue.length, 6);
    const willSkip = currentQueue.length > 1 && failStreak < maxStreak;

    const unavailableError =
      error instanceof PlaybackUnavailableError && error.message.includes('版权');
    if (unavailableError) {
      markTrackUnavailable(track.hash);
    }
    if (!playerScreenVisible) {
      const reason =
        error instanceof PlaybackUnavailableError
          ? error.message.includes('VIP')
            ? '需要 VIP'
            : error.message.includes('云盘')
              ? '暂时无法播放'
              : '暂无版权'
          : '播放失败';
      showToast(`《${track.title}》${reason}${willSkip ? '，已跳过' : ''}`);
    }

    if (willSkip) {
      advanceTimer = setTimeout(() => {
        advanceTimer = null;
        void skip(1, true);
      }, 1400);
    }
  }
}

async function loadLyricsFor(track: PlayerTrack, sequence: number) {
  try {
    const lines = await loadLyricLines(track);
    if (sequence !== loadSequence) {
      return;
    }

    playerStore.setState({
      lyrics: lines,
      lyricsStatus: lines.length ? 'ready' : 'empty',
    });
  } catch {
    if (sequence === loadSequence) {
      playerStore.setState({ lyrics: [], lyricsStatus: 'error' });
    }
  }
}

async function skip(step: 1 | -1, auto = false) {
  const nextIndex = pickNextIndex(step, auto);
  if (nextIndex < 0) {
    return;
  }

  await loadTrackAt(nextIndex);
}

/** 当前队列的 generation 是否仍是 expected（供后台补齐判断队列是否已被替换/清空）。 */
export function isCurrentQueueGeneration(expected: number): boolean {
  return expected === queueGeneration;
}

export const playerActions = {
  async loadLyrics() {
    const { track, lyricsStatus } = playerStore.getState();
    if (!track || (lyricsStatus !== 'idle' && lyricsStatus !== 'error')) {
      return;
    }

    const sequence = loadSequence;
    playerStore.setState({ lyricsStatus: 'loading' });
    await loadLyricsFor(track, sequence);
  },

  /**
   * 用一批曲目建立新队列并从 startIndex 开始播放。
   * 返回本次队列的 generation，供 appendTracks 后台补齐时校验队列未被替换；
   * 无可播曲目时返回 null。
   */
  async playTracks(
    tracks: PlayerTrack[],
    startIndex = 0,
    source?: PlayerQueueSource | null
  ): Promise<number | null> {
    const playable = tracks.filter((track) => track.hash).map(applyKnownAvailability);
    if (!playable.length) {
      return null;
    }

    const targetHash = tracks[startIndex]?.hash;
    const index = Math.max(
      0,
      playable.findIndex((track) => track.hash === targetHash)
    );

    failStreak = 0;
    queueSource = source ?? null;
    queueSourceHashes = source?.type === 'playlist' ? playable.map((track) => track.hash) : [];
    const generation = ++queueGeneration;
    playerStore.setState({ queue: playable });
    scheduleQueuePersist(400);
    schedulePersist(400);
    await loadTrackAt(index);
    return generation;
  },

  /**
   * 把后续分页的曲目追加到当前队列末尾（按 hash 去重）。
   * generation 与当前队列不一致（队列已被替换/清空）时不追加并返回 false。
   */
  appendTracks(tracks: PlayerTrack[], generation: number): boolean {
    if (generation !== queueGeneration) {
      return false;
    }

    const { queue } = playerStore.getState();
    if (!queue.length) {
      return false;
    }

    const seen = new Set(queue.map((track) => track.hash));
    const fresh = tracks
      .filter((track) => track.hash && !seen.has(track.hash))
      .map(applyKnownAvailability);
    if (fresh.length) {
      playerStore.setState({ queue: [...queue, ...fresh] });
      if (queueSource?.type === 'playlist') {
        const known = new Set(queueSourceHashes);
        for (const track of fresh) {
          if (!known.has(track.hash)) {
            known.add(track.hash);
            queueSourceHashes.push(track.hash);
          }
        }
      }
      scheduleQueuePersist(600);
      schedulePersist(600);
    }

    return true;
  },

  async playTrackNow(track: PlayerTrack) {
    if (!track.hash) {
      return;
    }

    const { queue, index } = playerStore.getState();
    const existing = queue.findIndex((item) => item.hash === track.hash);
    if (existing >= 0) {
      await loadTrackAt(existing);
      return;
    }

    // 插播只是把歌插到当前曲目之后，不改变队列归属：
    // 歌单的后台补齐继续追加到队尾，顺序仍与歌单一致。
    const nextQueue = [...queue];
    nextQueue.splice(index + 1, 0, applyKnownAvailability(track));
    failStreak = 0;
    playerStore.setState({ queue: nextQueue });
    scheduleQueuePersist(400);
    await loadTrackAt(index + 1);
  },

  pause() {
    if (playerStore.getState().track) {
      audioPlayer?.pause();
      schedulePersist(200);
    }
  },

  toggle() {
    const state = playerStore.getState();
    const { track, playing, loading, error } = state;
    if (!track || loading) {
      return;
    }

    const { positionMs, durationMs } = progressStore.getState();
    // 启动恢复的曲目还没解析真实播放地址：按保存的进度加载并继续播放。
    if (error || !currentTrackLoaded) {
      const startAtMs =
        durationMs > 0 && positionMs >= durationMs - 1000 ? 0 : positionMs;
      void loadTrackAt(state.index, { startAtMs });
      return;
    }

    const player = ensureAudioPlayer();
    if (playing) {
      player.pause();
      schedulePersist(200);
      return;
    }

    if (durationMs > 0 && positionMs >= durationMs - 300) {
      void player.seekTo(0);
    }
    player.play();
  },

  next() {
    void skip(1);
  },

  previous() {
    void skip(-1);
  },

  seekToMs(positionMs: number) {
    const { track } = playerStore.getState();
    if (!track) {
      return;
    }

    const { durationMs } = progressStore.getState();
    const clamped = Math.max(0, durationMs > 0 ? Math.min(positionMs, durationMs) : positionMs);
    progressStore.setState({ positionMs: clamped });
    if (audioPlayer && currentTrackLoaded) {
      void audioPlayer.seekTo(clamped / 1000);
    }
    schedulePersist(600);
  },

  setMode(mode: PlayMode) {
    playerStore.setState({ mode });
    schedulePersist(400);
  },

  setLyricsMode(lyricsMode: LyricsMode) {
    playerStore.setState({ lyricsMode });
    schedulePersist(400);
  },

  cycleMode() {
    const { mode } = playerStore.getState();
    const order: PlayMode[] = ['sequence', 'shuffle', 'single'];
    const next = order[(order.indexOf(mode) + 1) % order.length];
    playerStore.setState({ mode: next });
    schedulePersist(400);
    return next;
  },

  async jumpTo(index: number) {
    const { queue } = playerStore.getState();
    if (index < 0 || index >= queue.length) {
      return;
    }

    await loadTrackAt(index);
  },

  removeAt(index: number) {
    const { queue, index: currentIndex } = playerStore.getState();
    if (index < 0 || index >= queue.length) {
      return;
    }

    const nextQueue = queue.filter((_, itemIndex) => itemIndex !== index);

    if (!nextQueue.length) {
      playerActions.clearQueue();
      return;
    }

    if (index === currentIndex) {
      playerStore.setState({ queue: nextQueue });
      scheduleQueuePersist(400);
      void loadTrackAt(Math.min(index, nextQueue.length - 1));
      return;
    }

    playerStore.setState({
      queue: nextQueue,
      index: index < currentIndex ? currentIndex - 1 : currentIndex,
    });
    scheduleQueuePersist(400);
    schedulePersist(400);
  },

  /** 按 order（目标槽位 -> 原队列下标）重排队列，并让当前曲目索引跟随原曲目。 */
  reorderQueue(order: number[]) {
    const { queue, index } = playerStore.getState();
    if (order.length !== queue.length) {
      return;
    }

    const nextQueue = order.map((sourceIndex) => queue[sourceIndex]);
    if (nextQueue.some((track) => !track)) {
      return;
    }

    const nextIndex = order.indexOf(index);
    playerStore.setState({
      queue: nextQueue,
      index: nextIndex >= 0 ? nextIndex : index,
    });
    scheduleQueuePersist(400);
    schedulePersist(400);
  },

  clearQueue() {
    listenSyncSetActive(false);
    listenSyncFlushNow();
    loadSequence += 1;
    queueGeneration += 1;
    currentTrackLoaded = false;
    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (queuePersistTimer) {
      clearTimeout(queuePersistTimer);
      queuePersistTimer = null;
    }
    queueSource = null;
    queueSourceHashes = [];
    queueDirty = false;

    audioPlayer?.pause();
    audioPlayer?.clearLockScreenControls();
    playerStore.setState({
      ...INITIAL_PLAYER_STATE,
      mode: playerStore.getState().mode,
      lyricsMode: playerStore.getState().lyricsMode,
    });
    progressStore.setState(INITIAL_PROGRESS_STATE);
    void clearStoredPlayerState();
  },

  /** 批量核对队列歌曲版权，把无版权/地区受限的曲目标记为不可播（队列置灰）。 */
  async refreshQueueAvailability() {
    const { queue } = playerStore.getState();
    const pending = queue
      .filter((track) => track.source !== 'cloud')
      .map((track) => track.hash.toUpperCase())
      .filter((hash) => hash && !availabilityCache.has(hash));
    if (!pending.length) {
      return;
    }

    let result: TrackAvailabilityResult;
    try {
      result = await fetchTrackAvailability(pending);
    } catch {
      return;
    }
    if (!result.checked.size) {
      return;
    }
    for (const hash of result.checked) {
      availabilityCache.set(hash, result.unavailable.has(hash));
    }

    const { queue: currentQueue } = playerStore.getState();
    let changed = false;
    const nextQueue = currentQueue.map((track) => {
      const key = track.hash.toUpperCase();
      if (!result.checked.has(key)) {
        return track;
      }
      const flagged = result.unavailable.has(key);
      if (Boolean(track.unavailable) === flagged) {
        return track;
      }
      changed = true;
      return flagged ? { ...track, unavailable: true } : stripUnavailable(track);
    });
    if (changed) {
      playerStore.setState({ queue: nextQueue });
      scheduleQueuePersist(400);
    }
  },
};

/** 全屏播放页是否在前台；播放失败跳过时只有不在全屏播放页才弹 Toast。 */
export function setPlayerScreenVisible(visible: boolean) {
  playerScreenVisible = visible;
}

export function usePlayer(): PlayerState {
  return useSyncExternalStore(
    playerStore.subscribe,
    playerStore.getState,
    playerStore.getInitialState
  );
}

/** 仅订阅“是否有曲目”这一布尔值，供布局类组件使用，避免高频重渲染。 */
export function useHasTrack(): boolean {
  return useSyncExternalStore(
    playerStore.subscribe,
    () => Boolean(playerStore.getState().track),
    () => false
  );
}

export function usePlayerProgress(): ProgressState {
  return useSyncExternalStore(
    progressStore.subscribe,
    progressStore.getState,
    progressStore.getInitialState
  );
}

type ProgressSelection = string | number | boolean | null | undefined;

export function usePlayerProgressSelector<T extends ProgressSelection>(
  selector: (state: ProgressState) => T
): T {
  return useSyncExternalStore(
    progressStore.subscribe,
    () => selector(progressStore.getState()),
    () => selector(progressStore.getInitialState())
  );
}
