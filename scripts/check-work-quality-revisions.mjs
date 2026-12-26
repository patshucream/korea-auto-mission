import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Exercise the real review/server-action code against an isolated in-memory database.
// No environment files, Supabase clients, network requests or production rows are used.
const root = process.cwd();
const nativeRequire = createRequire(import.meta.url);
const cache = new Map();
const clone = value => JSON.parse(JSON.stringify(value));
const oldTime = '2026-12-25T01:00:00Z';
const newTime = '2026-12-26T01:00:00Z';
const sourceFor = slug => `https://blog.naver.com/koreaautolife/${slug.replace('naver-', '')}`;
const entries = [
  {
    slug: 'naver-quality-fixture', title: '품질 검증용 사례', sourceUrl: sourceFor('naver-quality-fixture'),
    reason: '원문 대조로 확인한 문구만 수정', replacements: [['잘못된 증상', '확인된 증상'], ['오일필터', 'DPF']],
    assignments: [{field:'general_tags', before:[['흡기 클리닝']], after:['흡기 클리닝','DPF 클리닝']}],
  },
  {
    slug: 'naver-other-fixture', title: '선택하지 않은 사례', sourceUrl: sourceFor('naver-other-fixture'),
    reason: '선택 범위 보호 검증', replacements: [['잘못된 증상', '확인된 증상']], assignments: [],
  },
  {
    slug: 'naver-224436118376', title: '아이오닉 원문 연결', sourceUrl: sourceFor('naver-224436118376'),
    reason: '확인된 원문 주소 복원', replacements: [],
    assignments: [{field:'naver_blog_url',before:[null,''],after:sourceFor('naver-224436118376')}],
  },
];
let authenticated = false;
let rows;
let reads;
let queries;
let writes;
let savedWrites;
let invalidations;
let race;
let failRead;
let failWrite;

