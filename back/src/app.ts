import express from 'express';

// 앱 생성만 담당해요. 서버 실행(listen)은 index.ts에서 해요 (테스트에서 앱만 불러 쓰기 위해).
export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  return app;
}
