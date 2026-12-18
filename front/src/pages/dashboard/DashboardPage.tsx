import { useAuth } from '../../auth/authContext.ts'

// / 대시보드: WU-09에서는 빈 화면이에요. 6칸은 WU-10에서 채워요.
export default function DashboardPage() {
  const { meState } = useAuth()
  const household = meState.status === 'ready' ? meState.me.household : null

  return (
    <main className="dashboard-page">
      <h1>{household?.name}</h1>
      <p className="lead">대시보드가 곧 여기에 표시돼요.</p>
    </main>
  )
}
