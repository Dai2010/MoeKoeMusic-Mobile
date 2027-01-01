import {
  detectAudioQuality,
  pickNumber,
  pickStringLike,
  pickText,
  toRecord,
  toRecords,
} from '@/lib/api-parse';
import { mobileApi } from '@/lib/kugou-api';
import type { PlayerTrack } from '@/features/player/types';
import { normalizeDurationMs, sizedImage, splitArtistTitle } from '@/lib/format';

export type RadioStation = {
  id: string;
  name: string;
  type: number;
  coverUrl: string | null;
  description: string;
  className: string;
};

export type RadioCategory = {
  id: string;
  name: string;
  stations: RadioStation[];
};

export type RadioSongsPage = {
  tracks: PlayerTrack[];
  hasMore: boolean;
  total: number;
};

function mapStation(item: Record<string, unknown>): RadioStation | null {
  const id = pickStringLike(item.fmid);
  if (!id) {
    return null;
  }

  return {
    id,
    name: pickText(item.fmname) || '未命名电台',
    type: pickNumber(item.fmtype, item.fm_type, 2),
    coverUrl: sizedImage(pickText(item.imgurl), 320),
    description: pickText(item.description, item.classname),
    className: pickText(item.classname),
  };
}

function mapStationList(value: unknown): RadioStation[] {
  return toRecords(value)
    .map(mapStation)
    .filter((station): station is RadioStation => Boolean(station));
}

function assertSuccessBody(body: Record<string, unknown>, message: string): void {
  if (pickNumber(body.status) === 1) {
    return;
  }

  throw new Error(pickText(body.msg, body.error_msg, body.message) || message);
}

export async function fetchRecommendedRadios(): Promise<RadioStation[]> {
  const response = await mobileApi.fm_recommend({});
  const body = toRecord(response.body);
  assertSuccessBody(body, '推荐电台加载失败');
  return mapStationList(body.data);
}

export async function fetchRadioClasses(): Promise<RadioCategory[]> {
  const response = await mobileApi.fm_class({});
  const body = toRecord(response.body);
  assertSuccessBody(body, '电台分类加载失败');

  const data = toRecord(body.data);
  return toRecords(data.class_list)
    .map((record) => {
      const id = pickStringLike(record.classid);
      const name = pickText(record.classname);
      if (!id || !name) {
        return null;
      }

      return {
        id,
        name,
        stations: mapStationList(record.fmlist),
      };
    })
    .filter((category): category is RadioCategory => Boolean(category));
}

function mapFmSong(item: Record<string, unknown>): PlayerTrack | null {
  const hash = pickText(item.hash, item.hash_128);
  if (!hash) {
    return null;
  }

  const { artist, title } = splitArtistTitle(pickText(item.name, item.filename));
  const trans = toRecord(item.trans_param);

  return {
    hash,
    title: title || '未知歌曲',
    artist: artist || pickText(item.author_name) || '未知歌手',
    coverUrl: sizedImage(pickText(trans.union_cover, item.cover), 480),
    albumId: pickStringLike(item.album_id) || undefined,
    albumAudioId:
      pickStringLike(item.album_audio_id, item.mixsongid, item.MixSongID) || undefined,
    durationMs: normalizeDurationMs(item.time) || undefined,
    quality: detectAudioQuality(item),
  };
}

/** 上游 fm_songs 需要 fmtype/fmoffset/fmsize 传字符串，否则模块会按逗号拆分字符串报错。 */
export async function fetchRadioSongs(fmid: string, page = 1): Promise<RadioSongsPage> {
  if (!fmid || page > 1) {
    return { tracks: [], hasMore: false, total: 0 };
  }

  const response = await mobileApi.fm_songs({
    fmid: String(fmid),
    fmtype: '2',
    fmoffset: '',
    fmsize: '50',
  });
  const body = toRecord(response.body);
  assertSuccessBody(body, '电台歌曲加载失败');

  const tracks = toRecords(body.data)
    .flatMap((group) => toRecords(toRecord(group).songs))
    .map((song) => mapFmSong(song))
    .filter((track): track is PlayerTrack => Boolean(track));

  return { tracks, hasMore: false, total: tracks.length };
}
