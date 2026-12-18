import type { SupabaseClient } from '@supabase/supabase-js';
import ICAL from 'ical.js';
import { TtlCache } from '../lib/cache.js';
import { log } from '../lib/logger.js';
import { ExternalError, type Fetcher, fetchText } from './http.js';

// 구글 캘린더 비공개 iCal 주소 읽기 (TS §7, CL S-53·S-70~S-72).
// - 구글 캘린더 주소만 허용해요(SSRF 방지). 등록할 때뿐 아니라 가져올 때도 다시 확인해요:
//   가족 구성원은 Supabase API로 calendar_feeds에 직접 쓸 수 있어서(RLS는 같은 가족인지만 봄)
//   DB에 들어 있는 주소라고 믿지 않아요.
// - 리다이렉트는 따라가지 않고, 시간(5초)·크기(2MB)를 제한해요.
// - 반복 일정은 요청한 기간 안으로 펼쳐요. 원본 iCal은 15분 캐시해요.
// - 주소는 응답·로그·오류 메시지에 넣지 않아요. 응답에는 가린 주소만 보내요.

export const ICAL_HOST = 'calendar.google.com';
const ICAL_PATH = /^\/calendar\/ical\/[A-Za-z0-9._%+@-]{1,300}\/(private-[A-Za-z0-9]{8,200}|public)\/basic\.ics$/;

const FEED_TTL_MS = 15 * 60 * 1000;
const ERROR_TTL_MS = 5 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
/** 반복 일정 하나를 펼칠 때 최대 반복 횟수 (매일 반복 50년 남짓) */
const MAX_ITERATIONS_PER_EVENT = 20_000;
/** 캘린더 하나에서 돌려줄 최대 일정 수 */
const MAX_EVENTS_PER_FEED = 1_000;
const MAX_TITLE = 200;

/** 허용된 구글 캘린더 iCal 주소면 정리된 주소를, 아니면 null을 돌려줘요. */
export function normalizeIcalUrl(raw: string): string | null {
  const value = raw.trim();
  if (value.length > 2000 || /[\s\\]/.test(value)) return null;
  if (!value.toLowerCase().startsWith(`https://${ICAL_HOST}/`)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== ICAL_HOST || url.port !== '') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!ICAL_PATH.test(url.pathname)) return null;
  return url.href;
}

/** 응답용 가린 주소: 캘린더 id(대개 이메일)와 비공개 토큰을 모두 가려요. */
export function maskIcalUrl(raw: string): string {
  const isPublic = /\/public\/basic\.ics$/.test(raw);
  return `https://${ICAL_HOST}/calendar/ical/•••/${isPublic ? 'public' : 'private-•••'}/basic.ics`;
}

// ---------- 시간대 ----------

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

function offsetMs(instant: number, tz: string): number {
  const parts: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(new Date(instant))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** tz 시간대의 벽시계 시각 → 실제 시각 */
export function zonedTimeToUtc(
  t: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number },
  tz: string,
): Date {
  const guess = Date.UTC(t.year, t.month - 1, t.day, t.hour ?? 0, t.minute ?? 0, t.second ?? 0);
  const first = guess - offsetMs(guess, tz);
  const second = guess - offsetMs(first, tz);
  return new Date(second);
}

// ---------- iCal 해석 ----------

export interface CalendarEvent {
  uid: string;
  title: string;
  /** ISO 시각(UTC). 종일 일정은 가족 시간대의 그날 0시 */
  starts_at: string;
  /** ISO 시각(UTC). 종일 일정은 끝나는 다음 날 0시(포함하지 않음) */
  ends_at: string;
  all_day: boolean;
}

export interface ExpandRange {
  from: Date;
  to: Date;
}

type IcalTime = InstanceType<typeof ICAL.Time>;
type IcalEvent = InstanceType<typeof ICAL.Event>;
type IcalComponent = InstanceType<typeof ICAL.Component>;

function tzidOf(component: IcalComponent, prop: 'dtstart' | 'dtend'): string | null {
  const value = component.getFirstProperty(prop)?.getParameter('tzid');
  return typeof value === 'string' ? value : null;
}

