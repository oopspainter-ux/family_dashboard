import { createAirKoreaService } from './airkorea.js';
import type { Fetcher } from './http.js';
import { createIcalService } from './ical.js';
import { createKmaService } from './kma.js';
import { createNeisService } from './neis.js';
import { createWeatherService } from './weather.js';

// 외부 연동 서비스 묶음. 앱을 만들 때 한 번 만들어 라우터에 넘겨요.
// 테스트에서는 fetcher를 가짜로 바꿔 고정 응답(JSON·iCal 파일)으로 돌려요.
export interface ExternalServicesOptions {
  fetcher?: Fetcher;
  neisApiKey?: string;
  airKoreaApiKey?: string;
  now?: () => number;
}

export function createExternalServices(opts: ExternalServicesOptions = {}) {
  const fetcher: Fetcher = opts.fetcher ?? ((input, init) => fetch(input, init));
  return {
    weather: createWeatherService({ fetcher }),
    // 공공데이터포털 키 하나를 기상청·에어코리아에 같이 써요 (PRD Q-11·Q-12)
    kma: createKmaService({ fetcher, apiKey: opts.airKoreaApiKey, now: opts.now }),
    air: createAirKoreaService({ fetcher, apiKey: opts.airKoreaApiKey, now: opts.now }),
    neis: createNeisService({ fetcher, apiKey: opts.neisApiKey, now: opts.now }),
    ical: createIcalService({ fetcher, now: opts.now }),
  };
}

export type ExternalServices = ReturnType<typeof createExternalServices>;
