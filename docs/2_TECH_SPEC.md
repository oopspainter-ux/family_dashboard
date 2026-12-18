# 2. 기술 명세서: 가족 대시보드 MVP

> 상태: **초안 v0.17** (2026-12-19). 요구사항은 `1_PRD.md`를 따라요. `❓`가 붙은 항목은 아직 결정되지 않았어요.

---

## 1. 전체 구조

```
[브라우저: 벽 태블릿 / 휴대폰 / PC]
   │ ① 로그인·가입          (Supabase Auth, 공개 키)
   │ ② 변경 알림 구독        (Supabase Realtime, RLS 적용)
   │ ③ 데이터 요청          (Authorization: Bearer <사용자 토큰>)
   │ ④ 사진 올리기·보기      (백엔드가 발급한 시간 제한 주소로 Storage 직접 접근)
   ▼
[front] React 정적 사이트 ──③──▶ [back] Node.js API 서버
                                     │ 토큰 검증 → 그 사용자 권한으로 DB 접근 (RLS 적용)
                                     │ 외부 API 호출 + 캐시: 날씨·대기질, 구글 캘린더(iCal), NEIS 급식
                                     ▼
                                [DB] Supabase (Postgres + Auth + Realtime + Storage)
```

**원칙**
1. **인증은 Supabase Auth에 맡겨요.** 비밀번호는 우리 코드가 다루지 않아요.
2. **데이터 읽기·쓰기는 모두 백엔드 API를 거쳐요.** 프론트엔드가 Supabase를 직접 쓰는 곳은 다음 세 가지뿐이에요.
   - 로그인(Auth)
   - 변경 알림 구독(Realtime). 알림을 받으면 API로 다시 조회해요
   - 백엔드가 발급한 **서명된 주소**로 사진 올리기·보기(Storage)
3. **백엔드는 사용자 토큰으로 DB에 접근**해서 RLS가 그대로 적용되게 해요. 서비스 롤(secret) 키는 **계정 탈퇴·가족 삭제 처리(§6.5) 한 곳에서만** 써요.
4. **로컬과 운영의 차이는 환경 변수로만** 둬요. 코드는 같고 주소와 키만 바뀌어요.

---

## 2. 기술 스택

| 영역 | 선택 | 배포 위치 |
|---|---|---|
| 프론트엔드 | React + Vite + **TypeScript**, React Router, 기본 CSS (UI 라이브러리 없음) | Render **Static Site** |
| Supabase 클라이언트 | `@supabase/supabase-js` (Auth, Realtime, Storage 서명 주소 업로드만) | — |
| 백엔드 | Node.js + **Express** + **TypeScript**, 검증 `zod`, 보안 헤더 `helmet`, `cors` | Render **Web Service** |
| iCal 해석 | `node-ical` (반복 일정 포함) | 백엔드 |
| DB·인증·파일·실시간 | Supabase (Postgres 17, Auth, Storage, Realtime) | 로컬: Supabase CLI + **Docker Desktop** / 운영: Supabase Cloud **서울** |
| 외부 API | **기상청 단기예보** (날씨), **에어코리아** (미세먼지) — 둘 다 공공데이터포털 API 키 하나로, Open-Meteo (지역 검색만, 키 불필요), **NEIS 교육정보 개방 포털** (학교 검색, 급식, API 키 필요), **구글 캘린더 비공개 iCal 주소** | 백엔드에서 호출 |
| 테스트 | 백엔드 `vitest` + `supertest`, DB `supabase test db` (pgTAP) | — |
| Node 버전 | 로컬 v26, 배포는 Render 지원 LTS(24.x). `engines`는 `>=22`로 지정 | — |

---

## 3. 폴더 구조

```
family_dashboard/
├─ CLAUDE.md               # 모든 세션이 먼저 읽는 작업 규칙
├─ README.md
├─ package.json            # 루트 도구 (Supabase CLI 등)와 공통 스크립트
├─ docs/                   # 작업 전 계획 문서
├─ front/                  # 프론트엔드 (React + Vite)
│  ├─ src/
│  │  ├─ pages/            # dashboard/, manage/, auth/, onboarding/
│  │  ├─ components/       # 대시보드 칸(panels), 슬라이드쇼, 공통 UI
│  │  ├─ lib/              # supabase 클라이언트, API 호출, 실시간 구독, 이미지 처리
│  │  └─ main.tsx
│  ├─ .env.example
│  └─ package.json
├─ back/                   # 백엔드 (Express)
│  ├─ src/
│  │  ├─ routes/           # 리소스별 라우터
│  │  ├─ middleware/       # 인증, 가족 권한, 오류 처리
│  │  ├─ services/         # weather, ical, neis, storage
│  │  ├─ schemas/          # zod 입력 검증
│  │  └─ index.ts
│  ├─ test/
│  ├─ .env.example
│  └─ package.json
└─ DB/                     # Supabase 프로젝트 (CLI의 --workdir DB)
   └─ supabase/
      ├─ config.jsonc      # 로컬 Auth·Storage 설정 (CLI 3.x 형식)
      ├─ migrations/       # 스키마·RLS·함수·Storage 정책·Realtime 설정 SQL (시간순)
      ├─ tests/            # RLS 격리 테스트 (pgTAP)
      └─ seed.sql          # 로컬 개발용 샘플 데이터
```

