import { z } from 'zod';

// 계정 탈퇴·가족 삭제의 확인 단계 (PRD A-7·A-8, TS §6.5)

/** 계정 탈퇴 때 그대로 입력해야 하는 확인 문구 */
export const LEAVE_CONFIRM_PHRASE = '탈퇴합니다';

// DELETE /api/v1/me
export const deleteMeBody = z.strictObject({
  confirm: z.literal(LEAVE_CONFIRM_PHRASE, { message: `확인 문구로 "${LEAVE_CONFIRM_PHRASE}"를 입력해 주세요.` }),
});

// DELETE /api/v1/household: 가족 이름을 다시 입력해요 (비교는 라우터에서).
export const deleteHouseholdBody = z.strictObject({
  name: z.string().trim().min(1, '가족 이름을 입력해 주세요.').max(50),
});
