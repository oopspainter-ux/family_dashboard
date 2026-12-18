// 간단한 로그. 토큰·비밀번호·iCal 주소·API 키를 남기지 않도록
// 요청 로그에는 메서드·경로(쿼리 문자열 제외)·상태·시간만 적어요 (TS §8.1).
type Level = 'info' | 'warn' | 'error';

let silent = false;
export function setLogSilent(value: boolean) {
  silent = value;
}

export function log(level: Level, message: string, fields: Record<string, unknown> = {}) {
  if (silent) return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}