- Supabase CLI는 기본적으로 `supabase/` 폴더를 찾으니 항상 `--workdir DB`를 붙여요. 루트 `package.json`에 스크립트로 정리해요 (예: `npm run db:start`, `npm run db:reset`).

---

## 4. 로컬 개발 환경

| 구성 | 주소 | 실행 |
|---|---|---|
| 프론트엔드 | http://localhost:5173 | `npm run dev` (front) |
| 백엔드 | http://localhost:4000 | `npm run dev` (back) |
| Supabase API·Auth·Storage·Realtime | http://127.0.0.1:54321 | `npx supabase start --workdir DB` |
| Postgres | 127.0.0.1:54322 | (위와 함께 실행) |
| Supabase Studio (관리 화면) | http://127.0.0.1:54323 | (위와 함께 실행) |

- 로컬 Supabase에는 **Docker Desktop**이 필요해요. 개발을 시작하기 전에 설치해요 (Windows는 WSL 2 기반).
- `npx supabase db reset --workdir DB`로 마이그레이션과 seed를 처음부터 다시 적용할 수 있어요.

### 4.1 환경 변수

**front/.env** (빌드 결과에 포함되니 공개돼도 되는 값만 둬요)
| 이름 | 로컬 예 | 설명 |
|---|---|---|
| `VITE_SUPABASE_URL` | `http://127.0.0.1:54321` | Supabase 주소 |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | (로컬 publishable 키) | **공개 키만** 사용 |
| `VITE_API_BASE_URL` | `http://localhost:4000` | 백엔드 주소 |

**back/.env** (서버 전용, 절대 Git에 올리지 않아요)
| 이름 | 설명 |
|---|---|
| `PORT` | 기본 4000 (Render는 자동 지정) |
| `SUPABASE_URL` | Supabase 주소 |
| `SUPABASE_PUBLISHABLE_KEY` | 사용자 토큰과 함께 쓰는 공개 키 |
| `SUPABASE_SECRET_KEY` | 서비스 롤(secret) 키. **탈퇴·가족 삭제 전용** (**비밀**) |
| `ALLOWED_ORIGINS` | CORS 허용 주소 목록 (쉼표 구분) |
| `NEIS_API_KEY` | NEIS 교육정보 개방 포털 인증키 (**비밀**) |
| `AIRKOREA_API_KEY` | 공공데이터포털 일반 인증키(Decoding). 이름은 에어코리아지만 **기상청 단기예보에도 같은 키**를 써요(공공데이터포털 키는 계정당 하나). 에어코리아 대기오염정보·측정소정보, 기상청 단기예보 조회서비스 활용신청 필요 (**비밀**). 비어 있으면 날씨·미세먼지 칸만 "불러오지 못함" |
| `NODE_ENV` | `development` / `production` |

- 서비스 롤(secret) 키는 RLS를 건너뛰는 키예요. `back/.env`와 Render 환경 변수에만 두고, 코드에서는 `services/admin` 모듈 하나에서만 불러요.
- 각 폴더에 값이 비어 있는 `.env.example`만 커밋해요.

---

## 5. 인증과 권한

### 5.1 인증 흐름
1. 프론트엔드가 `supabase.auth.signUp` / `signInWithPassword`로 가입하고 로그인해요.
2. supabase-js가 세션(액세스 토큰, 리프레시 토큰)을 브라우저에 저장하고 자동으로 갱신해요. 벽 태블릿은 이 방식으로 로그인 상태를 유지해요.
3. 프론트엔드는 API를 부를 때 `Authorization: Bearer <액세스 토큰>`을 붙여요.
4. 백엔드 인증 미들웨어가 Supabase로 토큰을 검증하고(`auth.getClaims`로 서명·만료 확인 → `auth.getUser`로 Auth 서버에 지금도 있는 사용자·세션인지 확인), 실패하면 401을 돌려줘요. 서명(ES256)은 로컬에서만 확인되므로, 탈퇴하거나 로그아웃한 토큰을 바로 거부하려고 `getUser`를 함께 써요 (요청마다 Auth 호출 1번, CL S-103).
5. 백엔드는 **그 사용자 토큰을 넣은 Supabase 클라이언트**를 요청마다 만들어 DB와 Storage에 접근해요. 그래서 RLS가 사용자 기준으로 적용돼요.

### 5.2 Auth 설정 (config.jsonc, 운영에도 같은 값 적용)
| 설정 | MVP 값 | 운영 전 |
|---|---|---|
| 이메일 확인 (`enable_confirmations`) | **끔** | 켜기 + 커스텀 SMTP |
| 최소 비밀번호 길이 | **8자 이상** | 유지 |
| 비밀번호 복잡도 (`password_requirements`) | **영문 대·소문자 + 숫자** (`lower_upper_letters_digits`) | 유지 |
| 유출 비밀번호 차단 | 끔 | 켜기 검토 |
| Site URL / 리다이렉트 허용 목록 | `http://localhost:5173` | 배포 주소로 변경 |