const db = {
  from(table) {
    queries++;
    assert.equal(table, 'work_cases');
    let payload;
    const filters = [];
    const query = {
      select() { return query; },
      eq(key,value) { filters.push([key,value]); return query; },
      is(key,value) { filters.push([key,value]); return query; },
      update(value) { payload = clone(value); writes.push({payload,filters}); return query; },
      async maybeSingle() {
        if (!payload) {
          reads++;
          assert.equal(filters[0][0], 'slug', 'look up the reviewed slug, not a stale snapshot ID');
          if (failRead) return {data:null,error:new Error('mock read failure')};
        } else {
          for (const key of ['id','slug','status','is_published','deleted_at','updated_at','naver_blog_url']) {
            assert.ok(filters.some(([name])=>name===key), `write requires the ${key} compare-and-swap guard`);
          }
          for (const key of ['id','slug','published_at','created_at','is_published','status','deleted_at','representative_image_path','gallery_image_paths','manufacturer','vehicle_brand']) {
            assert.ok(!(key in payload), `patch must not contain protected field ${key}`);
          }
          if (failWrite) return {data:null,error:new Error('mock write failure')};
          if (race) rows.get(filters.find(([name])=>name==='slug')[1]).updated_at = '2026-12-26T00:59:59Z';
        }
        const row = [...rows.values()].find(item=>filters.every(([key,value])=>(item[key]??null)===value));
        if (!row) return {data:null,error:null};
        if (payload) {
          Object.assign(row,clone(payload));
          // Model migration 006. The server action must reject rows for which these
          // trigger assignments would alter publication or manufacturer/brand.
          row.updated_at = newTime;
          row.published_at ??= newTime;
          if ((row.manufacturer==null || /^ *$/.test(row.manufacturer)) && row.vehicle_brand!=null) row.manufacturer=row.vehicle_brand;
          if (row.manufacturer!=null && !/^ *$/.test(row.manufacturer)) row.vehicle_brand=row.manufacturer;
          savedWrites++;
        }
        return {data:clone(row),error:null};
      },
    };
    return query;
  },
};
function load(relative) {
  if (relative==='src/lib/data/work-quality-revisions.json') return entries;
  if (cache.has(relative)) return cache.get(relative);
  if (relative.endsWith('.json')) {
    const value=JSON.parse(fs.readFileSync(path.join(root,relative),'utf8')); cache.set(relative,value); return value;
  }
  const testModule={exports:{}};
  cache.set(relative,testModule.exports);
  const code=ts.transpileModule(fs.readFileSync(path.join(root,relative),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
  }).outputText;
  vm.runInNewContext(code,{
    exports:testModule.exports,module:testModule,Set,
    require(id) {
      if(id==='@/lib/auth/require-admin') return {requireAdmin:async()=>({user:authenticated?{id:'mock-admin'}:null,supabase:db})};
      if(id==='next/cache') return {revalidatePath:value=>invalidations.push(value)};
      if(id==='sanitize-html') return nativeRequire(id);
      if(id.startsWith('@/')) return load('src/'+id.slice(2)+(id.endsWith('.json')?'':'.ts'));
      throw new Error(`Unexpected dependency (network/DB modules are prohibited): ${id}`);
    },
  });
  return testModule.exports;
}
const actions=load('src/lib/actions/work-quality-revisions.ts');
const rules=load('src/lib/works/quality-revisions.ts');
const target=entries[0];
function baselineRow(entry) {
  return {
    id:`live-${entry.slug}`,slug:entry.slug,title:entry.title,naver_blog_url:entry.sourceUrl,
    status:'published',is_published:true,deleted_at:null,updated_at:oldTime,
    created_at:'2026-11-01T00:00:00Z',published_at:'2026-12-01T00:00:00Z',
    manufacturer:'현대',vehicle_brand:'현대',vehicle_model:'검증 차량',mileage:'100,000km',
    symptoms:'잘못된 증상',work_summary:'오일필터 점검',general_tags:['흡기 클리닝'],
    representative_image_path:'works/original-cover.jpg',gallery_image_paths:['works/first.jpg','works/second.jpg'],
    content_html:'<p>잘못된 증상</p><figure><img src="/works/original.jpg" alt="오일필터 점검"><figcaption>오일필터</figcaption></figure><a href="https://example.test/source">원문</a>',
    content_json:{type:'doc',content:[
      {type:'paragraph',content:[{type:'text',text:'잘못된 증상',marks:[{type:'link',attrs:{href:'https://example.test/source'}}]}]},
      {type:'image',attrs:{src:'/works/original.jpg',alt:'오일필터 점검',title:'보존할 사진 메모',width:900}},
      {type:'paragraph',content:[{type:'text',text:'오일필터'}]},
    ]},
  };
}
function reset() {
  rows=new Map(entries.map(entry=>[entry.slug,baselineRow(entry)]));
  Object.assign(rows.get('naver-224436118376'),{vehicle_model:'아이오닉 EV',naver_blog_url:null,content_html:'<img src="/ev/ionic-repair/01.jpg" alt="아이오닉 실제 작업 사진">'});
  reads=0; queries=0; writes=[]; savedWrites=0; invalidations=[]; race=false; failRead=false; failWrite=false;
}
function selection(slug=target.slug,updatedAt=oldTime) {return [{slug,updatedAt}];}
function selected(response,slug=target.slug) {return response.results.find(item=>item.slug===slug);}

reset();
assert.ok((await actions.previewWorkQualityRevisions()).error);
assert.ok((await actions.applyWorkQualityRevisions(selection())).error);
assert.equal(queries,0,'unauthenticated requests must not even query the database');
authenticated=true;
let response=await actions.previewWorkQualityRevisions();
assert.equal(response.results.filter(item=>item.status==='ready').length,entries.length);
assert.equal(reads,entries.length); assert.equal(writes.length,0); assert.equal(invalidations.length,0);

