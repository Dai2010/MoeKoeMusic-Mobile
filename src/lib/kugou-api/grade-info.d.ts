import type { MobileApiResult, UseAxios } from './types';

export declare function gradeInfo(
  params: Record<string, unknown> | undefined,
  useAxios: UseAxios
): Promise<MobileApiResult>;
