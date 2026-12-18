import cors from 'cors';
import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import type { AppConfig } from '../config.js';
import { AppError } from '../lib/errors.js';

export const BODY_LIMIT = '100kb';

// 보안 헤더 (helmet 기본값). API 서버라 HTML을 내보내지 않아요.
export function securityHeaders(): RequestHandler {
  return helmet();
}

// CORS: ALLOWED_ORIGINS에 있는 주소만 허용해요.
// Origin 헤더가 없는 요청(서버 간 호출, Render 헬스 체크, curl)은 브라우저 요청이 아니라 그대로 통과시켜요.
// 허용되지 않은 Origin은 허용 헤더 없이 403으로 거절해요 (CL S-81).
export function corsPolicy(config: AppConfig): RequestHandler {
  const allowed = new Set(config.allowedOrigins);
  return cors({
    origin(origin, callback) {
      if (!origin || allowed.has(origin)) return callback(null, true);
      callback(new AppError(403, 'CORS_NOT_ALLOWED', '허용되지 않은 출처의 요청이에요.'));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
}

// JSON 본문만 받고 크기를 제한해요 (TS §8.1, CL S-85). 넘치면 body-parser가 413 오류를 내요.
export function jsonBody(): RequestHandler {
  return express.json({ limit: BODY_LIMIT });
}

// API 응답은 가족 데이터라 브라우저·프록시에 저장하지 않게 해요 (WU-15 보안 검토, WU-09 인계 메모).
// 로그아웃 뒤 같은 기기에서 캐시로 이전 응답이 보이거나, ETag 304로 다시 쓰이는 일을 막아요.
export function noStore(): RequestHandler {
  return (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
}
