import { useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../auth/authContext.ts'

// 로그인한 화면의 공통 틀: 위쪽 띠(가족 이름, 관리 화면 링크, 내 이름, 로그아웃)와 본문.
export default function AppLayout() {
  const { meState, signOut } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [busy, setBusy] = useState(false)
  const me = meState.status === 'ready' ? meState.me : null

  async function handleSignOut() {
    if (busy) return
    setBusy(true)
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <span className="app-title">{me?.household?.name ?? '가족 대시보드'}</span>
        <span className="app-header-right">
          {me?.household && !pathname.startsWith('/manage') && (
            <Link className="app-header-link" to="/manage/events">
              관리
            </Link>
          )}
          {me?.member && <span className="app-user">{me.member.display_name}</span>}
          <button type="button" className="button button-secondary" onClick={handleSignOut} disabled={busy}>
            로그아웃
          </button>
        </span>
      </header>
      <Outlet />
    </div>
  )
}