- 프론트엔드에서도 같은 규칙으로 미리 검사해서 바로 안내하지만, 최종 판단은 Supabase가 해요.

### 5.3 가족 권한 모델
| 역할 | 가능한 일 |
|---|---|
| `admin` (가족을 만든 부모) | 전체 관리 + 초대 코드 발급, 구성원 삭제, 가족 설정 변경 |
| `parent` (초대받은 부모) | 일정·할 일·메모·사진 등 내용 관리, 자기 구글 캘린더 등록 |
| `child` (아이 프로필) | 로그인 없음. 데이터 표시와 할 일 체크 대상일 뿐 |

- MVP에서는 **사용자 한 명이 가족 하나에만** 속해요.

---

## 6. 데이터 모델

모든 테이블은 `id uuid` 기본 키와 `created_at`을 가지고, 가족 데이터에는 `household_id`가 있어요.

| 테이블 | 주요 컬럼 | 비고 |
|---|---|---|
| `households` | `name`, `region_name`, `latitude`, `longitude`, `timezone`(기본 Asia/Seoul), `recycling_weekdays int[]`(**쓰지 않음**, PRD Q-10), `slideshow_idle_minutes`, `slideshow_night_start`, `slideshow_night_end` | 가족과 가족 설정 |
| `household_members` | `household_id`, `user_id`(아이는 null), `display_name`, `color`, `role`, `neis_office_code`, `neis_school_code`, `school_name` | `(household_id, user_id)` 유일. 학교 정보는 아이만 |
| `household_invites` | `household_id`, `code_hash`, `expires_at`, `used_at`, `used_by` | 코드는 **해시만 저장**, 일회용, 기본 48시간 만료 |
| `events` | `member_id`(null이면 가족 전체), `title`, `starts_at`, `ends_at`, `all_day` | 앱에서 등록한 일정 |
| `calendar_feeds` | `member_id`, `label`, `ical_url`, `last_fetched_at`, `last_error` | 구글 캘린더 비공개 iCal 주소. **API 응답에는 주소를 가려서** 보냄 |
| `timetable_entries` | `member_id`, `weekday`(1~7), `period`, `subject` | 아이 시간표 |
| `supplies` | `member_id`, `weekday` 또는 `date`, `item` | 준비물 (요일 반복 또는 특정 날짜) |
| `academy_schedules` | `member_id`, `name`, `weekday`, `start_time`, `end_time` | 학원 (매주 반복) |
| `chore_templates` | `member_id`, `title`, `points`, `weekdays int[]`, `active` | 반복 할 일 |
| `chore_completions` | `template_id`, `member_id`, `date`, `points`, `completed_by` | `(template_id, date)` 유일. 포인트는 이 표의 합계 |
| `meals` | `date`, `dinner_menu` | `(household_id, date)` 유일 |
| `list_items` | `list_type`(`shopping`/`todo`), `title`, `done` | 장보기·공용 할 일 |
| `memos` | `content`, `author_member_id` | 메모판 |
| `anniversaries` | `title`, `date`, `repeats_yearly` | 기념일 D-day |
| `photos` | `storage_path`, `uploaded_by`, `width`, `height`, `size_bytes` | 사진 정보. 파일은 Storage에 저장 |

- 글자 수 제한(예: 제목 100자, 메모 500자)은 DB `check` 제약과 백엔드 검증 양쪽에 둬요.
- 구글 캘린더 일정과 NEIS 급식은 **DB에 저장하지 않고** 백엔드 메모리에 캐시해요. 원본은 외부에 있어요.

### 6.1 RLS (행 수준 보안)
- **모든 테이블에 RLS를 켜요.** 정책이 없는 테이블은 접근할 수 없어요.
- 공통 정책: "로그인한 사용자가 **그 행의 가족 구성원**일 때만" 조회·추가·수정·삭제할 수 있어요.
- 구성원 여부 확인 함수 `private.is_household_member(household_id)`는 `security definer`, `stable`로 만들어요. `search_path`를 고정하고, `private` 스키마는 API에 노출하지 않아요.
- 관리자 전용 작업(초대 발급, 구성원 삭제, 가족 설정)은 `private.is_household_admin(...)`으로 제한해요.
- `anon` 역할에는 어떤 테이블 권한도 주지 않아요.
- **권한 올리기 방지**: `household_members`의 `role`, `user_id`, `household_id`와 모든 테이블의 `household_id`는 일반 수정으로 바꿀 수 없게 해요 (컬럼 권한 제한 또는 트리거). 역할 변경은 관리자 전용 경로로만 해요.
- 공개 키와 Supabase 주소는 누구나 볼 수 있으니, **공격자가 백엔드를 거치지 않고 Supabase API를 직접 부른다고 가정**하고 정책을 만들어요.

### 6.2 서버 권한으로 도는 함수 (RPC)
RLS만으로는 처리할 수 없는 작업 3개만 만들어요. 모두 `authenticated` 역할에만 실행 권한을 주고, `public`과 `anon`에서는 회수해요.

