import { Navigate, Route, Routes } from 'react-router'
import { AuthProvider } from './auth/AuthProvider.tsx'
import { GuestOnly, RequireAuth, RequireHousehold, RequireNoHousehold } from './auth/guards.tsx'
import AppLayout from './components/AppLayout.tsx'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import LoginPage from './pages/auth/LoginPage.tsx'
import AccountPage from './pages/manage/AccountPage.tsx'
import AnniversariesPage from './pages/manage/AnniversariesPage.tsx'
import CalendarsPage from './pages/manage/CalendarsPage.tsx'
import ChoresPage from './pages/manage/ChoresPage.tsx'
import EventsPage from './pages/manage/EventsPage.tsx'
import FamilyPage from './pages/manage/FamilyPage.tsx'
import KidsPage from './pages/manage/KidsPage.tsx'
import ListsPage from './pages/manage/ListsPage.tsx'
import ManageLayout from './pages/manage/ManageLayout.tsx'
import MealsPage from './pages/manage/MealsPage.tsx'
import MemosPage from './pages/manage/MemosPage.tsx'
import PhotosPage from './pages/manage/PhotosPage.tsx'
import SignupPage from './pages/auth/SignupPage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'
import OnboardingPage from './pages/onboarding/OnboardingPage.tsx'

// 라우트 (TS §9)
// - /login, /signup: 로그인하지 않은 사용자만
// - /onboarding: 로그인 + 가족 없음
// - /, /manage/*: 로그인 + 가족 있음
//   관리 화면 WU-11: events, kids, chores, meals / WU-12: lists, memos, anniversaries, calendars, family, account / WU-14: photos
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
            <Route path="/manage" element={<ManageLayout />}>
              <Route index element={<Navigate to="/manage/events" replace />} />
              <Route path="events" element={<EventsPage />} />
              <Route path="kids" element={<KidsPage />} />
              <Route path="chores" element={<ChoresPage />} />
              <Route path="meals" element={<MealsPage />} />
              <Route path="lists" element={<ListsPage />} />
              <Route path="memos" element={<MemosPage />} />
              <Route path="anniversaries" element={<AnniversariesPage />} />
              <Route path="calendars" element={<CalendarsPage />} />
              <Route path="photos" element={<PhotosPage />} />
              <Route path="family" element={<FamilyPage />} />
              <Route path="account" element={<AccountPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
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
