# family_dashboard

주방이나 현관 벽의 태블릿에 띄워 두는 **가족 대시보드** 웹 앱입니다.

> 🚧 준비 중인 프로젝트입니다.

## 계획한 기능

- 시계, 날짜, 날씨, 미세먼지
- 가족 캘린더 (구성원별 색 구분)
- 아이 존: 오늘 시간표, 준비물, 학원 일정, 할 일 체크와 포인트
- 오늘 급식(NEIS)과 저녁 메뉴
- 장보기와 공용 할 일 목록
- 가족 메모판, 분리수거 요일, 기념일 D-day
- 쓰지 않을 때는 가족사진 슬라이드쇼

## 기술 스택 (예정)

- 프론트엔드: Render Static Site
- 데이터, 로그인, 실시간 동기화: Supabase (DB, Auth, Realtime, Edge Functions)
- 여러 가족이 쓸 수 있도록 가족(household) 단위로 데이터를 나누고 RLS로 보호

## 개발 환경

```bash
npm install          # Supabase CLI(개발용 패키지) 설치
npx supabase --help  # Supabase CLI 사용
```