| 함수 | 하는 일 |
|---|---|
| `create_household(name)` | 가족 생성 + 호출한 사용자를 `admin` 구성원으로 등록 (이미 가족이 있으면 거부) |
| `create_invite()` | 관리자만 실행. **추측하기 어려운 무작위 코드(10자 이상, 헷갈리는 글자 제외)**를 만들어 해시를 저장하고 원래 코드는 한 번만 돌려줌 |
| `join_household(code)` | 코드 확인(만료, 사용 여부) → `parent`로 등록 → 코드를 사용 처리 |

### 6.3 사진 저장소 (Supabase Storage)
- **비공개 버킷** `family-photos`를 만들어요. 허용 형식은 `image/jpeg`, `image/png`, `image/webp`, 한 장 최대 5MB
- 파일 경로는 `{household_id}/{uuid}.{확장자}`예요. `storage.objects` RLS로 **경로 첫 폴더가 자기 가족일 때만** 읽고 쓸 수 있어요.
- **업로드**
  1. 프론트엔드가 브라우저에서 이미지를 줄이고(긴 변 최대 1920px) 다시 저장해요. 이때 **위치 정보 같은 EXIF가 지워져요.**
  2. 백엔드에 업로드 주소를 요청해요. 백엔드는 가족당 장수 제한(200장)을 확인한 뒤 **서명된 업로드 주소**를 발급해요.
     - 발급 전에 **2시간(업로드 주소 유효 시간) 넘게 등록되지 않은 파일**은 지워요(등록 실패·직접 업로드로 남은 파일).
     - Storage 직접 업로드도 업로드 정책에서 **가족 폴더 파일 200개 미만**일 때만 허용해요(`private.photo_folder_has_room`).
  3. 프론트엔드가 그 주소로 파일을 올리고, 백엔드에 완료를 알려 `photos` 행을 만들어요.
- **보기**: 백엔드가 **서명된 보기 주소**(유효 1시간)를 발급하고, 슬라이드쇼는 만료 전에 새 주소를 받아요.
- **삭제**: 백엔드가 Storage 파일과 `photos` 행을 함께 지워요.

### 6.4 실시간 반영 (Supabase Realtime)
- **Broadcast 방식**을 써요 (Postgres 변경 알림은 쓰지 않아요). 가족 데이터 테이블은 `supabase_realtime` 발행에서 빼요.
  - 이유: Postgres 변경 알림은 `household_id` 조건을 걸면 삭제 알림이 오지 않고, 조건을 빼면 다른 가족의 삭제 알림(표 이름·행 id)까지 받을 수 있어요 (WU-03 인계 메모).
- 가족 데이터 테이블 14개(`households`, `household_members`, 기능 테이블 12개)의 추가·수정·삭제 트리거가 `realtime.send`로 **비공개 채널 `household:<가족 id>`**에 이벤트 `change`를 보내요.
  - 내용은 `{ table, op }`뿐이에요. **행 내용은 보내지 않아요** (iCal 주소 같은 값이 알림으로 퍼지지 않게).
  - `household_invites`에는 트리거를 달지 않아요.
- `realtime.messages` RLS: `authenticated`가 **자기 가족 채널**(`household:<id>`이고 그 가족 구성원)만 받을 수 있어요. 보내기(insert) 정책은 없어서 앱 사용자는 채널에 직접 보낼 수 없어요. `anon`은 구독할 수 없어요.
- 대시보드는 `household:<내 가족>` 채널을 `private: true`로 구독해요 (로그인 토큰 필요).
- 알림을 받으면 **바로 화면을 고치지 않고**, 짧은 지연(예: 1초) 뒤 `GET /api/v1/dashboard`로 다시 조회해요. 화면 데이터는 항상 API 하나에서만 오게 해요.
- 연결이 끊기면 자동으로 다시 연결하고, 그동안은 **5분마다 새로고침**으로 대체해요.

### 6.5 계정 탈퇴와 가족 삭제
- 가족 데이터 테이블은 `household_id`에 `on delete cascade`를 걸어 가족 행을 지우면 함께 지워지게 해요.
- **처리는 백엔드 `services/admin` 한 곳**에서 해요. 사용자 인증과 권한 확인을 먼저 끝낸 뒤에만 secret 키를 써요.

| 작업 | 처리 순서 |
|---|---|
| 계정 탈퇴 (`DELETE /api/v1/me`) | ① 확인 문구 검사 → ② 관리자이고 다른 부모가 있으면 가장 먼저 합류한 부모에게 관리자 이전, 다른 부모가 없으면 가족 삭제 처리 → ③ 구성원 행 삭제(작성자 표시는 "탈퇴한 구성원"으로) → ④ Supabase Auth 사용자 삭제(secret 키) |
| 가족 삭제 (`DELETE /api/v1/household`, 관리자) | ① 가족 이름 재입력 확인 → ② Storage의 `{household_id}/` 파일 모두 삭제(secret 키) → ③ 가족 행 삭제(나머지는 cascade) → ④ 남은 부모 계정은 가족 없는 상태가 되어 온보딩으로 이동 |

