import { Buffer } from 'buffer';

import { mobileApi } from '@/lib/kugou-api';

import type { LyricCharacter, LyricLine, LyricsMode, PlayerTrack } from './types';

type UnknownRecord = Record<string, unknown>;

function toRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' ? (value as UnknownRecord) : {};
}

function toRecords(value: unknown): UnknownRecord[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is UnknownRecord => Boolean(item) && typeof item === 'object');
}

const KRC_LINE = /^\[(\d+),(\d+)\](.*)$/;
const KRC_WORD = /<\d+,\d+,\d+>/g;
const KRC_WORD_TOKEN = /<(\d+),(\d+),\d+>([^<]+)/g;
const KRC_LANGUAGE = /^\[language:([^\]]*)\]/m;

type KrcLanguageSection = {
  type?: number;
  lyricContent?: unknown;
};

type KrcLanguage = {
  translations: string[];
  romanizations: string[];
};

/** 解析 KRC 头部 [language:...]：type=1 为翻译，type=0 为音译，逐行对应正文字幕。 */
function parseKrcLanguage(content: string): KrcLanguage {
  const empty: KrcLanguage = { translations: [], romanizations: [] };
  const encoded = content.match(KRC_LANGUAGE)?.[1];
  if (!encoded) {
    return empty;
  }

  try {
    const cleaned = encoded.replace(/[^A-Za-z0-9+/=]/g, '');
    const padded = cleaned.padEnd(cleaned.length + ((4 - (cleaned.length % 4)) % 4), '=');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as {
      content?: KrcLanguageSection[];
    };
    const sections = payload.content ?? [];
    const collect = (type: number): string[] => {
      const section = sections.find((item) => item?.type === type);
      const content = section?.lyricContent;
      if (!Array.isArray(content)) {
        return [];
      }

      return content.map((line) => {
        if (Array.isArray(line)) {
          return line.filter((part): part is string => typeof part === 'string').join('').trim();
        }
        return typeof line === 'string' ? line.trim() : '';
      });
    };

    return { translations: collect(1), romanizations: collect(0) };
  } catch {
    return empty;
  }
}

/** 与桌面端 LyricsTimeline 一致：字符时间戳单调且相邻字符不重叠。 */
function normalizeLyricCharacters(characters: LyricCharacter[]): LyricCharacter[] {
  if (!characters.length) {
    return [];
  }

  const normalized = characters.map((item) => {
    const startMs = Number.isFinite(item.startMs) ? item.startMs : 0;
    const endMs = Number.isFinite(item.endMs) ? Math.max(startMs, item.endMs) : startMs;
    return { text: item.text, startMs, endMs };
  });

  for (let index = 0; index < normalized.length - 1; index += 1) {
    const current = normalized[index];
    const next = normalized[index + 1];

    if (next.startMs < current.startMs) {
      next.startMs = current.startMs;
      if (next.endMs < next.startMs) {
        next.endMs = next.startMs;
      }
    }

    if (current.endMs > next.startMs) {
      current.endMs = Math.max(current.startMs, next.startMs);
    }
  }

  return normalized;
}

/**
 * 解析 KRC 行内逐字标签 `<offset,dur,0>文本`（offset 相对行起始）。
 * 没有字级标签时按桌面端做法把整行文本均分到行时长上。
 */
function parseKrcCharacters(
  rawContent: string,
  lineStartMs: number,
  lineDurationMs: number,
  text: string
): LyricCharacter[] {
  const characters: LyricCharacter[] = [];

  for (const token of rawContent.matchAll(KRC_WORD_TOKEN)) {
    const tokenText = token[3];
    if (!tokenText) {
      continue;
    }
    const startMs = lineStartMs + Number(token[1]);
    const duration = Number(token[2]);
    characters.push({
      text: tokenText,
      startMs,
      endMs: startMs + (Number.isFinite(duration) ? duration : 0),
    });
  }

  if (!characters.length && text) {
    const chars = Array.from(text);
    const duration = lineDurationMs > 0 ? lineDurationMs : 3000;
    chars.forEach((char, index) => {
      characters.push({
        text: char,
        startMs: lineStartMs + (index * duration) / chars.length,
        endMs: lineStartMs + ((index + 1) * duration) / chars.length,
      });
    });
  }

  return normalizeLyricCharacters(characters);
}

export function parseKrc(content: string): LyricLine[] {
  const language = parseKrcLanguage(content);
  const lines: LyricLine[] = [];
  let lineIndex = 0;

  for (const rawLine of content.split(/\r?\n/)) {
    const match = rawLine.match(KRC_LINE);
    if (!match) {
      continue;
    }

    const currentIndex = lineIndex;
    lineIndex += 1;

    const timeMs = Number(match[1]);
    const lineDurationMs = Number(match[2]);
    const rawContent = match[3];
    const text = rawContent.replace(KRC_WORD, '').trim();
    if (!Number.isFinite(timeMs) || !text) {
      continue;
    }

    const translated = language.translations[currentIndex] || undefined;
    const romanized = language.romanizations[currentIndex] || undefined;
    const characters = parseKrcCharacters(rawContent, timeMs, lineDurationMs, text);
    const line: LyricLine = { timeMs, text };
    if (characters.length) {
      line.characters = characters;
    }
    if (translated) {
      line.translated = translated;
    }
    if (romanized) {
      line.romanized = romanized;
    }
    lines.push(line);
  }

  return lines
    .sort((a, b) => a.timeMs - b.timeMs)
    .filter((line, index, list) => index === 0 || line.timeMs !== list[index - 1].timeMs || line.text !== list[index - 1].text);
}

/** 与桌面端一致：按 hash 搜索首个候选，再下载解码 KRC。 */
export async function loadLyricLines(track: PlayerTrack): Promise<LyricLine[]> {
  const searchResponse = await mobileApi.search_lyric({ hash: track.hash });
  if (searchResponse.status !== 200) {
    throw new Error('歌词搜索失败');
  }

  const candidate = toRecords(toRecord(searchResponse.body).candidates)[0];
  if (!candidate?.id || !candidate.accesskey) {
    return [];
  }

  const lyricResponse = await mobileApi.lyric({
    id: String(candidate.id),
    accesskey: String(candidate.accesskey),
    fmt: 'krc',
    decode: true,
  });
  const content = toRecord(lyricResponse.body).decodeContent;
  if (lyricResponse.status !== 200 || typeof content !== 'string') {
    throw new Error('歌词获取失败');
  }

  return parseKrc(content);
}

/** 只有同时具备翻译和音译时才允许按用户偏好切换，否则自动使用唯一可用的那种。 */
export function resolveLyricsMode(lines: LyricLine[], preferred: LyricsMode): LyricsMode {
  const hasTranslation = lines.some((line) => line.translated);
  const hasRomanization = lines.some((line) => line.romanized);
  if (hasTranslation && hasRomanization) {
    return preferred;
  }
  if (hasRomanization && !hasTranslation) {
    return 'romanization';
  }
  return 'translation';
}

export function findActiveLyricIndex(lines: LyricLine[], positionMs: number): number {
  if (!lines.length) {
    return -1;
  }

  let low = 0;
  let high = lines.length - 1;
  let result = -1;

  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].timeMs <= positionMs) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return result;
}
