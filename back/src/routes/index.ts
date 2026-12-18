import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { householdsRouter } from './households.js';
import { invitesRouter } from './invites.js';
import { meRouter } from './me.js';

// /api/v1 아래 모든 API는 인증이 필요해요. (인증 → 가족 확인 → zod 검증 → 처리, TS §8)
export function apiV1Router(config: AppConfig) {
  const router = Router();
  router.use(requireAuth(config));

  router.use('/me', meRouter());
  router.use('/households', householdsRouter());
  router.use('/invites', invitesRouter());

  return router;
}
