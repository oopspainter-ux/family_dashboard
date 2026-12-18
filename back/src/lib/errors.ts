// API 오류. 응답은 { error: { code, message } } 형식이에요 (TS §8).
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const unauthorized = () => new AppError(401, 'UNAUTHORIZED', '로그인이 필요해요.');
export const forbidden = (message = '이 작업을 할 권한이 없어요.') => new AppError(403, 'FORBIDDEN', message);
