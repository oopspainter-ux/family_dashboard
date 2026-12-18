import {
  academyCreate,
  academyList,
  academyUpdate,
  anniversaryCreate,
  anniversaryUpdate,
  eventCreate,
  eventList,
  eventUpdate,
  listCreate,
  listList,
  listUpdate,
  memoCreate,
  memoUpdate,
  supplyCreate,
  supplyList,
  supplyUpdate,
  timetableCreate,
  timetableList,
  timetableUpdate,
} from '../schemas/features.js';
import { crudRouter } from './crud.js';

// 공통 CRUD 패턴(crud.ts)으로 만드는 기능 리소스들 (TS §8)

export const eventsRouter = () =>
  crudRouter({
    table: 'events',
    columns: 'id, household_id, member_id, title, starts_at, ends_at, all_day, created_at',
    names: { one: 'event', many: 'events' },
    createBody: eventCreate,
    updateBody: eventUpdate,
    listQuery: eventList,
    applyListQuery: (q, { from, to, member_id }) => {
      if (from) q = q.gte('ends_at', from);
      if (to) q = q.lt('starts_at', to);
      if (member_id) q = q.eq('member_id', member_id);
      return q;
    },
    order: [{ column: 'starts_at' }, { column: 'id' }],
    messages: { notFound: '일정을 찾을 수 없어요.' },
  });

export const timetableRouter = () =>
  crudRouter({
    table: 'timetable_entries',
    columns: 'id, household_id, member_id, weekday, period, subject, created_at',
    names: { one: 'entry', many: 'entries' },
    createBody: timetableCreate,
    updateBody: timetableUpdate,
    listQuery: timetableList,
    applyListQuery: (q, { member_id, weekday }) => {
      if (member_id) q = q.eq('member_id', member_id);
      if (weekday) q = q.eq('weekday', weekday);
      return q;
    },
    order: [{ column: 'member_id' }, { column: 'weekday' }, { column: 'period' }],
    messages: { notFound: '시간표 항목을 찾을 수 없어요.', conflict: '그 요일·교시에는 이미 과목이 있어요.' },
  });

export const suppliesRouter = () =>
  crudRouter({
    table: 'supplies',
    columns: 'id, household_id, member_id, weekday, date, item, created_at',
    names: { one: 'supply', many: 'supplies' },
    createBody: supplyCreate,
    updateBody: supplyUpdate,
    listQuery: supplyList,
    applyListQuery: (q, { member_id, weekday, date }) => {
      if (member_id) q = q.eq('member_id', member_id);
      if (weekday) q = q.eq('weekday', weekday);
      if (date) q = q.eq('date', date);
      return q;
    },
    order: [{ column: 'created_at' }, { column: 'id' }],
    messages: { notFound: '준비물을 찾을 수 없어요.' },
  });

export const academiesRouter = () =>
  crudRouter({
    table: 'academy_schedules',
    columns: 'id, household_id, member_id, name, weekday, start_time, end_time, created_at',
    names: { one: 'academy', many: 'academies' },
    createBody: academyCreate,
    updateBody: academyUpdate,
    listQuery: academyList,
    applyListQuery: (q, { member_id, weekday }) => {
      if (member_id) q = q.eq('member_id', member_id);
      if (weekday) q = q.eq('weekday', weekday);
      return q;
    },
    order: [{ column: 'weekday' }, { column: 'start_time' }, { column: 'id' }],
    messages: { notFound: '학원 일정을 찾을 수 없어요.' },
  });

export const listsRouter = () =>
  crudRouter({
    table: 'list_items',
    columns: 'id, household_id, list_type, title, done, created_at',
    names: { one: 'item', many: 'items' },
    createBody: listCreate,
    updateBody: listUpdate,
    listQuery: listList,
    applyListQuery: (q, { list_type, done }) => {
      if (list_type) q = q.eq('list_type', list_type);
      if (done !== undefined) q = q.eq('done', done);
      return q;
    },
    order: [{ column: 'done' }, { column: 'created_at' }, { column: 'id' }],
    messages: { notFound: '목록 항목을 찾을 수 없어요.' },
  });

export const memosRouter = () =>
  crudRouter({
    table: 'memos',
    columns: 'id, household_id, content, author_member_id, created_at',
    names: { one: 'memo', many: 'memos' },
    createBody: memoCreate,
    updateBody: memoUpdate,
    order: [{ column: 'created_at', ascending: false }, { column: 'id' }],
    limit: 200,
    messages: { notFound: '메모를 찾을 수 없어요.' },
  });

export const anniversariesRouter = () =>
  crudRouter({
    table: 'anniversaries',
    columns: 'id, household_id, title, date, repeats_yearly, created_at',
    names: { one: 'anniversary', many: 'anniversaries' },
    createBody: anniversaryCreate,
    updateBody: anniversaryUpdate,
    order: [{ column: 'date' }, { column: 'id' }],
    messages: { notFound: '기념일을 찾을 수 없어요.' },
  });