reset();
for(const invalid of [[{slug:'not-reviewed',updatedAt:oldTime}],[...selection(),...selection()],[{slug:target.slug,updatedAt:1}],[null],undefined,'all']) {
  assert.ok((await actions.applyWorkQualityRevisions(invalid)).error);
}
assert.equal(queries,0,'invalid or non-approved selection must not query or write');
assert.equal((await actions.applyWorkQualityRevisions([])).results.length,0);
assert.equal(queries,0);

reset();
const before=clone([...rows.values()]);
response=await actions.applyWorkQualityRevisions(selection());
assert.equal(selected(response).status,'saved');
assert.equal(reads,1); assert.equal(savedWrites,1); assert.equal(response.results.length,1);
const saved=rows.get(target.slug);
for(const row of before) {
  const current=rows.get(row.slug);
  if(row.slug!==target.slug) assert.deepEqual(current,row,'unselected cases stay unchanged');
  else {
    const expected={...row,...writes[0].payload,updated_at:newTime};
    assert.deepEqual(current,expected,'only the reviewed patch and normal updated_at may change');
    for(const key of ['id','slug','published_at','created_at','status','is_published','representative_image_path','gallery_image_paths']) assert.deepEqual(current[key],row[key],`preserve ${key}`);
  }
}
assert.ok(saved.content_html.includes('확인된 증상'));
assert.ok(saved.content_html.includes('alt="DPF 점검"'));
assert.equal(saved.content_json.content[0].content[0].text,'확인된 증상');
assert.equal(saved.content_json.content[1].attrs.alt,'DPF 점검');
assert.equal(saved.content_json.content[2].content[0].text,'DPF');
assert.equal(saved.content_json.content[1].attrs.src,'/works/original.jpg');
assert.equal(saved.content_json.content[1].attrs.title,'보존할 사진 메모');
assert.equal(saved.content_json.content[0].content[0].marks[0].attrs.href,'https://example.test/source');
assert.ok(invalidations.includes(`/works/${target.slug}`));
assert.ok(invalidations.includes('/services/diesel-cleaning'));
response=await actions.applyWorkQualityRevisions(selection());
assert.equal(selected(response).status,'unchanged'); assert.equal(savedWrites,1,'reapplying must not write again');

for(const patch of [
  {naver_blog_url:'https://blog.naver.com/other/different'}, {general_tags:['subsequent edit']},
  {slug:'renamed'}, {updated_at:null}, {id:''}, {status:'draft'}, {is_published:false}, {deleted_at:'2026-12-25'},
  {published_at:null}, {manufacturer:null}, {manufacturer:''}, {manufacturer:'기아'},
]) {
  reset(); Object.assign(rows.get(target.slug),patch);
  response=await actions.applyWorkQualityRevisions(selection());
  assert.equal(selected(response).status,'conflict',JSON.stringify(patch)); assert.equal(writes.length,0);
}
reset();
response=await actions.applyWorkQualityRevisions(selection(target.slug,'stale-preview-time'));
assert.equal(selected(response).status,'conflict'); assert.equal(writes.length,0);
reset(); race=true;
response=await actions.applyWorkQualityRevisions(selection());
assert.equal(selected(response).status,'conflict'); assert.equal(savedWrites,0);
assert.equal(rows.get(target.slug).symptoms,'잘못된 증상'); assert.equal(invalidations.length,0);
reset(); rows.get(target.slug).id='current-live-id';
assert.equal(selected(await actions.applyWorkQualityRevisions(selection())).status,'saved');
assert.equal(writes[0].filters.find(([key])=>key==='id')[1],'current-live-id');
reset(); failRead=true;
assert.equal(selected(await actions.applyWorkQualityRevisions(selection())).status,'error'); assert.equal(writes.length,0);
reset(); failWrite=true;
assert.ok(['error','conflict'].includes(selected(await actions.applyWorkQualityRevisions(selection())).status)); assert.equal(savedWrites,0);

