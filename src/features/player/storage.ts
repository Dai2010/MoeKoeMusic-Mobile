import * as SecureStore from 'expo-secure-store';

import type { LyricsMode, PlayMode, PlayerTrack } from './types';

const STORAGE_KEY = 'moekoe.player.state';

export type StoredPlayerState = {
  track?: unknown;
  mode?: unknown;
  lyricsMode?: unknown;
  positionMs?: unknown;
  durationMs?: unknown;
};

export type PlayerSnapshot = {
  track: PlayerTrack;
  mode: PlayMode;
  lyricsMode: LyricsMode;
  positionMs: number;
  durationMs: number;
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

export function clearStoredPlayerState(): Promise<void> {
  writeChain = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await SecureStore.deleteItemAsync(STORAGE_KEY);
      } catch {
        // Ignore storage failures.
      }
    });
  return writeChain;
}
