// 확인 중·오류 같은 전체 화면 안내. 보호된 데이터는 그리지 않아요.
export function LoadingScreen() {
  return (
    <main className="status-screen" aria-busy="true">
      <p>불러오는 중이에요…</p>
    </main>
  )
}

export function ErrorScreen({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <main className="status-screen">
      <p role="alert">{message}</p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          다시 시도
        </button>
      )}
    </main>
  )
}
