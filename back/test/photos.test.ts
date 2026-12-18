import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  cleanupUsers,
  closeTestDb,
  createTestUser,
  directClient,
  testDb,
  uploadToSignedUrl,
  type TestUser,
} from './helpers/supabase.js';

// WU-08 사진 API 테스트 (TS §6.3)
// 가족 A(adminA) / 가족 B(adminB). B는 A의 사진을 보거나 지울 수 없어야 해요.

const app = createApp();
const created: TestUser[] = [];
let adminA: TestUser;
let adminB: TestUser;
let householdA: string;
let householdB: string;

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const api = (path: string) => `/api/v1${path}`;
// 형식 검사는 Content-Type 기준이라 내용은 아무 바이트여도 돼요 (PNG 서명만 붙임).
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);

async function issue(user: TestUser, contentType = 'image/png') {
  return request(app).post(api('/photos/upload-url')).set(auth(user)).send({ content_type: contentType });
}

async function uploadAndRegister(user: TestUser) {
  const issued = await issue(user);
  expect(issued.status).toBe(201);
  const { storage_path, token } = issued.body.upload;
  const up = await uploadToSignedUrl(storage_path, token, PNG, 'image/png');
  expect(up.error).toBeNull();
  const reg = await request(app).post(api('/photos')).set(auth(user)).send({ storage_path, width: 4, height: 3 });
  expect(reg.status).toBe(201);
  return reg.body.photo as { id: string; storage_path: string };
}

async function fileCount(householdId: string) {
  const { rows } = await testDb().query(
    `select count(*)::int as n from storage.objects where bucket_id = 'family-photos' and name like $1`,
    [`${householdId}/%`],
  );
  return rows[0].n as number;
}

beforeAll(async () => {
  adminA = await createTestUser('photo-a');
  adminB = await createTestUser('photo-b');
  created.push(adminA, adminB);
  householdA = (await request(app).post(api('/households')).set(auth(adminA)).send({ name: '사진 A' })).body.household.id;
  householdB = (await request(app).post(api('/households')).set(auth(adminB)).send({ name: '사진 B' })).body.household.id;
  expect(householdA).toBeTruthy();
  expect(householdB).toBeTruthy();
});

afterAll(async () => {
  await cleanupUsers(created);
  await closeTestDb();
});

describe('발급 → 업로드 → 등록 → 목록 → 삭제', () => {
  let photoId: string;
  let path: string;

  it('업로드 주소 발급 (201): 내 가족 폴더, uuid 파일 이름, 형식에 맞는 확장자', async () => {
    const res = await issue(adminA, 'image/jpeg');
    expect(res.status).toBe(201);
    expect(res.body.upload.storage_path).toMatch(new RegExp(`^${householdA}/[0-9a-f-]{36}\\.jpg$`));
    expect(res.body.upload).toMatchObject({ content_type: 'image/jpeg', max_bytes: 5242880 });
    expect(typeof res.body.upload.token).toBe('string');
    expect(res.body.upload.signed_url).toContain('/storage/v1/object/upload/sign/family-photos/');
    // 쓰지 않은 주소는 파일이 생기지 않아요.
    expect(await fileCount(householdA)).toBe(0);
  });

  it('업로드 → 등록 (201): 크기는 Storage에서 읽은 값, 올린 사람은 나', async () => {
    const issued = await issue(adminA);
    path = issued.body.upload.storage_path;
    const up = await uploadToSignedUrl(path, issued.body.upload.token, PNG, 'image/png');
    expect(up.error).toBeNull();

    const res = await request(app).post(api('/photos')).set(auth(adminA)).send({ storage_path: path, width: 1920, height: 1080 });
    expect(res.status).toBe(201);
    expect(res.body.photo).toMatchObject({ storage_path: path, width: 1920, height: 1080, size_bytes: PNG.length });
    const me = await request(app).get(api('/me')).set(auth(adminA));
    expect(res.body.photo.uploaded_by).toBe(me.body.member.id);
    photoId = res.body.photo.id;
  });

  it('같은 파일을 두 번 등록하면 409', async () => {
    const res = await request(app).post(api('/photos')).set(auth(adminA)).send({ storage_path: path, width: 1, height: 1 });
    expect(res.status).toBe(409);
  });

  it('목록: 서명된 보기 주소(1시간)로 실제 파일을 받을 수 있어요', async () => {
    const res = await request(app).get(api('/photos')).set(auth(adminA));
    expect(res.status).toBe(200);
    expect(res.body.expires_in).toBe(3600);
    expect(res.body.photos).toHaveLength(1);
    const [photo] = res.body.photos;
    expect(photo.id).toBe(photoId);
    expect(photo.url).toContain('/storage/v1/object/sign/family-photos/');

    const file = await fetch(photo.url);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
    // 서명 주소의 만료 시각이 약 1시간 뒤
    const token = new URL(photo.url).searchParams.get('token')!;
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(3600);
  });

  it('삭제 (204): 파일과 정보가 함께 없어져요', async () => {
    const res = await request(app).delete(api(`/photos/${photoId}`)).set(auth(adminA));
    expect(res.status).toBe(204);
    expect((await request(app).get(api('/photos')).set(auth(adminA))).body.photos).toHaveLength(0);
    expect(await fileCount(householdA)).toBe(0);
    expect((await request(app).delete(api(`/photos/${photoId}`)).set(auth(adminA))).status).toBe(404);
  });
});

