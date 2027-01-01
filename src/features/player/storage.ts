import * as SecureStore from 'expo-secure-store';

import type { LyricsMode, PlayMode, PlayerQueueSource, PlayerTrack } from './types';

const STORAGE_KEY = 'moekoe.player.state';
const QUEUE_STORAGE_KEY = 'moekoe.player.queue';

export type StoredPlayerState = {
  track?: unknown;
  mode?: unknown;
  lyricsMode?: unknown;
  positionMs?: unknown;
  durationMs?: unknown;
  queueIndex?: unknown;
  source?: unknown;
};

export type PlayerSnapshot = {
  track: PlayerTrack;
  mode: PlayMode;
  lyricsMode: LyricsMode;
  positionMs: number;
  durationMs: number;
  queueIndex: number;
  source: PlayerQueueSource | null;
};

export type StoredPlayerQueue = {
  tracks?: unknown;
  sourceHashes?: unknown;
};

export type PlayerQueueSnapshot = {
  tracks: PlayerTrack[];
  sourceHashes: string[];
};

let writeChain: Promise<void> = Promise.resolve();

export async function readStoredPlayerState(): Promise<StoredPlayerState | null> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredPlayerState) : null;
  } catch {
    return null;
  }
}

export function writeStoredPlayerState(snapshot: PlayerSnapshot): Promise<void> {
  const payload = {
    track: snapshot.track,
    mode: snapshot.mode,
    lyricsMode: snapshot.lyricsMode,
    positionMs: snapshot.positionMs,
    durationMs: snapshot.durationMs,
    queueIndex: snapshot.queueIndex,
    source: snapshot.source,
  };

  writeChain = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage write failures and keep runtime state usable.
      }
    });
  return writeChain;
}

export async function readStoredPlayerQueue(): Promise<StoredPlayerQueue | null> {
  try {
    const raw = await SecureStore.getItemAsync(QUEUE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredPlayerQueue) : null;
  } catch {
    return null;
  }
}

export function writeStoredPlayerQueue(snapshot: PlayerQueueSnapshot): Promise<void> {
  const payload = { tracks: snapshot.tracks, sourceHashes: snapshot.sourceHashes };

  writeChain = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await SecureStore.setItemAsync(QUEUE_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage write failures and keep runtime state usable.
      }
    });
  return writeChain;
}

export function clearStoredPlayerState(): Promise<void> {
  writeChain = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await SecureStore.deleteItemAsync(STORAGE_KEY);
        await SecureStore.deleteItemAsync(QUEUE_STORAGE_KEY);
      } catch {
        // Ignore storage failures.
      }
    });
  return writeChain;
}
