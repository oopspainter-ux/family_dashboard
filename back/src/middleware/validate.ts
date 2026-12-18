import type { Request, RequestHandler } from 'express';
import type { z } from 'zod';

// zod 검증 도우미. 실패하면 ZodError를 넘기고, 오류 처리기가 400 VALIDATION_ERROR로 바꿔요.
// 검증을 통과한 값만 req.valid에 담아요. 핸들러는 req.body·req.query 대신 이 값을 써요.
type Schemas = { body?: z.ZodType; query?: z.ZodType; params?: z.ZodType };

declare global {
  namespace Express {
    interface Request {
      valid?: { body?: unknown; query?: unknown; params?: unknown };
    }
  }
}

export function validate(schemas: Schemas): RequestHandler {
  return (req, _res, next) => {
    try {
      req.valid = {
        body: schemas.body ? schemas.body.parse(req.body ?? {}) : undefined,
        query: schemas.query ? schemas.query.parse(req.query) : undefined,
        params: schemas.params ? schemas.params.parse(req.params) : undefined,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function validBody<S extends z.ZodType>(req: Request, _schema: S): z.infer<S> {
  return req.valid?.body as z.infer<S>;
}
export function validQuery<S extends z.ZodType>(req: Request, _schema: S): z.infer<S> {
  return req.valid?.query as z.infer<S>;
}
export function validParams<S extends z.ZodType>(req: Request, _schema: S): z.infer<S> {
  return req.valid?.params as z.infer<S>;
}
