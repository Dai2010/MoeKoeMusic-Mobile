import { pickNumber, pickStringLike, pickText, toRecord, toRecords } from '@/lib/api-parse';
import { mobileApi } from '@/lib/kugou-api';
import { createRequest, getPlatformAppCredentials, signParamsKey } from '@/lib/kugou-api/runtime';
import { getSessionSnapshot } from '@/lib/kugou-api/session';

const SONG_COMMENT_CODE = 'fc4be23b4e972707f36b8a828a93ba8a';
const COMMENT_HOST = 'm.comment.service.kugou.com';

export type CommentImage = {
  url: string;
  width?: number;
  height?: number;
};

export type SongComment = {
  id: string;
  specialChildId: string;
  specialChildName: string;
  userName: string;
  userPic: string | null;
  timeText: string;
  content: string;
  likeCount: number;
  replyCount: number;
  images: CommentImage[];
};

export type SongCommentPage = {
  comments: SongComment[];
  total: number;
  hasMore: boolean;
  specialId: string;
  name: string;
};

export type CommentReplyPage = {
  replies: SongComment[];
  hasMore: boolean;
};

export type SendSongCommentParams = {
  mixsongid: string;
  content: string;
  specialId?: string;
  name?: string;
  title?: string;
};

export type SendFloorReplyParams = {
  mixsongid: string;
  specialId: string;
  tid: string;
  name?: string;
  content: string;
};

function parseImages(value: unknown): CommentImage[] {
  return toRecords(value)
    .map((record) => {
      const width = pickNumber(record.width);
      const height = pickNumber(record.height);
      const image: CommentImage = { url: pickText(record.url) };
      if (width > 0) {
        image.width = width;
      }
      if (height > 0) {
        image.height = height;
      }
      return image;
    })
    .filter((image) => Boolean(image.url));
}

function mapComment(item: Record<string, unknown>): SongComment | null {
  const id = pickStringLike(item.id);
  const content = pickText(item.content);
  const images = parseImages(item.images);
  if (!id || (!content && !images.length)) {
    return null;
  }

  const like = toRecord(item.like);

  return {
    id,
    specialChildId: pickStringLike(item.special_child_id),
    specialChildName: pickText(item.special_child_name, item.song_show_text),
    userName: pickText(item.user_name, item.nickname) || '匿名用户',
    userPic: pickText(item.user_pic, item.avatar) || null,
    timeText: pickText(item.addtime, item.time),
    content,
    likeCount: pickNumber(like.count, like.likenum, item.like_count, item.like_num),
    replyCount: pickNumber(item.reply_num, item.comments_num, item.reply_count),
    images,
  };
}

function mapCommentList(value: unknown): SongComment[] {
  return toRecords(value)
    .map(mapComment)
    .filter((comment): comment is SongComment => Boolean(comment));
}

function assertSuccessBody(body: Record<string, unknown>, fallbackMessage: string): void {
  if (pickNumber(body.status) === 1) {
    return;
  }

  throw new Error(pickText(body.msg, body.message, body.error_msg) || fallbackMessage);
}

export async function fetchSongComments(params: {
  mixsongid: string;
  page?: number;
  pagesize?: number;
}): Promise<SongCommentPage> {
  const page = params.page ?? 1;
  const pagesize = params.pagesize ?? 20;

  if (!params.mixsongid) {
    return { comments: [], total: 0, hasMore: false, specialId: '', name: '' };
  }

  const response = await mobileApi.comment_music({
    mixsongid: params.mixsongid,
    page,
    pagesize,
  });
  const body = toRecord(response.body);
  assertSuccessBody(body, '评论加载失败');

  const comments = mapCommentList(body.list);
  const total = pickNumber(body.count, body.combine_count);
  const specialId = pickStringLike(body.childrenid) || comments[0]?.specialChildId || '';

  return {
    comments,
    total,
    hasMore: comments.length >= pagesize && (total <= 0 || page * pagesize < total),
    specialId,
    name: comments[0]?.specialChildName || '',
  };
}

export async function fetchCommentReplies(params: {
  mixsongid: string;
  specialId: string;
  tid: string;
  page?: number;
  pagesize?: number;
}): Promise<CommentReplyPage> {
  const page = params.page ?? 1;
  const pagesize = params.pagesize ?? 20;

  if (!params.specialId || !params.tid) {
    return { replies: [], hasMore: false };
  }

  const response = await mobileApi.comment_floor({
    special_id: params.specialId,
    mixsongid: params.mixsongid,
    tid: params.tid,
    page,
    pagesize,
  });
  const body = toRecord(response.body);
  assertSuccessBody(body, '回复加载失败');

  const replies = mapCommentList(body.list);
  const totalReplies = pickNumber(body.comments_num);

  return {
    replies,
    hasMore: replies.length >= pagesize && (totalReplies <= 0 || page * pagesize < totalReplies),
  };
}

