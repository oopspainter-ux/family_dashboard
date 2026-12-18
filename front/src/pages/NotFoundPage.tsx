import { Link } from 'react-router'

// 없는 경로 (CL E-16). 데이터는 보여 주지 않아요.
export default function NotFoundPage() {
  return (
    <main className="status-screen">
      <h1>페이지를 찾을 수 없어요</h1>
      <p>주소를 다시 확인해 주세요.</p>
      <Link className="button button-primary" to="/">
        처음 화면으로
      </Link>
    </main>
  )
}
