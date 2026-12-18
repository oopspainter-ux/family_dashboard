import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { Request, RequestHandler } from 'express';
import type { AppConfig } from '../config.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { createUserClient, createVerifierClient } from '../lib/supabase.js';
import type { AuthContext } from '../types/express.js';

// JWT 모양(base64url 세 덩어리)만 먼저 걸러서, 이상한 값은 Supabase에 보내지도 않아요.
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const MAX_TOKEN_LENGTH = 8192;

// 인증 미들웨어: Bearer 토큰을 auth.getClaims로 검증하고,
// 그 토큰을 넣은 Supabase 클라이언트를 req.auth에 붙여요 (TS §5.1).
export function requireAuth(config: AppConfig): RequestHandler {
  const verifier = createVerifierClient(config);

  return async (req, _res, next) => {
    const header = req.get('authorization') ?? '';
    const match = header.length <= MAX_TOKEN_LENGTH + 7 ? BEARER_PATTERN.exec(header) : null;
    if (!match) return next(unauthorized());
    const token = match[1];

    const { data, error } = await verifier.auth.getClaims(token);
    if (error) {
      if (isAuthRetryableFetchError(error)) {
        return next(new AppError(503, 'AUTH_UNAVAILABLE', '인증 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.'));
      }
      return next(unauthorized());
    }

    const claims = data?.claims;
    // 로그인한 사용자 토큰만 받아요 (anon·service_role 토큰 거절).
    if (!claims || typeof claims.sub !== 'string' || !claims.sub || claims.role !== 'authenticated') {
      return next(unauthorized());
    }

    req.auth = {
      userId: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      supabase: createUserClient(config, token),
    };
    next();
  };
}

export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw new Error('requireAuth must run before this handler');
  return req.auth;
}