function requireLoginCookie(): Record<string, string> {
  const cookie = getSessionSnapshot();
  if (!cookie.token || !cookie.userid || cookie.userid === '0') {
    throw new Error('请先登录');
  }

  return cookie;
}

async function resolveSongCommentTarget(
  mixsongid: string,
  knownSpecialId?: string,
  knownName?: string
): Promise<{ specialId: string; name: string }> {
  let specialId = knownSpecialId?.trim() ?? '';
  let name = knownName?.trim() ?? '';

  if (!specialId || !name) {
    const response = await mobileApi.comment_music({
      mixsongid,
      page: 1,
      pagesize: 1,
    });
    const body = toRecord(response.body);
    const first = toRecords(body.list)[0] ?? {};
    specialId = specialId || pickStringLike(body.childrenid, first.special_child_id);
    name = name || pickText(first.special_child_name, first.song_show_text);
  }

  return { specialId, name };
}

function compactQuery(query: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== undefined && value !== null && (typeof value !== 'string' || value !== '')
    )
  );
}

function getCommentIdentity(cookie: Record<string, string>) {
  return {
    clienttime: Math.floor(Date.now() / 1000),
    mid: cookie.KUGOU_API_MID ?? '',
    token: cookie.token ?? '',
    userid: cookie.userid ?? 0,
    dfid: cookie.dfid ?? '-',
    uuid: cookie.uuid ?? '-',
  };
}

function assertSendResult(response: { status: number; body: unknown }): void {
  const body = toRecord(response.body);
  if (pickNumber(body.status) === 1) {
    return;
  }

  throw new Error(
    pickText(body.msg, body.message, body.error_msg) || `评论发送失败（${pickNumber(body.status) || response.status}）`
  );
}

export async function sendSongComment(params: SendSongCommentParams): Promise<void> {
  const cookie = requireLoginCookie();
  const content = params.content.trim();
  if (!content) {
    throw new Error('评论内容不能为空');
  }
  if (!params.mixsongid) {
    throw new Error('这首歌暂不支持评论');
  }

  const target = await resolveSongCommentTarget(params.mixsongid, params.specialId, params.name);
  if (!target.specialId) {
    throw new Error('无法定位歌曲评论');
  }

  const { clienttime, mid, token, userid, dfid, uuid } = getCommentIdentity(cookie);
  const { appid, clientver } = getPlatformAppCredentials();
  const contentData = {
    content,
    album_audio_id: params.mixsongid,
    ...(params.title ? { title: params.title } : {}),
    images: [],
  };
  const data = JSON.stringify({ data: contentData });

  const response = await createRequest({
    url: '/index.php',
    method: 'POST',
    params: compactQuery({
      r: 'commentsv3/add',
      code: SONG_COMMENT_CODE,
      childrenid: target.specialId,
      childrenname: target.name,
      kugouid: userid,
      ver: 6,
      clienttoken: token,
      appid,
      clientver,
      mid,
      clienttime,
      key: signParamsKey(`${clienttime}${mid}${data}`),
      uuid,
      dfid,
    }),
    data,
    cookie,
    clearDefaultParams: true,
    notSignature: true,
    headers: {
      'x-router': COMMENT_HOST,
      'Content-Type': 'application/json; charset=UTF-8',
    },
  });

  assertSendResult(response);
}

export async function sendFloorReply(params: SendFloorReplyParams): Promise<void> {
  const cookie = requireLoginCookie();
  const content = params.content.trim();
  if (!content) {
    throw new Error('回复内容不能为空');
  }
  if (!params.mixsongid || !params.specialId || !params.tid) {
    throw new Error('无法回复该评论');
  }

  let name = params.name?.trim() ?? '';
  if (!name) {
    const target = await resolveSongCommentTarget(params.mixsongid, params.specialId);
    name = target.name;
  }

  const { clienttime, mid, token, userid, dfid, uuid } = getCommentIdentity(cookie);
  const { appid, clientver } = getPlatformAppCredentials();

  const response = await createRequest({
    url: '/index.php',
    method: 'POST',
    params: compactQuery({
      r: 'commentsv2/reply',
      code: SONG_COMMENT_CODE,
      childrenid: params.specialId,
      childrenname: name,
      kugouid: userid,
      ver: 6,
      clienttoken: token,
      appid,
      clientver,
      mid,
      clienttime,
      key: signParamsKey(`${clienttime}${mid}`),
      uuid,
      dfid,
      content,
      tid: params.tid,
      is_t: 1,
      pid: 0,
    }),
    cookie,
    clearDefaultParams: true,
    notSignature: true,
    headers: {
      'x-router': COMMENT_HOST,
    },
  });

  assertSendResult(response);
}
