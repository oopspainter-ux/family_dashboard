import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import type { AdminService } from '../services/admin.js';

// secret 키가 설정되지 않은 서버에서는 탈퇴·가족 삭제를 시작하지 않아요 (중간에 멈추는 것을 막기 위해).
export function requireAdminService(admin: AdminService): RequestHandler {
  return (_req, _res, next) => {
    if (!admin.available) {
      return next(new AppError(503, 'ADMIN_UNAVAILABLE', '지금은 이 작업을 할 수 없어요. 잠시 후 다시 시도해 주세요.'));
    }
    next();
  };
}
