# family_dashboard

주방이나 현관 벽의 태블릿에 띄워 두는 **가족 대시보드** 웹 앱입니다. 가입한 가족 구성원만 쓸 수 있어요.

- 운영 주소: https://family-dashboard-nz2i.onrender.com (백엔드 https://family-dashboard-api-nz2i.onrender.com)
- 계획 문서와 진행 상태: [`docs/README.md`](docs/README.md)

## 기능

- 시계, 날짜, 날씨(기상청), 미세먼지(에어코리아)
- 가족 캘린더 (구성원별 색 구분, 구글 캘린더 iCal 연결)
- 아이 존: 오늘 시간표, 준비물, 학원 일정, 할 일 체크와 포인트
- 오늘 급식(NEIS)과 저녁 메뉴
- 장보기와 공용 할 일 목록
- 가족 메모판, 기념일 D-day
- 쓰지 않을 때는 가족사진 슬라이드쇼
- 다른 기기에서 바꾼 내용이 실시간으로 반영

## 구성

| 폴더 | 내용 | 운영 |
|---|---|---|
| `front/` | React + Vite + TypeScript | Render Static Site |
| `back/` | Express + TypeScript (zod 입력 검증) | Render Web Service |
| `DB/` | Supabase (DB·Auth·Storage·Realtime, 마이그레이션·pgTAP 테스트) | Supabase Cloud (서울) |

가족(household) 단위로 데이터를 나누고, 모든 테이블에 RLS를 켜 두었어요.

## 로컬 실행 (Windows PowerShell)

준비물: Node 22 이상(운영은 24), Docker Desktop

```powershell
npm run install:all                 # 루트·back·front 의존성 설치
Copy-Item back/.env.example back/.env
Copy-Item front/.env.example front/.env
npm run db:start                    # 로컬 Supabase 시작 (Docker)
npm run db:status                   # 로컬 주소와 공개 키 확인 → .env에 채우기
npm run dev:back                    # http://localhost:4000
npm run dev:front                   # http://localhost:5173
```

## 환경 변수

| 위치 | 변수 | 설명 |
|---|---|---|
| `back/.env` | `PORT`, `NODE_ENV`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `ALLOWED_ORIGINS` | 공개 값 |
| `back/.env` | `SUPABASE_SECRET_KEY`, `NEIS_API_KEY`, `AIRKOREA_API_KEY` | **비밀 값**. `.env`와 Render 환경 변수에만 둬요 |
| `front/.env` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL` | 빌드 결과에 들어가서 공개돼요. **공개 키만** |

예시는 `back/.env.example`, `front/.env.example`에 있어요. `.env`는 Git에 올리지 않아요.

## 테스트

```powershell
npm run db:test                     # pgTAP (로컬 Supabase 필요)
npm run test:back
npm run test:front
npm run check:security -- --target=local   # 보안 자동 점검 (로컬 Supabase·백엔드 필요)
```

운영 보안 점검 명령은 [`docs/handoff/WU-17.md`](docs/handoff/WU-17.md)에 있어요 (공개 값만 써요).

## 배포

- **Render**: 루트 `render.yaml`(Blueprint, 브랜치 `main`, 자동 동기화 꺼 둠). `main`에 push하면 바뀐 폴더의 서비스가 자동 배포돼요. 설정을 바꿀 때는 `render.yaml` 수정 → push → Blueprint 계획 확인 → 승인. 비밀 값은 Render 대시보드에서 직접 넣어요.
- **Supabase**: DB 스키마는 `DB/supabase/migrations/`에 **새 마이그레이션 파일로만** 바꿔요. 운영 Auth 설정은 `DB/prod-auth/supabase/config.jsonc`로 반영해요.
- 자세한 내용: [`docs/2_TECH_SPEC.md`](docs/2_TECH_SPEC.md) §10
