import * as SecureStore from 'expo-secure-store';

const STORAGE_KEY = 'moekoe.search.history';

export const SEARCH_HISTORY_LIMIT = 30;

let writeChain: Promise<void> = Promise.resolve();

function normalizeKeyword(value: string): string {
  return value.trim();
}

export async function readSearchHistory(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const seen = new Set<string>();
    const history: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') {
        continue;
      }
      const keyword = normalizeKeyword(item);
      if (!keyword || seen.has(keyword)) {
        continue;
      }
      seen.add(keyword);
      history.push(keyword);
      if (history.length >= SEARCH_HISTORY_LIMIT) {
        break;
      }
    }
    return history;
  } catch {
    return [];
  }
}

export function mergeSearchHistory(history: string[], keyword: string): string[] {
  const normalized = normalizeKeyword(keyword);
  if (!normalized) {
    return history;
  }
  return [normalized, ...history.filter((item) => item !== normalized)].slice(
    0,
    SEARCH_HISTORY_LIMIT
  );
}

export function writeSearchHistory(history: string[]): Promise<void> {
  const payload = JSON.stringify(history.slice(0, SEARCH_HISTORY_LIMIT));
  writeChain = writeChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await SecureStore.setItemAsync(STORAGE_KEY, payload);
      } catch {
        // Ignore storage write failures and keep runtime state usable.
      }
    });
  return writeChain;
}

export function clearSearchHistory(): Promise<void> {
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
