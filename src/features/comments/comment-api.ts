import { Buffer } from 'buffer';

import { pickNumber, pickStringLike, pickText, toRecord, toRecords } from '@/lib/api-parse';
import { mobileApi } from '@/lib/kugou-api';
import {
  createRequest,
  cryptoMd5,
  getPlatformAppCredentials,
  signatureAndroidParams,
  signParamsKey,
} from '@/lib/kugou-api/runtime';
import { getSessionSnapshot } from '@/lib/kugou-api/session';

const SONG_COMMENT_CODE = 'fc4be23b4e972707f36b8a828a93ba8a';
const COMMENT_HOST = 'm.comment.service.kugou.com';
const COMMENT_IMAGE_BUCKET = 'cmtimg';
const COMMENT_IMAGE_VERIFY_KEY = '7915f8a960727876';
const COMMENT_IMAGE_AUTH_URL = 'https://gateway.kugou.com/bsstrackercdngz/v1/upload/auth';
const COMMENT_IMAGE_UPLOAD_URL = 'https://bssul.service.kugou.com/v3/upload';
const MAX_COMMENT_IMAGE_BYTES = 10 * 1024 * 1024;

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
  isReply: boolean;
  parentId: string;
  replyToUserId: string;
  replyToName: string;
  liked: boolean;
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
  images?: CommentImage[];
};

export type SendFloorReplyParams = {
  mixsongid: string;
  specialId: string;
  tid: string;
  name?: string;
  content: string;
  pid?: string;
  replyUserName?: string;
  replyContent?: string;
};

export type UploadCommentImageParams = {
  base64: string;
  mimeType?: string;
  width?: number;
  height?: number;
};

export type CommentLikeParams = {
  specialId: string;
  tid: string;
  cid?: string;
  reply?: boolean;
  liked: boolean;
};

const REPLY_QUOTE_MARKER = '//@';

function splitReplyQuote(content: string): { body: string; replyToName: string } {
  const markerIndex = content.lastIndexOf(REPLY_QUOTE_MARKER);
  if (markerIndex < 0) {
    return { body: content, replyToName: '' };
  }

  const quote = content.slice(markerIndex + REPLY_QUOTE_MARKER.length);
  const colonIndex = quote.indexOf(':');
  if (colonIndex <= 0) {
    return { body: content, replyToName: '' };
  }

  const replyToName = quote.slice(0, colonIndex).trim();
  const body = content.slice(0, markerIndex).trimEnd();
  if (!replyToName || !body) {
    return { body: content, replyToName: '' };
  }

  return { body, replyToName };
}

function normalizeSendImages(images: CommentImage[] | undefined) {
  return (images ?? [])
    .map((image) => {
      const url = image.url.trim();
      if (!/^https?:\/\//i.test(url)) {
        return null;
      }
      return {
        url,
        ...(image.width && image.width > 0 ? { width: Math.round(image.width) } : {}),
        ...(image.height && image.height > 0 ? { height: Math.round(image.height) } : {}),
        mark: 1,
        scalable: true,
      };
    })
    .filter((image): image is NonNullable<typeof image> => Boolean(image))
    .slice(0, 9);
}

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

function pickLikedFlag(...values: unknown[]): boolean {
  return values.some((value) => value === true || value === 'true' || pickNumber(value) > 0);
}