/** ICAL.Time → 실제 시각. 시간대가 없거나 모르는 시간대면 가족 시간대로 봐요. */
function toInstant(time: IcalTime, tzid: string | null, fallbackTz: string): Date {
  const fields = { year: time.year, month: time.month, day: time.day };
  if (time.isDate) return zonedTimeToUtc(fields, fallbackTz);
  const full = { ...fields, hour: time.hour, minute: time.minute, second: time.second };
  const zoneId = time.zone?.tzid;
  if (zoneId === 'UTC' || zoneId === 'Z') {
    return new Date(Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second));
  }
  const tz = tzid && isValidTimeZone(tzid) ? tzid : fallbackTz;
  return zonedTimeToUtc(full, tz);
}

function cleanTitle(summary: unknown): string {
  const text = typeof summary === 'string' ? summary.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return (text || '(제목 없음)').slice(0, MAX_TITLE);
}

const isCancelled = (c: IcalComponent) => String(c.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED';

/**
 * iCal 글자를 해석해 기간(from 이상 ~ to 미만과 겹치는) 일정을 돌려줘요. 반복 일정은 펼쳐요.
 * EXDATE(빠진 날)와 RECURRENCE-ID(한 번만 바뀐 날), STATUS:CANCELLED 를 반영해요.
 */
export function expandIcs(text: string, range: ExpandRange, timeZone = 'Asia/Seoul'): CalendarEvent[] {
  let root: IcalComponent;
  try {
    root = new ICAL.Component(ICAL.parse(text));
  } catch {
    throw new ExternalError('invalid', 'ical parse failed');
  }
  if (root.name !== 'vcalendar') throw new ExternalError('invalid', 'not a vcalendar');

  const from = range.from.getTime();
  const to = range.to.getTime();
  const masters = new Map<string, IcalEvent>();
  const singles: IcalEvent[] = [];
  const exceptions: IcalComponent[] = [];

  for (const vevent of root.getAllSubcomponents('vevent')) {
    if (vevent.hasProperty('recurrence-id')) {
      exceptions.push(vevent);
      continue;
    }
    const event = new ICAL.Event(vevent);
    if (event.isRecurring() && event.uid) masters.set(event.uid, event);
    else singles.push(event);
  }
  for (const ex of exceptions) {
    const master = masters.get(String(ex.getFirstPropertyValue('uid') ?? ''));
    if (master) master.relateException(ex);
    else singles.push(new ICAL.Event(ex));
  }

  const out: CalendarEvent[] = [];
  const push = (item: IcalEvent, start: IcalTime, end: IcalTime | null) => {
    if (isCancelled(item.component)) return;
    const startTz = tzidOf(item.component, 'dtstart');
    const s = toInstant(start, startTz, timeZone);
    let e = end ? toInstant(end, tzidOf(item.component, 'dtend') ?? startTz, timeZone) : null;
    // 끝이 없으면: 종일은 하루, 시간 일정은 시작과 같은 시각
    if (!e || e.getTime() < s.getTime()) {
      e = start.isDate ? new Date(s.getTime() + 24 * 3600 * 1000) : s;
    }
    const overlaps = e.getTime() > from && s.getTime() < to;
    const instant = s.getTime() === e.getTime() && s.getTime() >= from && s.getTime() < to;
    if (!overlaps && !instant) return;
    out.push({
      uid: String(item.uid ?? ''),
      title: cleanTitle(item.summary),
      starts_at: s.toISOString(),
      ends_at: e.toISOString(),
      all_day: start.isDate,
    });
  };

  for (const event of singles) {
    if (out.length >= MAX_EVENTS_PER_FEED) break;
    if (!event.startDate) continue;
    push(event, event.startDate, event.endDate ?? null);
  }

  for (const event of masters.values()) {
    if (out.length >= MAX_EVENTS_PER_FEED || isCancelled(event.component)) continue;
    if (!event.startDate) continue;
    const startTz = tzidOf(event.component, 'dtstart');
    const iterator = event.iterator();
    for (let i = 0; i < MAX_ITERATIONS_PER_EVENT && out.length < MAX_EVENTS_PER_FEED; i++) {
      const next = iterator.next();
      if (!next) break;
      // 반복 시작 시각이 기간 끝을 지나면 멈춰요. (하루 넘는 일정도 있으니 시작 기준)
      if (toInstant(next, startTz, timeZone).getTime() >= to) break;
      const details = event.getOccurrenceDetails(next);
      push(details.item, details.startDate, details.endDate);
    }
  }

  return out.sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));
}

// ---------- 오류 문구 ----------

