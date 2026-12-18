import express from 'express';
import { type AppConfig, loadConfig } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { corsPolicy, jsonBody, noStore, securityHeaders } from './middleware/security.js';
import { apiV1Router } from './routes/index.js';
import { type AdminService, createAdminService } from './services/admin.js';
import { createExternalServices, type ExternalServices } from './services/index.js';

// 앱 생성만 담당해요. 서버 실행(listen)은 index.ts에서 해요 (테스트에서 앱만 불러 쓰기 위해).
// 외부 연동 서비스는 테스트에서 가짜 응답을 쓰도록 바꿔 넣을 수 있어요.
// admin(탈퇴·가족 삭제)은 secret 키를 services/admin 안에서만 읽어요.
export function createApp(
  config: AppConfig = loadConfig(),
  services: ExternalServices = createExternalServices({ neisApiKey: config.neisApiKey, airKoreaApiKey: config.airKoreaApiKey }),
  admin: AdminService = createAdminService(config.supabaseUrl),
) {
  const app = express();
  app.disable('x-powered-by');
  // Render 같은 프록시 뒤에서 실제 프로토콜·IP를 읽기 위해 (프록시 1단계만 믿어요)
  app.set('trust proxy', 1);

  app.use(securityHeaders());
  app.use(requestLogger());
  app.use(corsPolicy(config));
  app.use(jsonBody());

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/v1', noStore(), apiV1Router(config, services, admin));

  app.use(notFoundHandler);
  app.use(errorHandler(config));

  return app;
}
