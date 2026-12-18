import express from 'express';
import { type AppConfig, loadConfig } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { corsPolicy, jsonBody, securityHeaders } from './middleware/security.js';
import { apiV1Router } from './routes/index.js';

// 앱 생성만 담당해요. 서버 실행(listen)은 index.ts에서 해요 (테스트에서 앱만 불러 쓰기 위해).
export function createApp(config: AppConfig = loadConfig()) {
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

  app.use('/api/v1', apiV1Router(config));

  app.use(notFoundHandler);
  app.use(errorHandler(config));

  return app;
}