describe('형식·크기 거부', () => {
  it.each(['image/svg+xml', 'text/html', 'image/gif', 'application/octet-stream'])(
    '허용되지 않은 형식 %s → 400',
    async (type) => {
      const res = await issue(adminA, type);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    },
  );

  it('알 수 없는 필드·빈 본문 → 400', async () => {
    expect((await request(app).post(api('/photos/upload-url')).set(auth(adminA)).send({})).status).toBe(400);
    const extra = await request(app)
      .post(api('/photos/upload-url'))
      .set(auth(adminA))
      .send({ content_type: 'image/png', path: `${householdB}/x.png` });
    expect(extra.status).toBe(400);
  });

  it('서명된 업로드 주소로 text/html·svg를 올리면 Storage가 거부해요 (S-34)', async () => {
    for (const type of ['text/html', 'image/svg+xml']) {
      const issued = await issue(adminA);
      const up = await uploadToSignedUrl(issued.body.upload.storage_path, issued.body.upload.token, PNG, type);
      expect(up.error).not.toBeNull();
    }
    expect(await fileCount(householdA)).toBe(0);
  });

  it('5MB 넘는 파일은 Storage가 거부해요', async () => {
    const issued = await issue(adminA);
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const up = await uploadToSignedUrl(issued.body.upload.storage_path, issued.body.upload.token, big, 'image/png');
    expect(up.error).not.toBeNull();
    expect(await fileCount(householdA)).toBe(0);
  });

  it('올리지 않은 파일 등록 → 400 UPLOAD_NOT_FOUND', async () => {
    const res = await request(app)
      .post(api('/photos'))
      .set(auth(adminA))
      .send({ storage_path: `${householdA}/${randomUUID()}.png`, width: 1, height: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UPLOAD_NOT_FOUND');
  });

  it('잘못된 경로·크기 값 → 400', async () => {
    const bad = [
      { storage_path: `${householdA}/../x.png`, width: 1, height: 1 },
      { storage_path: `${householdA}/${randomUUID()}.gif`, width: 1, height: 1 },
      { storage_path: `${householdA}/${randomUUID().toUpperCase()}.png`, width: 1, height: 1 },
      { storage_path: `${householdA}/${randomUUID()}.png`, width: 0, height: 1 },
      { storage_path: `${householdA}/${randomUUID()}.png`, width: 1, height: 10001 },
      { storage_path: `${householdA}/${randomUUID()}.png`, width: 1, height: 1, size_bytes: 1 },
    ];
    for (const body of bad) {
      const res = await request(app).post(api('/photos')).set(auth(adminA)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('확장자와 다른 형식으로 올린 파일은 등록 거부 + 파일 삭제', async () => {
    const issued = await issue(adminA, 'image/png');
    const up = await uploadToSignedUrl(issued.body.upload.storage_path, issued.body.upload.token, PNG, 'image/jpeg');
    expect(up.error).toBeNull();
    expect(await fileCount(householdA)).toBe(1);
    const res = await request(app)
      .post(api('/photos'))
      .set(auth(adminA))
      .send({ storage_path: issued.body.upload.storage_path, width: 1, height: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PHOTO');
    expect(await fileCount(householdA)).toBe(0);
  });
});

describe('다른 가족 사진', () => {
  let photo: { id: string; storage_path: string };

  beforeAll(async () => {
    photo = await uploadAndRegister(adminA);
  });

  it('B의 목록에 A 사진이 없어요', async () => {
    const res = await request(app).get(api('/photos')).set(auth(adminB));
    expect(res.status).toBe(200);
    expect(res.body.photos).toEqual([]);
  });

  it('B가 A 사진을 지우면 404, 파일·정보는 그대로', async () => {
    const res = await request(app).delete(api(`/photos/${photo.id}`)).set(auth(adminB));
    expect(res.status).toBe(404);
    expect(await fileCount(householdA)).toBe(1);
    expect((await request(app).get(api('/photos')).set(auth(adminA))).body.photos).toHaveLength(1);
  });

  it('B가 A 폴더의 파일을 자기 사진으로 등록할 수 없어요 (400)', async () => {
    const res = await request(app)
      .post(api('/photos'))
      .set(auth(adminB))
      .send({ storage_path: photo.storage_path, width: 1, height: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UPLOAD_NOT_FOUND');
  });

  it('B 토큰으로 Supabase를 직접 불러도 A 파일을 받거나 서명 주소를 만들 수 없어요', async () => {
    const storage = directClient(adminB).storage.from('family-photos');
    expect((await storage.download(photo.storage_path)).error).not.toBeNull();
    expect((await storage.createSignedUrl(photo.storage_path, 60)).error).not.toBeNull();
    expect((await storage.createSignedUploadUrl(`${householdA}/${randomUUID()}.png`)).error).not.toBeNull();
    expect((await storage.list(householdA)).data ?? []).toEqual([]);
  });

  it('공개 주소 형식으로는 받을 수 없어요 (비공개 버킷, S-30)', async () => {
    const res = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/public/family-photos/${photo.storage_path}`);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('A는 지울 수 있어요', async () => {
    expect((await request(app).delete(api(`/photos/${photo.id}`)).set(auth(adminA))).status).toBe(204);
    expect(await fileCount(householdA)).toBe(0);
  });
});

describe('남은 파일 정리 (WU-15)', () => {
  const exists = async (path: string) => {
    const { rows } = await testDb().query(
      `select count(*)::int as n from storage.objects where bucket_id = 'family-photos' and name = $1`,
      [path],
    );
    return rows[0].n === 1;
  };
  const backdate = (path: string) =>
    testDb().query(
      `update storage.objects set created_at = now() - interval '3 hours' where bucket_id = 'family-photos' and name = $1`,
      [path],
    );

  it('2시간 넘게 등록되지 않은 파일만 다음 발급 때 지워져요 (등록된 사진·방금 올린 파일은 그대로)', async () => {
    // ① 등록 안 된 오래된 파일 (Storage에 직접 올린 경우와 같음)
    const stale = (await issue(adminA)).body.upload;
    expect((await uploadToSignedUrl(stale.storage_path, stale.token, PNG, 'image/png')).error).toBeNull();
    await backdate(stale.storage_path);
    // ② 등록된 오래된 사진
    const kept = await uploadAndRegister(adminA);
    await backdate(kept.storage_path);
    // ③ 방금 올리고 아직 등록 전인 파일
    const fresh = (await issue(adminA)).body.upload;
    expect((await uploadToSignedUrl(fresh.storage_path, fresh.token, PNG, 'image/png')).error).toBeNull();

    expect((await issue(adminA)).status).toBe(201);

    expect(await exists(stale.storage_path)).toBe(false);
    expect(await exists(kept.storage_path)).toBe(true);
    expect(await exists(fresh.storage_path)).toBe(true);

    // 정리: 등록된 사진은 API로, 방금 올린 파일은 테스트 DB에서 지워요.
    expect((await request(app).delete(api(`/photos/${kept.id}`)).set(auth(adminA))).status).toBe(204);
    await backdate(fresh.storage_path);
    expect((await issue(adminA)).status).toBe(201);
    expect(await exists(fresh.storage_path)).toBe(false);
  });
});

describe('가족당 200장 제한', () => {
  let pending: { storage_path: string; token: string };

  it('199장일 때는 발급돼요', async () => {
    // 200장을 실제로 올리지 않고 photos 행만 채워요 (파일 없는 행, 로컬 테스트 DB 전용)
    await testDb().query(
      `insert into public.photos (household_id, storage_path, width, height, size_bytes)
       select $1::uuid, $1::text || '/' || gen_random_uuid() || '.jpg', 10, 10, 100 from generate_series(1, 199)`,
      [householdB],
    );
    const res = await issue(adminB);
    expect(res.status).toBe(201);
    pending = res.body.upload;
  });

  it('200장째 등록은 되고, 그다음 발급은 409 PHOTO_LIMIT_REACHED', async () => {
    // 두 번째 주소를 미리 받아 둬요 (동시에 여러 장 올리는 경우)
    const second = (await issue(adminB)).body.upload;

    expect((await uploadToSignedUrl(pending.storage_path, pending.token, PNG, 'image/png')).error).toBeNull();
    const reg = await request(app).post(api('/photos')).set(auth(adminB)).send({ storage_path: pending.storage_path, width: 1, height: 1 });
    expect(reg.status).toBe(201);

    const res = await issue(adminB);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHOTO_LIMIT_REACHED');

    // 미리 받은 주소로 올려도 등록 단계에서 거부되고 파일은 지워져요.
    expect((await uploadToSignedUrl(second.storage_path, second.token, PNG, 'image/png')).error).toBeNull();
    const late = await request(app).post(api('/photos')).set(auth(adminB)).send({ storage_path: second.storage_path, width: 1, height: 1 });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('PHOTO_LIMIT_REACHED');
    expect(await fileCount(householdB)).toBe(1);
  });
});

describe('인증·가족', () => {
  it('토큰 없음 → 401', async () => {
    expect((await request(app).get(api('/photos'))).status).toBe(401);
    expect((await request(app).post(api('/photos/upload-url')).send({ content_type: 'image/png' })).status).toBe(401);
  });

  it('잘못된 id → 400', async () => {
    expect((await request(app).delete(api('/photos/not-a-uuid')).set(auth(adminA))).status).toBe(400);
  });
});
