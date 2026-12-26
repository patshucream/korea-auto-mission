import revisions from "@/lib/data/work-quality-revisions.json";

type Row = Record<string, unknown>;
export type QualityRevision = {
  slug: string;
  title: string;
  sourceUrl: string;
  reason: string;
  replacements: [string, string][];
  assignments: { field: string; before: unknown[]; after: unknown }[];
};
export type QualityReview = {
  slug: string; title: string; status: "ready" | "unchanged" | "conflict" | "saved" | "error";
  message: string; updatedAt?: string;
  changes: { field: string; before: unknown; after: unknown }[];
};

const textFields = ["title", "subtitle", "excerpt", "symptoms", "diagnosis", "cause", "repair_process", "work_summary", "detailed_content", "content_html", "seo_title", "seo_description", "og_title", "og_description"];
const allowedAssignments = new Set([...textFields.filter(field => field !== "content_html"), "symptom_tags", "general_tags", "service_category", "mileage", "naver_blog_url"]);
export const getQualityRevisions = () => revisions as QualityRevision[];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only reviewed text nodes change. Image URLs, IDs, publication and all other fields stay intact. */
function replaceText(value: string, pairs: [string, string][]) {
  return pairs.reduce((text, [before, after]) => text.split(before).join(after), value);
}
function htmlResourceUrls(value: string) {
  return [...value.matchAll(/\b(?:src|href|srcset|poster|data-src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi)].map(match => match[0]);
}
function replaceDocumentText(value: unknown, pairs: [string, string][]): unknown {
  if (Array.isArray(value)) return value.map(item => replaceDocumentText(item, pairs));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    key === "text" && typeof item === "string" ? replaceText(item, pairs)
      : key === "content" ? replaceDocumentText(item, pairs)
      : key === "attrs" && item && typeof item === "object" && "alt" in item && typeof item.alt === "string"
        ? { ...item, alt: replaceText(item.alt, pairs) } : item,
  ]));
}

export function reviewQualityRevision(revision: QualityRevision, row: Row | null): QualityReview {
  const base = { slug: revision.slug, title: revision.title, changes: [] as QualityReview["changes"] };
  if (!row || row.slug !== revision.slug || !row.id || row.status !== "published" || row.is_published !== true || row.deleted_at || typeof row.updated_at !== "string") {
    return { ...base, status: "conflict", message: "현재 공개된 사례와 수정 시각을 확인하지 못했습니다." };
  }
  const canFillSource = revision.assignments.some(item => item.field === "naver_blog_url" && item.before.some(value => same(value, row.naver_blog_url)));
  if (row.naver_blog_url !== revision.sourceUrl && !canFillSource) {
    return { ...base, status: "conflict", message: "원문 주소가 검토한 대상과 달라 변경하지 않습니다." };
  }
  // A missing source is filled only for the verified Ioniq page, never an arbitrary row.
  if (canFillSource && !(revision.slug === "naver-224436118376" && String(row.vehicle_model).includes("아이오닉") && /224436118376|\/ev\/ionic-repair\//.test(String(row.content_html)))) {
    return { ...base, status: "conflict", message: "원문을 연결할 차량·사진 근거가 일치하지 않습니다." };
  }
  const patch: Row = {};
  for (const field of textFields) {
    if (typeof row[field] !== "string") continue;
    const next = replaceText(row[field], revision.replacements);
    if (field === "content_html" && !same(htmlResourceUrls(row[field]), htmlResourceUrls(next))) {
      return { ...base, status: "conflict", message: "문장 수정으로 사진 또는 링크 주소가 바뀔 수 있어 적용하지 않습니다." };
    }
    if (next !== row[field]) patch[field] = next;
  }
  if (row.content_json) {
    const next = replaceDocumentText(row.content_json, revision.replacements);
    if (!same(next, row.content_json)) patch.content_json = next;
  }
  for (const item of revision.assignments) {
    if (!allowedAssignments.has(item.field)) return { ...base, status: "conflict", message: "허용하지 않은 수정 항목이 포함되어 있습니다." };
    if (same(row[item.field], item.after)) continue;
    if (!item.before.some(value => same(value, row[item.field]))) {
      return { ...base, status: "conflict", message: `${item.field}: 이후에 편집된 내용이 있어 유지했습니다.` };
    }
    patch[item.field] = item.after;
  }
  const changes = Object.entries(patch).map(([field, after]) => ({ field, before: row[field] ?? null, after }));
  return { ...base, changes, updatedAt: row.updated_at, status: changes.length ? "ready" : "unchanged", message: changes.length ? "현재 내용을 확인했습니다. 표시된 항목만 수정합니다." : "검토한 수정 내용이 이미 반영돼 있습니다." };
}