/** 외부 오류 → 사용자에게 보여 줄 짧은 문구 (last_error에도 저장). 주소는 넣지 않아요. */
export function feedErrorMessage(err: unknown): string {
  if (!(err instanceof ExternalError)) return '캘린더를 불러오지 못했어요.';
  switch (err.kind) {
    case 'timeout':
      return '캘린더 응답이 너무 늦어요.';
    case 'too_large':
      return '캘린더가 너무 커서 불러오지 못했어요.';
    case 'redirect':
    case 'http':
      return err.status === 404 || err.status === 403 || err.status === 401
        ? '캘린더 주소가 맞지 않거나 공유가 해제됐어요.'
        : '캘린더 서버에서 오류가 났어요.';
    case 'invalid':
      return 'iCal 형식이 아니에요.';
    case 'not_allowed':
      return '구글 캘린더 주소가 아니라서 불러오지 않았어요.';
    default:
      return '캘린더에 연결하지 못했어요.';
  }
}

// ---------- 서비스 ----------

export interface FeedEvent extends CalendarEvent {
  feed_id: string;
  member_id: string;
}
export interface FeedError {
  feed_id: string;
  member_id: string;
  label: string;
  message: string;
}

type FeedRow = { id: string; member_id: string; label: string; ical_url: string; last_error: string | null };

export function createIcalService(opts: { fetcher: Fetcher; now?: () => number }) {
  const limits = { fetcher: opts.fetcher, maxBytes: MAX_BYTES, accept: 'text/calendar, text/plain;q=0.5' };
  const cache = new TtlCache<string>({ ttlMs: FEED_TTL_MS, errorTtlMs: ERROR_TTL_MS, maxEntries: 50, now: opts.now });
  const now = opts.now ?? Date.now;

  /** 원본 iCal 글자 (15분 캐시). fresh는 이번에 새로 받아 왔는지. */
  async function fetchFeed(rawUrl: string): Promise<{ text: string; fresh: boolean }> {
    const url = normalizeIcalUrl(rawUrl);
    if (!url) throw new ExternalError('not_allowed', 'ical url not allowed');
    let fresh = false;
    const text = await cache.getOrLoad(url, async () => {
      fresh = true;
      return fetchText(url, limits);
    });
    return { text, fresh };
  }

  return {
    fetchFeed,

    /**
     * 가족의 모든 캘린더 일정을 기간 안으로 펼쳐 합쳐요. 실패한 캘린더만 빠지고 errors에 들어가요.
     * last_fetched_at·last_error는 사용자 토큰 클라이언트로 기록해요(RLS 적용).
     */
    async loadHouseholdEvents(
      supabase: SupabaseClient,
      householdId: string,
      range: ExpandRange,
      timeZone: string,
    ): Promise<{ events: FeedEvent[]; errors: FeedError[] }> {
      const { data, error } = await supabase
        .from('calendar_feeds')
        .select('id, member_id, label, ical_url, last_error')
        .eq('household_id', householdId)
        .order('created_at');
      if (error) throw new Error(`calendar_feeds read failed (${error.code})`);
      const feeds = (data ?? []) as FeedRow[];

      const results = await Promise.all(
        feeds.map(async (feed) => {
          try {
            const { text, fresh } = await fetchFeed(feed.ical_url);
            const events = expandIcs(text, range, timeZone).map((e) => ({ ...e, feed_id: feed.id, member_id: feed.member_id }));
            if (fresh || feed.last_error) {
              await record(supabase, feed.id, { last_fetched_at: new Date(now()).toISOString(), last_error: null });
            }
            return { events, error: null };
          } catch (err) {
            const message = feedErrorMessage(err);
            if (feed.last_error !== message) await record(supabase, feed.id, { last_error: message });
            return { events: [], error: { feed_id: feed.id, member_id: feed.member_id, label: feed.label, message } };
          }
        }),
      );

      return {
        events: results.flatMap((r) => r.events).sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
        errors: results.flatMap((r) => (r.error ? [r.error] : [])),
      };
    },

    clearCache() {
      cache.clear();
    },
  };
}

async function record(supabase: SupabaseClient, feedId: string, values: Record<string, string | null>) {
  const { error } = await supabase.from('calendar_feeds').update(values).eq('id', feedId);
  if (error) log('warn', 'calendar_feeds status update failed', { code: error.code });
}

export type IcalService = ReturnType<typeof createIcalService>;
