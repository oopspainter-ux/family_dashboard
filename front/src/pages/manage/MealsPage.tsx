import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api.ts'
import { addDays, dateLabel, todayIn } from '../../lib/dashboard.ts'
import { mondayOf, type Meal } from '../../lib/manage.ts'
import { FormMessage, LoadGate } from './common.tsx'
import { useHouseholdInfo, useLoad, useSubmit } from './hooks.ts'

// /manage/meals: 날짜별 저녁 메뉴 (PRD C-5)
// 이번 주 월요일부터 2주를 한 줄씩 보여 줘요. 다른 주는 "이전 주·다음 주"로 옮겨 가요. 칸을 비우고 저장하면 지워요.

const DAYS_SHOWN = 14

export default function MealsPage() {
  const { timeZone } = useHouseholdInfo()
  const today = todayIn(timeZone)
  const [start, setStart] = useState(() => mondayOf(today))
  const end = addDays(start, DAYS_SHOWN - 1)
  const mealsPath = `/meals?from=${start}&to=${end}`
  const meals = useLoad(mealsPath, () => api<{ meals: Meal[] }>(mealsPath).then((r) => r.meals))

  const dates = Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(start, i))

  return (
    <main className="manage-main" aria-labelledby="meals-title">
      <h1 id="meals-title">저녁 메뉴</h1>
      <div className="button-row meals-range">
        <button type="button" className="button button-secondary" onClick={() => setStart(addDays(start, -7))}>
          ← 이전 주
        </button>
        <span className="meals-range-label">
          {dateLabel(start)} ~ {dateLabel(end)}
        </span>
        <button type="button" className="button button-secondary" onClick={() => setStart(addDays(start, 7))}>
          다음 주 →
        </button>
        {start !== mondayOf(today) && (
          <button type="button" className="button button-secondary" onClick={() => setStart(mondayOf(today))}>
            이번 주
          </button>
        )}
      </div>
      <LoadGate state={meals.state} onRetry={() => meals.reload()}>
        {(list) => {
          const byDate = new Map(list.map((m) => [m.date, m]))
          return (
            <ul className="meal-list">
              {dates.map((date) => (
                <MealRow
                  key={date}
                  date={date}
                  today={today}
                  meal={byDate.get(date) ?? null}
                  onSaved={() => meals.reload()}
                />
              ))}
            </ul>
          )
        }}
      </LoadGate>
    </main>
  )
}

function MealRow({ date, today, meal, onSaved }: { date: string; today: string; meal: Meal | null; onSaved: () => void }) {
  const [menu, setMenu] = useState(meal?.dinner_menu ?? '')
  const save = useSubmit({ dinner_menu: '저녁 메뉴' })
  const changed = menu.trim() !== (meal?.dinner_menu ?? '')
  const inputId = `meal-${date}`

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const value = menu.trim()
    if (!value && !meal) return
    const ok = await save.submit(async () => {
      if (!value) await api(`/meals/${date}`, { method: 'DELETE' })
      else await api(`/meals/${date}`, { method: 'PUT', body: { dinner_menu: value } })
    }, value ? '저장했어요.' : '지웠어요.')
    if (ok) onSaved()
  }

  const className = ['meal-row', date === today ? 'today' : '', date < today ? 'past' : ''].filter(Boolean).join(' ')
  return (
    <li className={className}>
      <form className="meal-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor={inputId} className="meal-date">
          {dateLabel(date)}
          {date === today && <span className="today-badge">오늘</span>}
        </label>
        <input
          id={inputId}
          value={menu}
          maxLength={200}
          placeholder="아직 정하지 않았어요"
          onChange={(e) => (setMenu(e.target.value), save.clear())}
        />
        <button type="submit" className="button button-secondary" disabled={save.busy || !changed} aria-label={`${dateLabel(date)} 저녁 메뉴 저장`}>
          {menu.trim() === '' && meal ? '지우기' : '저장'}
        </button>
      </form>
      <FormMessage error={save.error} done={save.done} />
    </li>
  )
}
