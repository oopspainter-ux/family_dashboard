import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import type { ExternalServices } from '../services/index.js';
import { calendarFeedsRouter } from './calendarFeeds.js';
import { choresRouter } from './chores.js';
import { dashboardRouter } from './dashboard.js';
import {
  academiesRouter,
  anniversariesRouter,
  eventsRouter,
  listsRouter,
  memosRouter,
  suppliesRouter,
  timetableRouter,
} from './features.js';
import { externalRouter } from './external.js';
import { householdRouter } from './household.js';
import { householdsRouter } from './households.js';
import { invitesRouter } from './invites.js';
import { meRouter } from './me.js';
import { mealsRouter } from './meals.js';
import { membersRouter } from './members.js';

// /api/v1 아래 모든 API는 인증이 필요해요. (인증 → 가족 확인 → zod 검증 → 처리, TS §8)
export function apiV1Router(config: AppConfig, services: ExternalServices) {
  const router = Router();
  router.use(requireAuth(config));

  router.use('/me', meRouter());
  router.use('/households', householdsRouter());
  router.use('/invites', invitesRouter());

  // 기능 CRUD (WU-05)
  router.use('/household', householdRouter());
  router.use('/members', membersRouter());
  router.use('/events', eventsRouter());
  router.use('/timetable', timetableRouter());
  router.use('/supplies', suppliesRouter());
  router.use('/academies', academiesRouter());
  router.use('/chores', choresRouter());
  router.use('/meals', mealsRouter());
  router.use('/lists', listsRouter());
  router.use('/memos', memosRouter());
  router.use('/anniversaries', anniversariesRouter());

  // 외부 연동 (WU-06): /weather, /geocode, /schools
  router.use('/calendar-feeds', calendarFeedsRouter());
  router.use(externalRouter(services));

  // 대시보드 집계 (WU-07)
  router.use('/dashboard', dashboardRouter(services));

  return router;
}