- 중간에 실패하면 다시 실행해도 안전하게(같은 결과가 나오게) 만들어요. 남은 파일이 있으면 로그에 기록해요.

---

## 7. 외부 연동

| 연동 | 방식 | 캐시 | 실패 시 |
|---|---|---|---|
| 날씨 | **기상청 단기예보 조회서비스** (`VilageFcstInfoService_2.0`). 가족 위도·경도를 기상청 격자(nx, ny, LCC 변환)로 바꿔요. 현재: 초단기실황 `getUltraSrtNcst`(기온 T1H, 강수형태 PTY, 1시간 강수량 RN1; 실패하면 예보 기온으로 대신). 오늘·내일: 단기예보 `getVilageFcst` — 최신 발표분(02·05·08·…·23시, +10분)으로 시간별 하늘(SKY)·강수형태·강수확률(POP)·강수량(PCP), 오늘 02시 발표분(02시 전이면 전날 23시)으로 오늘 최저·최고(TMN·TMX). 하루 날씨 설명은 비·눈이 있으면 그것, 없으면 낮(09~18시) 하늘 상태 중 가장 많은 것. 오늘 강수확률·강수량(우산 판단)은 지금 시각 이후만 봐요. 시각은 한국 시간 | 30분 (발표분별 예보는 3시간) | ① 칸에 "날씨를 불러오지 못함" |
| 미세먼지 | **에어코리아**: 측정소정보 `getMsrstnList`(전국 측정소 위도·경도, PM10·PM2.5 측정소만)로 가족 좌표에서 가장 가까운 측정소(50km 안)를 고르고, 대기오염정보 `getMsrstnAcctoRltmMesureDnsty`(`ver=1.3`)로 그 측정소의 최근 값을 가져와요. 값이 비어 있으면(점검 등) 다음으로 가까운 측정소(최대 3곳). 등급은 환경부 기준으로 우리가 계산 | 측정소 목록 하루, 측정값 30분 | ① 칸에 "대기질을 불러오지 못함" |
| 지역 검색 | Open-Meteo Geocoding API | 없음 | 설정 화면 오류 안내 |
| 구글 캘린더 | 구성원별 **비공개 iCal 주소**를 백엔드가 받아 해석. 반복 일정을 이번 주 범위로 펼침. **읽기 전용** | 15분 | 해당 캘린더만 빠지고 `last_error` 기록 |
| NEIS 학교 검색 | `schoolInfo` API (학교 이름 검색 → 교육청 코드·학교 코드) | 없음 | 설정 화면 오류 안내 |
| NEIS 급식 | `mealServiceDietInfo` API (학교 코드 + 날짜). 알레르기 번호 같은 표시는 정리해서 보여 줌 | 하루 (학교·날짜별) | ④ 칸에 "급식 정보를 불러오지 못함" |

- **iCal 주소 보호**: 등록할 때 `https://calendar.google.com/calendar/ical/...` 형식만 허용해요. 다른 주소를 받으면 서버가 내부망을 대신 호출하는 공격(SSRF)에 쓰일 수 있기 때문이에요. 응답 크기와 시간도 제한하고, **리다이렉트는 따라가지 않아요.**
- 외부에서 받은 글자(일정 제목, 급식 메뉴)는 HTML로 해석하지 않고 글자로만 다뤄요.
- 백엔드 메모리 캐시는 Render가 잠들면 사라지지만, 다시 받아 오면 되므로 MVP에서는 허용해요.

---

## 8. 백엔드 API

- 기본 경로 `/api/v1`, JSON 사용. `/health`만 인증 없이 열어 둬요.
- 모든 요청은 **인증 → 가족 확인 → zod 입력 검증 → 처리** 순서를 거쳐요.
- 오류 응답 형식은 `{ "error": { "code": "...", "message": "..." } }`이고, 내부 오류 내용은 밖으로 보이지 않게 해요.

