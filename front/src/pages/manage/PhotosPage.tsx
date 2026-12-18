import { useRef, useState, type ChangeEvent } from 'react'
import { api, ApiError, describeError } from '../../lib/api.ts'
import { zonedParts } from '../../lib/dashboard.ts'
import {
  ACCEPT_ATTR,
  PHOTO_BUCKET,
  PHOTO_LIMIT,
  PhotoPrepareError,
  preparePhoto,
  type PhotoList,
} from '../../lib/photos.ts'
import { supabase } from '../../lib/supabase.ts'
import { FormMessage, LoadGate, MemberBadge } from './common.tsx'
import { useHouseholdInfo, useLoad, useMembers, useSubmit } from './hooks.ts'

// /manage/photos: 가족사진 (TS §6.3, WU-14)
// 한 장씩 차례로: 브라우저에서 줄이고 다시 저장(위치 정보 등 EXIF 제거) → 업로드 주소 받기 → Storage에 바로 올리기 → 등록.
// - 파일은 백엔드를 거치지 않아요. 등록까지 끝난 사진만 목록·슬라이드쇼에 나와요(CL E-44).
// - 200장 제한(T-8)은 서버가 확인해요. 넘으면 남은 사진은 올리지 않아요(CL E-42).

type ItemStatus = 'waiting' | 'preparing' | 'uploading' | 'done' | 'failed' | 'skipped'

interface UploadItem {
  key: string
  name: string
  status: ItemStatus
  message?: string
}

const STATUS_LABEL: Record<ItemStatus, string> = {
  waiting: '기다리는 중',
  preparing: '줄이는 중…',
  uploading: '올리는 중…',
  done: '올렸어요',
  failed: '올리지 못했어요',
  skipped: '올리지 않았어요',
}

const UPLOAD_FAILED = '사진을 올리지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.'

class LimitReached extends Error {}

