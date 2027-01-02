import type { PlayerTrack } from '@/features/player/types';
import { searchArtists, type SearchArtist } from '@/features/search/search-api';
import { pickAlbumAudioId, pickNumber, pickStringLike, pickText, toRecord, toRecords } from '@/lib/api-parse';
import { normalizeDurationMs, sizedImage } from '@/lib/format';
import { mobileApi, bootstrapMobileApi } from '@/lib/kugou-api';

export type ArtistInfo = {
  name: string;
  avatarUrl: string | null;
  intro: string;
  songCount: number;
  albumCount: number;
  mvCount: number;
  fansCount: number;
};

export type ArtistSongsPage = {
  info: ArtistInfo | null;
  tracks: PlayerTrack[];
  total: number;
  hasMore: boolean;
};

const ARTIST_PAGE_SIZE = 30;
/** 酷狗多歌手字段实际使用的唯一分隔符；`/`、`，`、`&` 等可能是歌手名本身的一部分。 */
const ARTIST_SEPARATOR = '、';
const artistLookupCache = new Map<string, SearchArtist>();
const artistQueryCache = new Map<string, SearchArtist[]>();
const artistExactCache = new Map<string, SearchArtist | null>();

export type ResolvedArtistEntry = {
  name: string;
  artist: SearchArtist | null;
};

function normalizeArtistName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '');
}