| 메서드·경로 | 설명 |
|---|---|
| `GET /health` | 상태 확인 (Render 헬스 체크용) |
| `GET /api/v1/me` | 내 정보와 소속 가족 (없으면 가입 후 첫 화면으로 안내) |
| `DELETE /api/v1/me` | 계정 탈퇴 (§6.5) |
| `POST /api/v1/households` | 가족 만들기 (`create_household`) |
| `POST /api/v1/households/join` | 초대 코드로 합류 (`join_household`) |
| `POST /api/v1/invites` | 초대 코드 발급 (관리자) |
| `GET/PATCH /api/v1/household` | 가족 설정 조회·변경 (지역, 슬라이드쇼 설정) |
| `DELETE /api/v1/household` | 가족 삭제, 관리자 전용 (§6.5) |
| `GET/POST/PATCH/DELETE /api/v1/members` | 구성원 관리 (아이의 학교 연결 포함) |
| `GET /api/v1/dashboard?date=YYYY-MM-DD` | **대시보드 한 번에 조회**: 날씨·대기질, 이번 주(월~일) 일정(앱 + 구글 캘린더), 오늘 시간표·준비물·학원·할 일·포인트, 급식·저녁 메뉴, 목록, 메모, 기념일. `date`를 빼면 가족 시간대의 오늘 |
| `GET /api/v1/weather` | 가족 지역의 날씨(현재·오늘·내일 예보)와 대기질 (대시보드 응답에도 같은 값이 들어가요) |
| `GET /api/v1/geocode?q=` | 지역 검색 |
| `GET /api/v1/schools?q=` | 학교 검색 (NEIS) |
| `CRUD /api/v1/events` | 일정 |
| `GET/POST/DELETE /api/v1/calendar-feeds` | 구글 캘린더 iCal 주소 등록·삭제 (조회 시 주소는 가림) |
| `CRUD /api/v1/timetable`, `/supplies`, `/academies` | 아이 시간표, 준비물, 학원 |
| `CRUD /api/v1/chores` | 할 일 템플릿 |
| `POST/DELETE /api/v1/chores/:id/complete?date=` | 할 일 체크·취소 (포인트 적립·회수) |
| `PUT /api/v1/meals/:date` | 저녁 메뉴 |
| `CRUD /api/v1/lists` | 장보기·공용 할 일 |
| `CRUD /api/v1/memos`, `/anniversaries` | 메모, 기념일 |
| `GET /api/v1/photos` | 사진 목록 + 서명된 보기 주소 |
| `POST /api/v1/photos/upload-url` | 서명된 업로드 주소 발급 (형식·장수 확인) |
| `POST /api/v1/photos` | 업로드 완료 등록 |
| `DELETE /api/v1/photos/:id` | 사진 삭제 (파일 + 정보) |

### 8.1 보안 처리 (백엔드)
- `helmet`으로 보안 헤더를 적용해요.
- CORS는 `ALLOWED_ORIGINS`에 있는 주소만 허용해요.
- 요청 본문 크기를 제한해요 (예: 100KB). 사진 파일은 백엔드를 거치지 않아요.
- 외부 호출(iCal, NEIS, Open-Meteo, 에어코리아, 기상청)에는 시간 제한(예: 5초)과 응답 크기 제한을 둬요.
- 운영 환경에서는 오류 스택을 숨기고, 로그에 토큰·비밀번호·iCal 주소·API 키를 남기지 않아요.
- 요청 제한(rate limit)은 MVP에서 생략해요 (PRD 5장).

---

## 9. 프론트엔드

| 경로 | 화면 |
|---|---|
| `/login`, `/signup` | 로그인, 회원가입 (비밀번호 규칙 안내) |
| `/onboarding` | 가족 만들기 또는 초대 코드 입력 |
| `/` | **대시보드** (벽 태블릿용, 가로 화면, 실시간 반영, 자정에 날짜 전환, 대기 시 슬라이드쇼) |
| `/manage/...` | 관리 화면 (일정, 구글 캘린더, 아이·학교, 할 일, 메뉴, 목록, 메모, 사진, 가족 설정) |

- 로그인하지 않은 사용자는 모든 화면에서 `/login`으로 보내요. 보호된 화면의 데이터는 로그인 확인 전에 그리지 않아요.
- 로그인 후에는 원래 가려던 화면으로 돌려보내되, **우리 사이트 안의 경로만** 허용해요 (외부 주소로 이동시키는 공격 방지).
- 로그인 오류는 "이메일 또는 비밀번호가 올바르지 않아요"처럼 **계정이 있는지 알 수 없게** 안내해요. Supabase 오류 원문은 한국어 안내로 바꿔 보여 줘요.
- 없는 경로는 자체 404 화면을 보여 줘요.
- **정적 사이트 보안 헤더**(Render 설정): 콘텐츠 보안 정책(CSP, 우리 백엔드·Supabase·Open-Meteo 등 필요한 곳만 허용), `frame-ancestors 'none'`(클릭재킹 방지), `X-Content-Type-Options: nosniff`, `Referrer-Policy`
- 화면 출력은 React 기본 이스케이프를 쓰고, `dangerouslySetInnerHTML`은 쓰지 않아요.
- SPA 라우팅을 위해 배포 시 모든 경로를 `index.html`로 보내는 rewrite 규칙을 둬요.
- 디자인은 큰 글씨, 높은 대비, 구성원별 색 정도로만 단순하게 만들어요.
- **슬라이드쇼**: 마지막 터치 후 `slideshow_idle_minutes`가 지나거나 야간 시간대가 되면 전체 화면 사진으로 바꾸고, 터치하면 대시보드로 돌아와요. 사진이 없으면 대시보드를 그대로 둬요.

---

## 10. 배포 (로컬 → 운영 이식)

