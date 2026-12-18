import { z } from 'zod';
import { atLeastOne, text } from './common.js';

// 구성원 (household_members). role·user_id·household_id는 본문으로 받지 않아요.
// 학교 정보(NEIS 코드·학교 이름)는 아이에게만 넣을 수 있어요 (DB check 제약).

const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, '색은 #RRGGBB 형식이에요.');
const code = (label: string) => z.string().trim().min(1, `${label}을(를) 적어 주세요.`).max(20).nullable();

const memberShape = {
  display_name: text(30, '이름'),
  color,
  neis_office_code: code('교육청 코드'),
  neis_school_code: code('학교 코드'),
  school_name: z.string().trim().min(1).max(100).nullable(),
};

/** 아이 프로필 추가 (관리자). 부모는 초대 코드로만 합류해요. */
export const childCreate = z.strictObject({
  ...memberShape,
  color: color.optional(),
  neis_office_code: memberShape.neis_office_code.optional(),
  neis_school_code: memberShape.neis_school_code.optional(),
  school_name: memberShape.school_name.optional(),
});

/** 이름·색·학교 연결 수정 (관리자는 누구나, 부모는 본인만) */
export const memberUpdate = atLeastOne(z.strictObject(memberShape).partial());
