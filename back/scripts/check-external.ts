import 'dotenv/config';
import { createExternalServices } from '../src/services/index.js';

// 실제 외부 API 수동 확인 (WU-06 완료 조건 "실제 호출 1회").
//   npm --prefix back run check:external              날씨·대기질·지역 검색 + (키가 있으면) NEIS
//   npm --prefix back run check:external -- 인천송명   학교 이름을 바꿔서 확인
// NEIS 키는 back/.env 의 NEIS_API_KEY 에서 읽고, 화면에는 절대 출력하지 않아요.

const schoolQuery = process.argv[2] ?? '인천송명';
const apiKey = process.env.NEIS_API_KEY?.trim() || undefined;
const services = createExternalServices({ neisApiKey: apiKey });
const seoul = { latitude: 37.5665, longitude: 126.978, timezone: 'Asia/Seoul' };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
let failed = 0;

async function step(name: string, run: () => Promise<unknown>) {
  try {
    const result = await run();
    console.log(`✅ ${name}`);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    failed++;
    const e = err as { name?: string; kind?: string; message?: string };
    console.log(`❌ ${name}: ${e.kind ?? e.name ?? 'error'} ${e.message ?? ''}`);
  }
}

await step('날씨 (서울)', () => services.weather.forecast(seoul));
await step('대기질 (서울)', () => services.weather.airQuality(seoul));
await step('지역 검색 "강남"', async () => (await services.weather.geocode('강남')).slice(0, 3));

if (!apiKey) {
  console.log('⏭  NEIS: back/.env 에 NEIS_API_KEY 가 비어 있어서 건너뛰어요.');
} else {
  await step(`NEIS 학교 검색 "${schoolQuery}"`, async () => (await services.neis.searchSchools(schoolQuery)).slice(0, 3));
  const schools = await services.neis.searchSchools(schoolQuery).catch(() => []);
  const school = schools[0];
  if (school) {
    await step(`NEIS 급식 ${school.school_name} ${today}`, () =>
      services.neis.getMeals(school.neis_office_code, school.neis_school_code, today),
    );
  }
}

process.exitCode = failed > 0 ? 1 : 0;
