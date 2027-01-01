import { pickNumber, pickStringLike, pickText, toRecord, toRecords } from '@/lib/api-parse';
import { sizedImage } from '@/lib/format';
import { bootstrapMobileApi, mobileApi } from '@/lib/kugou-api';

export type FollowedArtist = {
  id: string;
  name: string;
  avatarUrl: string | null;
};

function mapFollowRecord(item: Record<string, unknown>): FollowedArtist | null {
  // 与桌面端一致：source == 7 是关注的歌手，普通关注用户没有 singerid。
  const id = pickStringLike(item.singerid);
  if (!id || pickNumber(item.source) !== 7) {
    return null;
  }

  const name = pickText(item.nickname, item.singername, item.author_name, item.name);
  if (!name) {
    return null;
  }

  const rawPic = pickText(item.pic, item.avatar, item.img);
  return {
    id,
    name,
    avatarUrl: sizedImage(rawPic.replace('/100/', '/480/'), 240),
  };
}

export async function fetchFollowedArtists(): Promise<FollowedArtist[]> {
  await bootstrapMobileApi();
  const response = await mobileApi.user_follow({});
  const body = toRecord(response.body);
  const data = toRecord(body.data);
  const lists = data.lists;

  if (pickNumber(body.status) !== 1 && !Array.isArray(lists)) {
    throw new Error(
      pickText(body.error, body.errmsg, body.msg, body.message) || '获取关注歌手失败'
    );
  }

  const seen = new Set<string>();
  const artists: FollowedArtist[] = [];
  for (const record of toRecords(lists)) {
    const artist = mapFollowRecord(record);
    if (artist && !seen.has(artist.id)) {
      seen.add(artist.id);
      artists.push(artist);
    }
  }
  return artists;
}

export async function followArtist(artistId: string): Promise<void> {
  await bootstrapMobileApi();
  const response = await mobileApi.artist_follow({ id: artistId });
  const body = toRecord(response.body);
  if (pickNumber(body.status) !== 1) {
    throw new Error(
      pickText(body.error, body.errmsg, body.msg, body.message) || '关注失败'
    );
  }
}

export async function unfollowArtist(artistId: string): Promise<void> {
  await bootstrapMobileApi();
  const response = await mobileApi.artist_unfollow({ id: artistId });
  const body = toRecord(response.body);
  if (pickNumber(body.status) !== 1) {
    throw new Error(
      pickText(body.error, body.errmsg, body.msg, body.message) || '取消关注失败'
    );
  }
}
