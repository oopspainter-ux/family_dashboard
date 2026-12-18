import { inject } from 'vitest';
import { setLogSilent } from '../src/lib/logger.js';

// 테스트용 환경 변수. 로컬 Supabase 값을 쓰고, 허용 Origin은 테스트용 고정값이에요.
const env = inject('supabaseEnv');
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = env.apiUrl;
process.env.SUPABASE_PUBLISHABLE_KEY = env.publishableKey;
process.env.TEST_DB_URL = env.dbUrl;
// 로컬 secret 키: 앱의 services/admin만 읽어요 (테스트 코드는 쓰지 않아요).
process.env.SUPABASE_SECRET_KEY = env.secretKey;
process.env.ALLOWED_ORIGINS = 'http://localhost:5173';

setLogSilent(true);