### 10.1 도구 사용 원칙
- **MCP를 먼저 쓰고**, MCP로 할 수 없는 작업만 CLI를 써요.
  - Supabase MCP: 프로젝트 조회·생성, 마이그레이션 적용(`apply_migration`)·목록 확인, 보안 점검(`get_advisors`), API 주소와 공개 키 확인, 로그 확인
  - Render MCP: 루트 `render.yaml`(Blueprint)로 Static Site·Web Service 생성·변경(`create_blueprint`·`plan_blueprint`·`approve_blueprint`), 환경 변수 이름 확인, 배포 상태와 로그 확인
    - MCP의 `create_static_site`로는 보안 헤더·rewrite를 넣을 수 없어서 Blueprint를 써요 (WU-17, 사용자 결정). 서비스 설정은 `render.yaml`에서만 고치고, 고친 뒤 push → `plan_blueprint` → 승인해요(자동 동기화 꺼 둠).
    - 비밀 값(`SUPABASE_SECRET_KEY`, `NEIS_API_KEY`, `AIRKOREA_API_KEY`)은 `sync: false`로 두고 사용자가 Render 대시보드에서 직접 넣어요.
  - CLI가 필요한 예: Auth·Storage 설정 반영(`supabase config push`), 로컬 Supabase 실행·초기화, 프로젝트 연결(`supabase link`)
  - 운영 Auth 반영은 로컬 `DB/supabase/config.jsonc` 전체가 아니라 **§5.2 값만 담은 `DB/prod-auth/supabase/config.jsonc`**로 해요 (`npx supabase config push --workdir DB/prod-auth --remote=<프로젝트 ref>`). 로컬 파일에는 이메일 발송 간격 1초, MFA 끔 같은 개발용 값이 있어서예요. 선언하지 않은 값은 운영 기본값 그대로 남아요.
- CLI를 쓸 때는 이유를 작업 기록에 남겨요.

### 10.2 운영 구성
| 대상 | 서비스 | 설정 |
|---|---|---|
| DB·Auth·Storage·Realtime | Supabase Cloud 새 프로젝트 `family_dashboard`, 서울 `ap-northeast-2` | 무료 요금제 |
| 백엔드 | Render Web Service (무료, 싱가포르 리전) | Root `back`, Build `npm ci --include=dev && npm run build`(`NODE_ENV=production`이 빌드에도 적용돼서 TypeScript를 함께 설치), Start `npm start`, Health `/health` |
| 프론트엔드 | Render Static Site (무료) | Root `front`, Build `npm ci && npm run build`, Publish `dist`, Rewrite `/* → /index.html` |

- 운영 주소: 프론트 `https://family-dashboard-nz2i.onrender.com`, 백엔드 `https://family-dashboard-api-nz2i.onrender.com` (Blueprint가 이름 끝에 `-nz2i`를 붙여요). 주소가 바뀌면 `render.yaml`의 `ALLOWED_ORIGINS`·`VITE_API_BASE_URL`·CSP `connect-src`와 `DB/prod-auth`의 Site URL을 함께 고쳐요.

### 10.3 이식 순서
1. Supabase 운영 프로젝트 생성 → 마이그레이션 적용(테이블, RLS, 함수, Storage 버킷·정책, Realtime 발행) → Auth 설정 반영 → 보안 점검(advisor) 통과
2. 백엔드 배포 (Supabase 운영 주소·공개 키, NEIS 키를 환경 변수로 설정) → `/health` 확인
3. 프론트엔드 배포 (Supabase 주소·공개 키, 백엔드 주소 설정)
4. 백엔드 `ALLOWED_ORIGINS`에 프론트엔드 주소 추가, Supabase Site URL과 리다이렉트 허용 목록을 프론트엔드 주소로 변경
5. 운영 환경에서 가입 → 가족 생성 → 초대 → 대시보드 → 실시간 반영 → 사진 업로드까지 실제로 확인하고, 다른 가족의 데이터와 사진이 보이지 않는지 점검

### 10.4 무료 티어 주의
- Render 무료 Web Service는 15분 동안 요청이 없으면 잠들어서, 첫 요청이 최대 1분 정도 늦어요. MVP에서는 허용해요. 벽 태블릿이 켜져 있는 동안에는 주기적 요청 때문에 거의 잠들지 않아요.
  - 실시간 알림은 Supabase로 바로 오지만, 다시 조회할 때는 백엔드가 깨어나야 해요.
- Supabase 무료 프로젝트: 1주일 동안 사용이 없으면 일시정지, Storage 1GB, Realtime 동시 연결 약 200개, 백업 제한

---

## 11. 테스트와 검증

| 종류 | 내용 |
|---|---|
| DB 격리 테스트 (필수) | 가족 A 사용자가 가족 B의 데이터와 **사진 파일**을 조회·수정·삭제할 수 **없음**을 테이블마다 확인 (pgTAP) |
| 백엔드 테스트 | 인증 없는 요청 401, 잘못된 입력 400, 다른 가족 리소스 접근 차단(404/403), 허용되지 않은 iCal 주소 거부, 외부 API 실패 시 부분 응답 |
| 보안 점검 | Supabase advisor (security, performance) 경고 0건 목표 |
| 수동 확인 | 로컬과 운영에서 가입 → 가족 → 초대 → 대시보드 흐름, 휴대폰에서 수정 시 태블릿 실시간 반영, 슬라이드쇼 전환, 업로드한 사진에서 위치 정보가 지워졌는지 |

---

## 12. 결정 사항

