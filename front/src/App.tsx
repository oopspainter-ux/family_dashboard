import { Route, Routes } from 'react-router'
import DashboardPage from './pages/dashboard/DashboardPage.tsx'
import LoginPage from './pages/auth/LoginPage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'

// 빈 라우트만 있는 뼈대예요. 로그인 보호와 실제 화면은 WU-09 이후에 만들어요.
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<DashboardPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
