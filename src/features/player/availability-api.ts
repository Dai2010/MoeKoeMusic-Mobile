import { pickNumber, pickText, toRecord, toRecords } from '@/lib/api-parse';
import { bootstrapMobileApi, mobileApi } from '@/lib/kugou-api';

const PRIVILEGE_BATCH_SIZE = 100;

export type TrackAvailabilityResult = {
  /** 无版权/地区受限、无法播放的 hash（大写）。 */
  unavailable: Set<string>;
  /** 本次确实拿到结果的 hash（大写）；请求失败的批次不缓存。 */
  checked: Set<string>;
};

/** 批量查询歌曲版权状态：status 非 1 且不是 VIP 付费的视为无版权不可播。 */
export async function fetchTrackAvailability(
  hashes: string[]
): Promise<TrackAvailabilityResult> {
  const unique = [...new Set(hashes.map((hash) => hash.toUpperCase()).filter(Boolean))];
  const unavailable = new Set<string>();
  const checked = new Set<string>();
  if (!unique.length) {
    return { unavailable, checked };
  }

  await bootstrapMobileApi();
  for (let start = 0; start < unique.length; start += PRIVILEGE_BATCH_SIZE) {
    const chunk = unique.slice(start, start + PRIVILEGE_BATCH_SIZE);
    try {
      const response = await mobileApi.privilege_lite({ hash: chunk.join(',') });
      const items = toRecords(toRecord(response.body).data);
      for (const item of items) {
        const hash = pickText(item.hash).toUpperCase();
        if (!hash) {
          continue;
        }
        checked.add(hash);
        if (pickNumber(item.status) !== 1 && pickNumber(item.pay_type) !== 1) {
          unavailable.add(hash);
        }
      }
    } catch {
      // 查询失败时保持原状态，不把歌曲误标为无版权。
    }
  }
  return { unavailable, checked };
}
