import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const root = process.cwd();
function loader(overrides = {}) {
  const modules = new Map();
  return function load(relative) {
    if (modules.has(relative)) return modules.get(relative);
    if (relative.endsWith('.json')) return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
    const m = { exports: {} };
    modules.set(relative, m.exports);
    const code = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(code, { exports: m.exports, module: m, URL, process, console, require(id) {
      if (Object.hasOwn(overrides, id)) return overrides[id];
      if (id.startsWith('@/')) return load('src/' + id.slice(2) + (id.endsWith('.json') ? '' : '.ts'));
      return require(id);
    }});
    return m.exports;
  };
}
const load = loader();
const { finderModel, workMatchesSymptom, paginateWorkResults } = load('src/lib/works/finder.ts');
const { paginateBlogPreview } = load('src/lib/works/blog-imports.ts');
const prepared = load('src/lib/data/blog-drafts.json').map(entry => entry.work);
const ids = result => Array.from(result.items.map(work => work.id)).sort();
const fullIds = (all, params) => {
  const first = paginateWorkResults(all, [], { ...params, pageSize: 24 });
  return Array.from({ length: first.totalPages }, (_, page) => ids(paginateWorkResults(all, [], { ...params, pageSize: 24, page: page + 1 }))).flat().sort();
};
for (const [a, b] of [['니로 EV', '니로EV'], ['흡기 클리닝', '흡기클리닝'], ['DPF 클리닝', 'dpf클리닝'], ['변속 충격', '변속충격'], ['미션 슬립', '미션슬립'], ['흡기 크리닝', '흡기클리닝']]) {
  assert.deepEqual(fullIds(prepared, { q: a }), fullIds(prepared, { q: b }), `${a} and ${b} must return identical cases`);
  assert.ok(fullIds(prepared, { q: a }).length, `${a} matches real prepared cases`);
}
for (const code of ['P0D5C', 'p0d5c', 'C182C00']) {
  const result = fullIds(prepared, { q: code });
  assert.ok(result.some(id => prepared.find(work => work.id === id)?.slug === 'naver-224513911853'), `Niro OBC is searchable by ${code}`);
}
const preventive = prepared.find(work => work.slug === 'naver-224503954123');
const malibu = prepared.find(work => work.slug === 'naver-224507247560');
assert.ok(preventive && malibu);
assert.equal(workMatchesSymptom({ ...preventive, work_summary: '경고등이나 출력저하가 있다면 상담하세요' }, 'warning'), false);
assert.equal(workMatchesSymptom({ ...malibu, work_summary: '전진·후진 상태를 알려주세요' }, 'reverse'), false);
assert.equal(workMatchesSymptom({ symptom_tags: ['완속충전 불량', 'P0D5C'] }, 'charging'), true);
assert.equal(workMatchesSymptom({ symptom_tags: ['예방 관리', 'DPF 클리닝'] }, 'warning'), false);
assert.equal(workMatchesSymptom({ symptom_tags: ['DPF 경고등'] }, 'warning'), true);
assert.equal(workMatchesSymptom({ symptom_tags: ['전후진 불능'] }, 'reverse'), true);
assert.equal(workMatchesSymptom({ symptom_tags: ['RPM 상승'] }, 'slip'), false, 'Do not infer an unrecorded diagnosis');
for (const [variant, family] of [['알페온 EL300', '알페온'], ['알페온EL300', '알페온'], ['싼타페 DM 2.0 디젤', '싼타페 DM'], ['싼타페DM2.0', '싼타페 DM'], ['올란도 LT', '올란도']]) {
  assert.equal(finderModel(variant), family);
  assert.deepEqual(fullIds(prepared, { model: variant }), fullIds(prepared, { model: family }));
}
for (const [a, b] of [['싼타페 DM', '싼타페 TM'], ['아이오닉 EV', '아이오닉5'], ['그랜저 HG 디젤', '그랜저 IG 하이브리드']]) {
  assert.notEqual(finderModel(a), finderModel(b), 'Never merge different generations or powertrains');
}
const publicSample = prepared.map(work => ({ ...work, status: 'published', is_published: true }));
const params = { q: '니로EV', symptom: 'charging', brand: '기아', pageSize: 1, page: 2 };
assert.deepEqual(ids(paginateWorkResults(publicSample, [], params)), ids(paginateBlogPreview(publicSample, [], params)), 'Preview and public matching/paging agree');
assert.equal(paginateWorkResults(publicSample, [], { q: '니로EV', symptom: 'reverse' }).total, 0, 'Vehicle search and symptom shortcut are intersected');

