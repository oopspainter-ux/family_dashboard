import type { RequestHandler } from 'express';
import { log } from '../lib/logger.js';

// 요청 로그: 메서드, 경로(쿼리 문자열 제외), 상태 코드, 걸린 시간만 남겨요.
// 헤더(Authorization)·본문·쿼리는 토큰·비밀번호·iCal 주소가 들어갈 수 있어서 적지 않아요.
export function requestLogger(): RequestHandler {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      log('info', 'request', {
        method: req.method,
        path: req.baseUrl + req.path,
        status: res.statusCode,
        ms: Math.round(ms),
      });
    });
    next();
  };
}