/** 사진 한 장 올리기. 실패하면 사람이 읽을 수 있는 이유로 던져요. */
async function uploadOne(file: File, onUploading: () => void): Promise<void> {
  const prepared = await preparePhoto(file)
  onUploading()
  const { upload } = await api<{ upload: { storage_path: string; token: string; content_type: string } }>('/photos/upload-url', {
    method: 'POST',
    body: { content_type: prepared.blob.type || 'image/jpeg' },
  })
  const { error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .uploadToSignedUrl(upload.storage_path, upload.token, prepared.blob, { contentType: upload.content_type })
  if (error) throw new Error('upload failed')
  await api('/photos', {
    method: 'POST',
    body: { storage_path: upload.storage_path, width: prepared.width, height: prepared.height },
  })
}

function failureMessage(err: unknown): string {
  if (err instanceof PhotoPrepareError) return err.message
  if (err instanceof ApiError) return describeError(err)
  return UPLOAD_FAILED
}

export default function PhotosPage() {
  const { timeZone } = useHouseholdInfo()
  const members = useMembers()
  const photos = useLoad('photos', () => api<PhotoList>('/photos'))
  const [items, setItems] = useState<UploadItem[]>([])
  const [uploading, setUploading] = useState(false)
  const [summary, setSummary] = useState<{ error: string | null; done: string | null }>({ error: null, done: null })
  const inputRef = useRef<HTMLInputElement>(null)
  const action = useSubmit()

  const update = (key: string, patch: Partial<UploadItem>) =>
    setItems((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)))

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    // 같은 파일을 다시 골라도 change가 오게 비워요.
    e.target.value = ''
    if (files.length === 0 || uploading) return

    const batch = files.map((file, i) => ({ key: `${Date.now()}-${i}`, name: file.name, status: 'waiting' as ItemStatus }))
    setItems(batch)
    setUploading(true)
    setSummary({ error: null, done: null })
    action.clear()

    let ok = 0
    let failed = 0
    let limited = false
    for (const [i, file] of files.entries()) {
      const { key } = batch[i]
      if (limited) {
        update(key, { status: 'skipped', message: `가족사진은 ${PHOTO_LIMIT}장까지예요.` })
        failed += 1
        continue
      }
      try {
        update(key, { status: 'preparing' })
        await uploadOne(file, () => update(key, { status: 'uploading' })).catch((err: unknown) => {
          if (err instanceof ApiError && err.code === 'PHOTO_LIMIT_REACHED') throw new LimitReached(err.message)
          throw err
        })
        update(key, { status: 'done' })
        ok += 1
      } catch (err) {
        failed += 1
        if (err instanceof LimitReached) {
          limited = true
          update(key, { status: 'skipped', message: err.message })
        } else {
          update(key, { status: 'failed', message: failureMessage(err) })
        }
      }
    }

    setUploading(false)
    if (ok > 0) photos.reload()
    setSummary({
      done: ok > 0 ? `사진 ${ok}장을 올렸어요.` : null,
      error: failed > 0 ? `${failed}장은 올리지 못했어요. 아래에서 이유를 확인해 주세요.` : null,
    })
  }

  async function handleDelete(id: string) {
    if (!window.confirm('이 사진을 지울까요? 지운 사진은 되돌릴 수 없어요.')) return
    const ok = await action.submit(() => api(`/photos/${encodeURIComponent(id)}`, { method: 'DELETE' }), '사진을 지웠어요.')
    if (ok) photos.reload()
  }

  const memberList = members.state.status === 'ready' ? members.state.data : []
  const when = (iso: string) => {
    const p = zonedParts(new Date(iso), timeZone)
    const [, m, d] = p.date.split('-').map(Number)
    return `${m}월 ${d}일`
  }
  const count = photos.state.status === 'ready' ? photos.state.data.photos.length : null

  return (
    <main className="manage-main" aria-labelledby="photos-title">
      <h1 id="photos-title">가족사진</h1>
      <section className="card manage-form" aria-labelledby="photos-upload-title">
        <h2 id="photos-upload-title">사진 올리기</h2>
        <p className="hint">
          여러 장을 한 번에 고를 수 있어요. 올리기 전에 이 기기에서 사진을 줄이고(긴 변 1920px) <strong>위치 정보를 지워요.</strong>{' '}
          JPEG, PNG, WebP 사진만 되고, 가족당 {PHOTO_LIMIT}장까지예요. 대시보드를 한동안 쓰지 않으면 슬라이드쇼로 나와요.
        </p>
        <div className="button-row">
          <button type="button" className="button button-primary" disabled={uploading} onClick={() => inputRef.current?.click()}>
            {uploading ? '올리는 중…' : '사진 고르기'}
          </button>
          <input
            ref={inputRef}
            className="visually-hidden"
            type="file"
            accept={ACCEPT_ATTR}
            multiple
            aria-label="올릴 사진 고르기"
            onChange={(e) => void handleFiles(e)}
          />
        </div>
        {/* 일부만 올라간 경우 성공·실패를 둘 다 보여 줘요. */}
        <FormMessage error={null} done={summary.done} />
        <FormMessage error={summary.error} />
        {items.length > 0 && (
          <ul className="upload-list" aria-label="올리는 사진">
            {items.map((item) => (
              <li key={item.key} className={`upload-item upload-${item.status}`}>
                <span className="upload-name">{item.name}</span>
                <span className="upload-status">
                  {STATUS_LABEL[item.status]}
                  {item.message && ` · ${item.message}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="manage-list-section" aria-labelledby="photos-list-title">
        <h2 id="photos-list-title">
          사진 목록{count !== null && ` (${count}/${PHOTO_LIMIT})`}
        </h2>
        <FormMessage error={action.error} done={action.done} />
        <LoadGate state={photos.state} onRetry={photos.reload}>
          {({ photos: list }) =>
            list.length === 0 ? (
              <p className="hint">아직 사진이 없어요. 사진이 없으면 슬라이드쇼도 나오지 않아요.</p>
            ) : (
              <ul className="photo-grid">
                {list.map((photo) => {
                  const uploader = memberList.find((m) => m.id === photo.uploaded_by)
                  return (
                    <li key={photo.id} className="photo-card">
                      {photo.url ? (
                        <img className="photo-thumb" src={photo.url} alt={`${when(photo.created_at)}에 올린 사진`} loading="lazy" />
                      ) : (
                        <span className="photo-thumb photo-missing">사진을 불러오지 못했어요</span>
                      )}
                      <span className="manage-item-meta">
                        {photo.uploaded_by === null ? '탈퇴한 구성원' : uploader ? <MemberBadge member={uploader} /> : '구성원'} ·{' '}
                        {when(photo.created_at)}
                      </span>
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        disabled={action.busy}
                        onClick={() => void handleDelete(photo.id)}
                        aria-label={`${when(photo.created_at)}에 올린 사진 지우기`}
                      >
                        지우기
                      </button>
                    </li>
                  )
                })}
              </ul>
            )
          }
        </LoadGate>
      </section>
    </main>
  )
}