// Exercise the actual public data-access function against a capped paged API.
// Include inconsistent CMS publication flags to check privacy even with an admin session.
const base = { ...prepared[0], status: 'published', is_published: true, deleted_at: null };
const records = Array.from({ length: 1207 }, (_, i) => ({ ...base, id: `case-${String(i).padStart(5, '0')}`, slug: `case-${i}`, title: i === 1206 ? '마지막 니로 EV 충전 정비' : '기록', vehicle_brand: '기아', vehicle_model: '니로 EV', diagnosis: i === 1206 ? 'P0D5C 확인' : '', symptom_tags: ['완속충전 불량'], created_at: '2026-01-01T00:00:00Z', published_at: '2026-01-01T00:00:00Z' }));
for (const status of ['draft', 'private', 'scheduled', 'trash']) records.push({ ...base, id: status, status, is_published: true });
records.push({ ...base, id: 'deleted', deleted_at: '2026-01-02' }, { ...base, id: 'hidden', is_published: false });
const reads = [];
let failLaterBatch = false;
const fakeClient = { from(table) {
  let rows = table === 'work_cases' ? [...records] : [];
  let selected = '';
  const query = {
    select(columns) { selected = columns; return query; },
    eq(key, value) { rows = rows.filter(row => row[key] === value); return query; },
    is(key, value) { rows = rows.filter(row => row[key] === value); return query; },
    order(key, { ascending }) { rows.sort((a,b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1)); return query; },
    async range(from, to) {
      reads.push({ from, to, selected });
      if (failLaterBatch && from > 0) return { data: null, error: { message: 'unavailable' }, count: rows.length };
      // Deliberately cap lower than requested: implementations must advance by received rows.
      return { data: rows.slice(from, Math.min(to + 1, from + 300)), error: null, count: rows.length };
    },
    then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
  };
  return query;
}};
const live = loader({
  'react': { cache: fn => fn },
  '@/lib/supabase/server': { tryCreateClient: async () => fakeClient },
  '@/lib/utils': { isSupabaseConfigured: () => true },
  '@/lib/works/blog-imports': { isBlogImportPreview: () => false },
})('src/lib/data/content.ts');
const pageOne = await live.getPaginatedWorks({ pageSize: 24 });
assert.equal(pageOne.total, 1207);
assert.equal(pageOne.totalPages, 51);
assert.ok(reads.some(read => read.from >= 1000), 'Corpus crosses API 1,000-row boundary');
assert.ok(reads.every(read => read.to - read.from < 500), 'Every API batch is bounded');
assert.ok(reads.every(read => !read.selected.includes('content_json') && !read.selected.includes('vehicle_number')), 'No editor document or customer vehicle number needed for search');
const lastPage = await live.getPaginatedWorks({ pageSize: 24, page: 51 });
assert.equal(lastPage.items.length, 7);
assert.equal(new Set([...pageOne.items, ...lastPage.items].map(work => work.id)).size, 31);
const allPageIds = [];
for (let page = 1; page <= pageOne.totalPages; page++) {
  const result = await live.getPaginatedWorks({ pageSize: 24, page });
  allPageIds.push(...result.items.map(work => work.id));
}
assert.equal(allPageIds.length, 1207);
assert.equal(new Set(allPageIds).size, 1207, 'All pages form one complete set without duplicates or missing cases');
const specific = await live.getPaginatedWorks({ q: 'P0D5C', symptom: 'charging', model: '니로EV' });
assert.equal(specific.total, 1);
assert.equal(specific.items[0].slug, 'case-1206');
failLaterBatch = true;
await assert.rejects(live.getPaginatedWorks({}), /작업사례 목록/, 'Never show a partial corpus as a complete successful result');
console.log(`PASS: spacing/case/code search, verified-tag shortcuts, model aliases, preview parity, privacy, deterministic pages and a capped 1,207-case API checked against ${prepared.length} prepared records.`);
