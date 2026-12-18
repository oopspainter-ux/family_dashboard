import { z } from 'zod';
import { isoDate } from './common.js';

// 대시보드 입력 (WU-07). date를 빼면 가족 시간대의 오늘이에요.
export const dashboardQuery = z.strictObject({
  date: isoDate.optional(),
});