function mapComment(item: Record<string, unknown>): SongComment | null {
  const id = pickStringLike(item.id);
  const rawContent = pickText(item.content);
  const images = parseImages(item.images);
  if (!id || (!rawContent && !images.length)) {
    return null;
  }

  const isReply = pickNumber(item.is_reply) === 1;
  const parsed = isReply ? splitReplyQuote(rawContent) : { body: rawContent, replyToName: '' };
  const parentPid = pickNumber(item.pid);
  const like = toRecord(item.like);

  return {
    id,
    specialChildId: pickStringLike(item.special_child_id),
    specialChildName: pickText(item.special_child_name, item.song_show_text),
    userName: pickText(item.user_name, item.nickname) || '匿名用户',
    userPic: pickText(item.user_pic, item.avatar) || null,
    timeText: pickText(item.addtime, item.time),
    content: parsed.body,
    isReply,
    parentId: parentPid > 0 ? String(parentPid) : '',
    replyToUserId: pickStringLike(item.puser_id),
    replyToName: parsed.replyToName,
    liked: pickLikedFlag(
      like.haslike,
      like.islike,
      like.is_like,
      item.haslike,
      item.islike,
      item.is_like
    ),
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
  const images = normalizeSendImages(params.images);
  if (!content && !images.length) {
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
    images,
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
  const pid = params.pid?.trim() || '0';
  const replyUserName = params.replyUserName?.trim() ?? '';
  const replyContent = params.replyContent ?? '';
  const taggedContent =
    replyUserName && replyContent && !content.includes(REPLY_QUOTE_MARKER)
      ? `${content}${REPLY_QUOTE_MARKER}${replyUserName}:${replyContent}`
      : content;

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
      content: taggedContent,
      tid: params.tid,
      is_t: pid === '0' ? 1 : 0,
      pid: Number(pid) || 0,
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

export async function setCommentLike(params: CommentLikeParams): Promise<void> {
  const cookie = requireLoginCookie();
  const tid = params.tid.trim();
  const cid = params.cid?.trim() || tid;
  if (!params.specialId || !tid) {
    throw new Error('无法点赞该评论');
  }

  const { clienttime, mid, token, userid, dfid, uuid } = getCommentIdentity(cookie);
  const { appid, clientver } = getPlatformAppCredentials();
  const isReply = Boolean(params.reply);
  const action = isReply
    ? params.liked
      ? 'commentsv2/addreplylike'
      : 'commentsv2/delreplylike'
    : params.liked
      ? 'commentsv2/addlike'
      : 'commentsv2/dellike';

  const response = await createRequest({
    url: '/index.php',
    method: 'POST',
    params: compactQuery({
      r: action,
      code: SONG_COMMENT_CODE,
      childrenid: params.specialId,
      cid,
      tid,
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

function decodeCommentImage(base64Input: string): { buffer: Buffer; ext: 'jpg' | 'png' | 'webp' } {
  const raw = base64Input.trim();
  if (!raw) {
    throw new Error('图片数据无效');
  }
  const comma = raw.startsWith('data:') ? raw.indexOf(',') : -1;
  const base64 = (comma >= 0 ? raw.slice(comma + 1) : raw).replace(/\s/g, '');
  if (!base64) {
    throw new Error('图片数据无效');
  }

  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) {
    throw new Error('图片数据无效');
  }
  if (buffer.length > MAX_COMMENT_IMAGE_BYTES) {
    throw new Error('图片不能超过 10MB');
  }

  const head = buffer.toString('hex', 0, 12).toLowerCase();
  if (head.startsWith('ffd8ff')) {
    return { buffer, ext: 'jpg' };
  }
  if (head.startsWith('89504e47')) {
    return { buffer, ext: 'png' };
  }
  if (head.startsWith('52494646') && buffer.toString('latin1', 8, 12) === 'WEBP') {
    return { buffer, ext: 'webp' };
  }
  throw new Error('仅支持 JPG、PNG、WebP 图片');
}

function uploadErrorMessage(error: unknown, fallback: string): string {
  const body = toRecord((error as { body?: unknown } | null)?.body);
  return pickText(body.msg, body.message, body.error_msg) || (error instanceof Error ? error.message : fallback);
}

function assertUploadBody(body: Record<string, unknown>, fallback: string): void {
  const errorCode = body.error_code;
  const hasErrorCode = errorCode !== undefined && errorCode !== null && pickNumber(errorCode) !== 0;
  if (pickNumber(body.status) !== 1 || hasErrorCode) {
    throw new Error(pickText(body.msg, body.message, body.error_msg) || fallback);
  }
}

async function requestCommentImageAuthorization(
  identity: ReturnType<typeof getCommentIdentity>
): Promise<string> {
  const { appid, clientver } = getPlatformAppCredentials();
  const params: Record<string, unknown> = {
    bucket: COMMENT_IMAGE_BUCKET,
    filename: '',
    method: 'POST',
    loginType: '1',
    extranet: '1',
    buVerifyCode: cryptoMd5(`${appid}${COMMENT_IMAGE_BUCKET}${COMMENT_IMAGE_VERIFY_KEY}`),
    userid: identity.userid,
    token: identity.token,
    version: clientver,
    dfid: identity.dfid,
    mid: identity.mid,
    uuid: identity.uuid,
    appid,
    clientver,
    clienttime: String(Math.floor(Date.now() / 1000)),
  };
  params.signature = signatureAndroidParams(params, '');
  const uploadUa = `Android15-AndroidPhone-${clientver}-201-0-UploadImageComment-wifi`;
  const response = await createRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/bsstrackercdngz/v1/upload/auth',
    method: 'GET',
    params,
    clearDefaultParams: true,
    notSignature: true,
    headers: {
      'User-Agent': uploadUa,
      'KG-RC': '1',
      'KG-Rec': '1',
    },
  });
  const body = toRecord(response.body);
  assertUploadBody(body, '获取图片上传授权失败');
  const authorization = pickText(toRecord(body.data).authorization);
  if (!authorization) {
    throw new Error('获取图片上传授权失败');
  }
  return authorization;
}

async function uploadCommentImageBuffer(
  identity: ReturnType<typeof getCommentIdentity>,
  image: { buffer: Buffer; ext: 'jpg' | 'png' | 'webp' },
  authorization: string
): Promise<string> {
  const { appid, clientver } = getPlatformAppCredentials();
  const params: Record<string, unknown> = {
    bucket: COMMENT_IMAGE_BUCKET,
    extendname: image.ext,
    authorization,
    use_ext: '1',
    body_empty: '1',
    userid: identity.userid,
    token: identity.token,
    dfid: identity.dfid,
    mid: identity.mid,
    uuid: identity.uuid,
    appid,
    clientver,
    clienttime: String(Math.floor(Date.now() / 1000)),
  };
  params.signature = signatureAndroidParams(params, '');
  const uploadUa = `Android15-AndroidPhone-${clientver}-201-0-UploadImageComment-wifi`;
  const response = await createRequest({
    baseURL: 'https://bssul.service.kugou.com',
    url: '/v3/upload',
    method: 'POST',
    params,
    data: image.buffer,
    clearDefaultParams: true,
    notSignature: true,
    headers: {
      Authorization: authorization,
      'Content-Type': 'image/*',
      'User-Agent': uploadUa,
      'KG-RC': '1',
      'KG-Rec': '1',
    },
  });
  const body = toRecord(response.body);
  assertUploadBody(body, '图片上传失败');
  const data = toRecord(body.data);
  const bucket = pickText(data['x-bss-bucket']);
  const filename = pickText(data['x-bss-filename']);
  if (!bucket || !filename) {
    throw new Error('图片上传失败');
  }
  return `https://${bucket}bssdl.kugou.com/${filename}`;
}

export async function uploadCommentImage(params: UploadCommentImageParams): Promise<CommentImage> {
  const cookie = requireLoginCookie();
  const identity = getCommentIdentity(cookie);
  const image = decodeCommentImage(params.base64);

  try {
    const authorization = await requestCommentImageAuthorization(identity);
    const url = await uploadCommentImageBuffer(identity, image, authorization);
    const result: CommentImage = { url };
    if (params.width && params.width > 0) {
      result.width = Math.round(params.width);
    }
    if (params.height && params.height > 0) {
      result.height = Math.round(params.height);
    }
    return result;
  } catch (error) {
    throw new Error(uploadErrorMessage(error, '图片上传失败'));
  }
}
