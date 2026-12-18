import { z } from 'zod';

// DB 제약과 같은 규칙 (households.name: 앞뒤 공백 제외 1~50자)
export const createHouseholdBody = z.strictObject({
  name: z.string().trim().min(1, '가족 이름을 적어 주세요.').max(50, '가족 이름은 50자까지예요.'),
});

// 초대 코드: 12자. 사용자가 공백·하이픈을 섞어 적어도 DB 함수가 무시해요. 길이만 넉넉히 제한해요.
export const joinHouseholdBody = z.strictObject({
  code: z.string().trim().min(1, '초대 코드를 적어 주세요.').max(64, '초대 코드가 너무 길어요.'),
});

// 본문이 필요 없는 요청: 아무 필드도 받지 않아요.
export const emptyBody = z.strictObject({});
