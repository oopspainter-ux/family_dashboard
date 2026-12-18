import { NavLink, Outlet } from 'react-router'
import './manage.css'

// /manage/* 공통 틀: 관리 화면 사이를 오가는 메뉴 + 대시보드로 돌아가기.
// 휴대폰에서도 쓰기 쉽게 메뉴는 가로로 넘기고, 본문은 한 줄 폼으로 쌓여요.
const LINKS = [
  { to: '/manage/events', label: '일정' },
  { to: '/manage/kids', label: '아이' },
  { to: '/manage/chores', label: '할 일' },
  { to: '/manage/meals', label: '저녁 메뉴' },
  { to: '/manage/lists', label: '장보기·할 일' },
  { to: '/manage/memos', label: '메모' },
  { to: '/manage/anniversaries', label: '기념일' },
  { to: '/manage/calendars', label: '구글 캘린더' },
  { to: '/manage/photos', label: '사진' },
  { to: '/manage/family', label: '가족 설정' },
  { to: '/manage/account', label: '계정' },
]

export default function ManageLayout() {
  return (
    <div className="manage-page">
      <nav className="manage-nav" aria-label="관리 메뉴">
        <NavLink to="/" end className="manage-nav-home">
          ← 대시보드
        </NavLink>
        {LINKS.map((link) => (
          <NavLink key={link.to} to={link.to} className={({ isActive }) => (isActive ? 'manage-nav-link active' : 'manage-nav-link')}>
            {link.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  )
}
