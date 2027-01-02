import { pickNumber, toRecord } from '@/lib/api-parse';
import { bootstrapMobileApi, getApiSession } from '@/lib/kugou-api';
import { gradeInfo } from '@/lib/kugou-api/grade-info';
import { createMobileRequest } from '@/lib/kugou-api/use-axios';

export type ListenGrade = {
  /** 服务端累计听歌秒数。 */
  seconds: number;
  /** 当前听歌等级。 */
  level: number;
  /** 当前等级积分。 */
  currentPoint: number;
  /** 当前等级起始积分。 */
  gradePoint: number;
  /** 下一等级。 */
  nextGrade: number;
  /** 下一等级所需积分。 */
  nextGradePoint: number;
};

function getLoginSession(): Record<string, string> | null {
  const session = getApiSession();
  if (!session.userid || session.userid === '0' || !session.token) {
    return null;
  }
  return session;
}

function parseGradeResponse(response: unknown): ListenGrade | null {
  const result = toRecord(response);
  const body = toRecord(result.body);
  const data = toRecord(body.data);
  if (!Object.keys(data).length) {
    return null;
  }

  const seconds = pickNumber(data.d_sec);
  const level = pickNumber(data.p_grade);

  return {
    seconds: Math.max(0, Math.round(seconds)),
    level: Math.max(0, Math.round(level)),
    currentPoint: Math.max(0, pickNumber(data.p_current_point)),
    gradePoint: Math.max(0, pickNumber(data.p_grade_point)),
    nextGrade: Math.max(0, pickNumber(data.p_next_grade)),
    nextGradePoint: Math.max(0, pickNumber(data.p_next_grade_point)),
  };
}

/** 查询账号当前累计听歌时长、等级与积分。未登录返回 null。 */
export async function fetchListenGrade(): Promise<ListenGrade | null> {
  if (!getLoginSession()) {
    return null;
  }
  await bootstrapMobileApi();
  const session = getLoginSession();
  if (!session) {
    return null;
  }

  try {
    const response = await gradeInfo({ ...session, cookie: session }, createMobileRequest);
    return parseGradeResponse(response);
  } catch {
    return null;
  }
}

/** 上报本次新增听歌秒数；dSec 为上报前的累计基线，服务端按 diffSec 记账。 */
export async function reportListenGrade(
  dSec: number,
  diffSec: number
): Promise<ListenGrade | null> {
  if (!getLoginSession()) {
    return null;
  }
  await bootstrapMobileApi();
  const session = getLoginSession();
  if (!session) {
    return null;
  }

  try {
    const response = await gradeInfo(
      {
        ...session,
        cookie: session,
        d_sec: Math.max(0, Math.floor(dSec)),
        diff_sec: Math.max(0, Math.floor(diffSec)),
      },
      createMobileRequest
    );
    return parseGradeResponse(response);
  } catch {
    return null;
  }
}
