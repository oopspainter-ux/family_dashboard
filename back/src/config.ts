import { z } from 'zod';

// 환경 변수 검증. 값이 잘못되면 서버를 띄우지 않아요.
// SUPABASE_SECRET_KEY는 여기서 읽지 않아요: secret 키는 services/admin(WU-08)에서만 읽어요.
// NEIS_API_KEY(비밀)는 읽어서 services/neis에만 넘겨요. 비어 있으면 학교 검색·급식만 "설정 안 됨"으로 응답해요.
// AIRKOREA_API_KEY(비밀, 공공데이터포털 키)는 services/airkorea·kma에만 넘겨요. 비어 있으면 날씨·미세먼지 칸만 "불러오지 못함"이에요.
const originSchema = z
  .url()
  .refine((value) => new URL(value).origin === value, { message: '경로 없이 origin만 적어요 (예: http://localhost:5173)' });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(originSchema)),
  NEIS_API_KEY: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),
  AIRKOREA_API_KEY: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),
});

export type AppConfig = {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  supabaseUrl: string;
  supabasePublishableKey: string;
  allowedOrigins: string[];
  /** 비밀 값. 로그·응답에 넣지 않아요. */
  neisApiKey?: string;
  /** 비밀 값. 로그·응답에 넣지 않아요. */
  airKoreaApiKey?: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // 값은 출력하지 않고 어떤 변수가 문제인지만 알려요.
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))].join(', ');
    throw new Error(`환경 변수가 올바르지 않아요: ${names} (back/.env.example 참고)`);
  }
  const value = parsed.data;
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    supabaseUrl: value.SUPABASE_URL,
    supabasePublishableKey: value.SUPABASE_PUBLISHABLE_KEY,
    allowedOrigins: value.ALLOWED_ORIGINS,
    neisApiKey: value.NEIS_API_KEY,
    airKoreaApiKey: value.AIRKOREA_API_KEY,
  };
}
