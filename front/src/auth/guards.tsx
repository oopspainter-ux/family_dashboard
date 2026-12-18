import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router'
import { ErrorScreen, LoadingScreen } from '../components/StatusScreen.tsx'
import { loginPathFor, safeNextPath } from '../lib/redirect.ts'
import { useAuth } from './authContext.ts'

// 로그인한 사용자만 통과. 확인 전에는 아무 데이터도 그리지 않아요 (TS §9, CL E-10).
export function RequireAuth() {
  const { session } = useAuth()
  const location = useLocation()
  if (session === undefined) return <LoadingScreen />
  if (session === null) {
    return <Navigate to={loginPathFor(location.pathname + location.search + location.hash)} replace />
  }
  return <Outlet />
}

// 가족이 있어야 하는 화면. 없으면 온보딩으로 (CL E-14).
export function RequireHousehold() {
  const { meState, reloadMe } = useAuth()
  if (meState.status === 'error') return <ErrorScreen message={meState.message} onRetry={() => void reloadMe()} />
  if (meState.status !== 'ready') return <LoadingScreen />
  if (!meState.me.household) return <Navigate to="/onboarding" replace />
  return <Outlet />
}

// 온보딩: 이미 가족이 있으면 대시보드로 (CL E-15).
export function RequireNoHousehold() {
  const { meState, reloadMe } = useAuth()
  if (meState.status === 'error') return <ErrorScreen message={meState.message} onRetry={() => void reloadMe()} />
  if (meState.status !== 'ready') return <LoadingScreen />
  if (meState.me.household) return <Navigate to="/" replace />
  return <Outlet />
}

// 로그인·가입 화면: 이미 로그인했으면 원래 가려던 곳(우리 사이트 안)으로 (CL E-11).
export function GuestOnly() {
  const { session } = useAuth()
  const [params] = useSearchParams()
  if (session === undefined) return <LoadingScreen />
  if (session) return <Navigate to={safeNextPath(params.get('next'))} replace />
  return <Outlet />
}
