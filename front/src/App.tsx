import { Route, Routes } from 'react-router'
import { AuthProvider } from './auth/AuthProvider.tsx'
import { GuestOnly, RequireAuth, RequireHousehold, RequireNoHousehold } from './auth/guards.tsx'
import AppLayout from './components/AppLayout.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import LoginPage from './pages/auth/LoginPage.tsx'
import SignupPage from './pages/auth/SignupPage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'
import OnboardingPage from './pages/onboarding/OnboardingPage.tsx'

// 라우트 (TS §9)
// - /login, /signup: 로그인하지 않은 사용자만
// - /onboarding: 로그인 + 가족 없음
// - /, /manage/*: 로그인 + 가족 있음 (관리 화면은 WU-11·WU-12에서 채워요)
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route element={<RequireNoHousehold />}>
            <Route path="/onboarding" element={<OnboardingPage />} />
          </Route>
          <Route element={<RequireHousehold />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/manage/*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  )
}