### 12.1 확정
| ID | 내용 |
|---|---|
| T-1 | 프론트엔드·백엔드 모두 **TypeScript** |
| T-2 | 프론트엔드 **React + Vite** |
| T-3 | 백엔드 **Express** |
| T-4 | 로컬 DB는 **Docker Desktop + Supabase CLI** |
| T-5 | 운영은 **새 Supabase 프로젝트, 서울 리전** |
| T-7 | 구글 캘린더는 **비공개 iCal 주소(읽기 전용)**, 15분 캐시 |
| T-8 | 사진은 **한 장 5MB, 가족당 200장**, 형식 JPEG·PNG·WebP |
| T-6 | 최소 비밀번호 길이 **8자** (+ 영문 대·소문자, 숫자 포함) |
| T-10 | 무료 Render의 **콜드 스타트를 MVP에서 허용** |
| T-11 | 대시보드의 **한 주는 월요일~일요일**, 날짜 경계는 가족 시간대(기본 Asia/Seoul) 0시. 날씨·대기질도 `/dashboard` 응답에 포함 (WU-07) |
| T-12 | 미세먼지는 **에어코리아 가장 가까운 측정소** (PRD Q-11). Open-Meteo 대기질은 Render 공유 IP가 429로 막혀서 뺐어요 |
| T-13 | 날씨는 **기상청 단기예보** (PRD Q-12). 키는 `AIRKOREA_API_KEY`를 같이 써요. 응답 모양(`Weather`)은 그대로이고 `weather_code`·`apparent_temperature`는 `null` |

### 12.2 결정 필요 ❓
| ID | 질문 | 현재 초안의 가정 |
|---|---|---|
| T-9 | NEIS API 키 | 사용자가 open.neis.go.kr에서 직접 발급 (개발 시작 전) |

---
## 변경 이력
| 날짜 | 버전 | 내용 |
|---|---|---|
| 2026-12-18 | v0.1 | 초안 작성 |
| 2026-12-18 | v0.2 | 기술 스택·로컬 DB·운영 DB 확정. 구글 캘린더(iCal), NEIS 급식, 사진(Storage), 실시간(Realtime) 설계 추가 |
| 2026-12-18 | v0.3 | T-7, T-8, T-10 확정 (iCal 방식, 사진 제한, 콜드 스타트 허용) |
| 2026-12-18 | v0.4 | T-6 확정 (최소 비밀번호 8자) |
| 2026-12-18 | v0.5 | 최종 체크리스트 작성 중 찾은 보안 설계 보강: 권한 올리기 방지, 초대 코드 길이, iCal 리다이렉트 차단, 로그인 안내·복귀 경로 제한, 404, 정적 사이트 보안 헤더 |
| 2026-12-18 | v0.6 | 계정 탈퇴·가족 삭제 추가(§6.5), secret 키를 이 처리 전용으로 사용 |
| 2026-12-18 | v0.7 | Supabase CLI 3.x가 만드는 설정 파일 이름에 맞춰 `config.toml` → `config.jsonc` 표기 수정 (WU-00) |
| 2026-12-18 | v0.8 | §8 `/dashboard`에 날씨·대기질과 한 주(월~일) 명시, T-11 추가 (WU-07 결과, 사용자 확인) |
| 2026-12-18 | v0.9 | §5.1 인증에 `auth.getUser` 확인 추가: 탈퇴·로그아웃한 사용자의 이전 토큰 즉시 거부 (WU-08, 사용자 확인) |
| 2026-12-18 | v0.10 | §8 `/weather`에 내일 예보 명시: PRD B-1 "오늘·내일 날씨"에 맞춰 응답에 `tomorrow` 추가 (WU-10 뒤 수정, 사용자 확인) |
| 2026-12-18 | v0.11 | §6.4 실시간 반영을 Postgres 변경 알림에서 **Broadcast(가족별 비공개 채널, 내용 없는 신호)**로 변경: 삭제 알림도 받고 다른 가족 알림은 막기 위해 (WU-13, 사용자 결정) |
| 2026-12-18 | v0.12 | §6.3 업로드에 남은 파일 정리(2시간)와 Storage 직접 업로드 200개 제한(DB 정책) 추가 (WU-15, 사용자 결정) |
| 2026-12-18 | v0.13 | §10.1 운영 Auth 반영을 §5.2 값만 담은 `DB/prod-auth` 설정으로 (WU-16, 사용자 결정: 개발용 값이 운영에 들어가지 않게) |
| 2026-12-18 | v0.14 | §10.1·§10.2 Render 배포를 `render.yaml` Blueprint로, 백엔드 빌드에 `--include=dev`, 운영 주소 기록 (WU-17, 사용자 결정: MCP 정적 사이트 도구로는 보안 헤더를 넣을 수 없어서) |
| 2026-12-19 | v0.15 | 분리수거 요일 제거: `/household`·`/dashboard`에서 뺌, DB 칸은 남김 (PRD Q-10, 사용자 결정) |
| 2026-12-19 | v0.16 | 미세먼지를 에어코리아로 (§2, §4.1 `AIRKOREA_API_KEY`, §7, T-12, PRD Q-11, 사용자 결정) |
| 2026-12-19 | v0.17 | 날씨를 기상청 단기예보로 (§2, §4.1, §7, T-13, PRD Q-12, 사용자 결정) |