function splitArtistSegments(artistText: string): string[] {
  return artistText
    .split(ARTIST_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** 仅按实际分隔符“、”拆分；单个歌手名自带的“、”由 resolveArtistEntries 合并回来。 */
export function splitArtistNames(artistText: string): string[] {
  const cleaned = artistText.trim();
  if (!cleaned) {
    return [];
  }

  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of splitArtistSegments(cleaned)) {
    const key = normalizeArtistName(name);
    if (!seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

async function searchArtistItems(query: string): Promise<SearchArtist[]> {
  const key = normalizeArtistName(query);
  const cached = artistQueryCache.get(key);
  if (cached) {
    return cached;
  }

  const { items } = await searchArtists(query, 1);
  artistQueryCache.set(key, items);
  return items;
}

async function findExactArtist(query: string): Promise<SearchArtist | null> {
  const key = normalizeArtistName(query);
  if (artistExactCache.has(key)) {
    return artistExactCache.get(key) ?? null;
  }

  try {
    const items = await searchArtistItems(query);
    const exact = items.find((item) => normalizeArtistName(item.name) === key) ?? null;
    artistExactCache.set(key, exact);
    return exact;
  } catch {
    return null;
  }
}

/** 播放器的曲目只有歌手名，按名字搜索歌手并优先取同名结果。 */
export async function resolveArtistByName(artistName: string): Promise<SearchArtist | null> {
  const trimmed = artistName.trim();
  if (!trimmed) {
    return null;
  }

  const cacheKey = normalizeArtistName(trimmed);
  const cached = artistLookupCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const exact = await findExactArtist(trimmed);
    if (exact) {
      artistLookupCache.set(cacheKey, exact);
      return exact;
    }

    const items = await searchArtistItems(trimmed);
    if (items[0]) {
      artistLookupCache.set(cacheKey, items[0]);
      return items[0];
    }
  } catch {
    // 搜索失败时返回空，由调用方展示占位状态。
  }
  return null;
}

/**
 * 解析歌手串并区分“分隔符”和“名字自带的、”。
 * 先尝试整串精确匹配；不行再拆分，遇到拆开后匹配不到的子串时尝试与相邻段合并。
 */
export async function resolveArtistEntries(artistText: string): Promise<ResolvedArtistEntry[]> {
  const trimmed = artistText.trim();
  if (!trimmed) {
    return [];
  }

  const segments = splitArtistSegments(trimmed);
  if (segments.length <= 1) {
    return [{ name: trimmed, artist: await resolveArtistByName(trimmed) }];
  }

  const fullExact = await findExactArtist(trimmed);
  if (fullExact) {
    artistLookupCache.set(normalizeArtistName(trimmed), fullExact);
    return [{ name: trimmed, artist: fullExact }];
  }

  const singles = await Promise.all(
    segments.map(async (segment) => ({
      name: segment,
      exact: await findExactArtist(segment),
    }))
  );

  const entries: ResolvedArtistEntry[] = [];
  let index = 0;

  while (index < segments.length) {
    const single = singles[index];

    if (single.exact) {
      let end = index + 1;
      while (end < segments.length && !singles[end].exact) {
        end += 1;
      }

      if (end > index + 1) {
        let merged: ResolvedArtistEntry | null = null;
        for (let candidateEnd = end; candidateEnd > index + 1; candidateEnd -= 1) {
          const candidate = segments.slice(index, candidateEnd).join(ARTIST_SEPARATOR);
          const exact = await findExactArtist(candidate);
          if (exact) {
            merged = { name: candidate, artist: exact };
            index = candidateEnd;
            break;
          }
        }
        if (merged) {
          entries.push(merged);
          continue;
        }
      }

      entries.push({ name: single.name, artist: single.exact });
      index += 1;
      continue;
    }

    let merged: ResolvedArtistEntry | null = null;
    for (let end = index + 2; end <= segments.length; end += 1) {
      const candidate = segments.slice(index, end).join(ARTIST_SEPARATOR);
      const exact = await findExactArtist(candidate);
      if (exact) {
        merged = { name: candidate, artist: exact };
        index = end;
        break;
      }
    }
    if (merged) {
      entries.push(merged);
      continue;
    }

    entries.push({ name: single.name, artist: null });
    index += 1;
  }

  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.artist) {
        entry.artist = await resolveArtistByName(entry.name);
      }
    })
  );

  const seen = new Set<string>();
  return entries.filter((entry) => {
    const key = normalizeArtistName(entry.name);
    if (!key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export async function fetchArtistDetail(artistId: string): Promise<ArtistInfo | null> {
  await bootstrapMobileApi();
  const response = await mobileApi.artist_detail({ id: artistId });
  const data = toRecord(toRecord(response.body).data);
  const name = pickText(data.author_name, data.singername);
  if (!name) {
    return null;
  }

  return {
    name,
    avatarUrl: sizedImage(pickText(data.sizable_avatar, data.avatar, data.imgurl), 480),
    intro: pickText(data.intro, data.description),
    songCount: pickNumber(data.song_count, data.audio_count),
    albumCount: pickNumber(data.album_count),
    mvCount: pickNumber(data.mv_count),
    fansCount: pickNumber(data.fansnums, data.fans_count),
  };
}

export async function fetchArtistSongs(
  artistId: string,
  page: number,
  sort: 'hot' | 'new' = 'hot'
): Promise<ArtistSongsPage> {
  await bootstrapMobileApi();
  const [info, response] = await Promise.all([
    page === 1 ? fetchArtistDetail(artistId).catch(() => null) : Promise.resolve(null),
    mobileApi.artist_audios({
      id: artistId,
      sort,
      page,
      pagesize: ARTIST_PAGE_SIZE,
    }),
  ]);

  const rawSongs = toRecords(toRecord(response.body).data);
  const tracks = rawSongs
    .map<PlayerTrack | null>((item) => {
      const hash = pickText(item.hash);
      const title = pickText(item.audio_name, item.songname);
      if (!hash || !title) {
        return null;
      }

      const transParam = toRecord(item.trans_param);

      return {
        hash,
        title,
        artist: pickText(item.author_name, '未知歌手'),
        album: pickText(item.album_name) || undefined,
        coverUrl: sizedImage(pickText(transParam.union_cover, item.cover), 240),
        albumId: pickStringLike(item.album_id) || undefined,
        albumAudioId: pickAlbumAudioId(item) || undefined,
        durationMs: normalizeDurationMs(item.timelength ?? item.duration),
        vip: pickNumber(item.privilege) >= 10 || undefined,
        quality: pickText(item.hash_flac) ? 'sq' : pickText(item.hash_320) ? 'hq' : undefined,
      };
    })
    .filter((item): item is PlayerTrack => Boolean(item));

  const total = info?.songCount ?? 0;
  return {
    info,
    tracks,
    total,
    hasMore: rawSongs.length >= ARTIST_PAGE_SIZE,
  };
}
