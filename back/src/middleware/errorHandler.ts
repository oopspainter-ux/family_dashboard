import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { AppConfig } from '../config.js';
import { AppError } from '../lib/errors.js';
import { log } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', '찾을 수 없는 경로예요.'));
};

type BodyParserError = Error & { type?: string; status?: number };

function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return new AppError(
      400,
      'VALIDATION_ERROR',
      '입력값을 확인해 주세요.',
      err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  const bodyErr = err as BodyParserError;
  if (bodyErr?.type === 'entity.too.large') return new AppError(413, 'PAYLOAD_TOO_LARGE', '요청 본문이 너무 커요.');
  if (bodyErr?.type === 'entity.parse.failed') return new AppError(400, 'INVALID_JSON', 'JSON 형식이 올바르지 않아요.');
  if (bodyErr?.type === 'encoding.unsupported' || bodyErr?.type === 'charset.unsupported') {
    return new AppError(415, 'UNSUPPORTED_ENCODING', '지원하지 않는 인코딩이에요.');
  }
  return null;
}

// 공통 오류 처리. 응답에는 스택·SQL·파일 경로를 절대 넣지 않아요 (CL S-84).
// 개발 환경에서는 원인 파악을 위해 서버 로그에만 스택을 남겨요.
export function errorHandler(config: AppConfig): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const known = toAppError(err);
    const appError = known ?? new AppError(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.');

    if (!known || appError.status >= 500) {
      const e = err as Error;
      log('error', 'unhandled error', {
        method: req.method,
        path: req.baseUrl + req.path,
        name: e?.name,
        ...(config.nodeEnv === 'production' ? {} : { detail: e?.message, stack: e?.stack }),
      });
    }

    if (res.headersSent) return;
    res.status(appError.status).json({
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details !== undefined ? { details: appError.details } : {}),
      },
    });
  };
}