// Source-fill is limited to the verified Ioniq identity and supporting photo/body evidence.
reset();
const sourceSlug='naver-224436118376';
assert.equal(selected(await actions.applyWorkQualityRevisions(selection(sourceSlug)),sourceSlug).status,'saved');
assert.equal(rows.get(sourceSlug).naver_blog_url,sourceFor(sourceSlug));
for(const patch of [{vehicle_model:'다른 차량'},{content_html:'다른 작업 사진'}]) {
  reset(); Object.assign(rows.get(sourceSlug),patch);
  assert.equal(selected(await actions.applyWorkQualityRevisions(selection(sourceSlug)),sourceSlug).status,'conflict'); assert.equal(writes.length,0);
}
reset();
for(const field of ['slug','id','published_at','is_published','representative_image_path','content_json','content_html']) {
  const forbidden={...target,assignments:[{field,before:[rows.get(target.slug)[field]],after:'forbidden'}]};
  assert.equal(rules.reviewQualityRevision(forbidden,rows.get(target.slug)).status,'conflict',`deny assignment ${field}`);
}

// Replacement text can occur in asset/link paths too. Preserve attributes, or safely
// refuse the entire patch; never silently replace the photo or destination URL.
reset();
for(const attribute of ['src','href','srcset','poster','data-src']) {
  const collisionRow=clone(rows.get(target.slug));
  collisionRow.content_html=`<p>오일필터 점검</p><img ${attribute}="/works/오일필터.jpg" alt="오일필터">`;
  const collision=rules.reviewQualityRevision(target,collisionRow);
  if(collision.status==='ready') {
    const after=collision.changes.find(item=>item.field==='content_html')?.after??collisionRow.content_html;
    assert.ok(after.includes(`${attribute}="/works/오일필터.jpg"`),`HTML text correction must preserve ${attribute}`);
    assert.ok(after.includes('alt="DPF"'),'image alternative text should be corrected');
  } else assert.equal(collision.status,'conflict');
}

// Also inspect the real manifest when it exists, without substituting it for the
// fixture or reading any real database data. Blank replacement keys are unsafe.
const manifestPath=path.join(root,'src/lib/data/work-quality-revisions.json');
if(fs.existsSync(manifestPath)) {
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  assert.ok(Array.isArray(manifest)); assert.equal(new Set(manifest.map(item=>item.slug)).size,manifest.length);
  for(const entry of manifest) {
    assert.ok(entry.slug&&entry.sourceUrl);
    for(const [from,to] of entry.replacements) {assert.equal(typeof from,'string');assert.ok(from.length>0);assert.equal(typeof to,'string');}
    const row=baselineRow(entry);
    row.content_html=entry.replacements.map(([before])=>`<p>${before}</p>`).join('')+'<img src="/ev/ionic-repair/01.jpg" alt="실제 작업 사진">';
    row.content_json={type:'doc',content:entry.replacements.map(([before])=>({type:'paragraph',content:[{type:'text',text:before}]}))};
    if(entry.slug==='naver-224436118376') row.vehicle_model='아이오닉 EV';
    for(const assignment of entry.assignments) row[assignment.field]=clone(assignment.before[0]);
    const review=rules.reviewQualityRevision(entry,row);
    assert.equal(review.status,'ready',`${entry.slug}: complete reviewed fixture should be ready`);
    for(const change of review.changes) row[change.field]=clone(change.after);
    assert.equal(rules.reviewQualityRevision(entry,row).status,'unchanged',`${entry.slug}: actual manifest must be idempotent`);
  }
}
console.log('PASS: isolated mock DB verified admin-only access, approved-slug allowlist, zero-write preview, selected rows only, text/alt synchronization, photo/link/identity/publication preservation, source-fill evidence, trigger normalization guards, stale preview and CAS races, idempotence, read/write failures, and cache invalidation. No external DB access.');
