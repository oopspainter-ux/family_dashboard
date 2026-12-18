import { inject } from 'vitest';
import { setLogSilent } from '../src/lib/logger.js';

// 테스트용 환경 변수. 로컬 Supabase 값을 쓰고, 허용 Origin은 테스트용 고정값이에요.
const env = inject('supabaseEnv');
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = env.apiUrl;
process.env.SUPABASE_PUBLISHABLE_KEY = env.publishableKey;
process.env.TEST_DB_URL = env.dbUrl;
process.env.ALLOWED_ORIGINS = 'http://localhost:5173';

setLogSilent(true);
