"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getQualityRevisions, reviewQualityRevision, type QualityReview } from "@/lib/works/quality-revisions";
import { publicationNormalizationChanges } from "@/lib/works/seo-revisions";

type Selection = { slug: string; updatedAt: string };
async function execute(selected: Selection[] | null) {
  const { user, supabase } = await requireAdmin();
  if (!user || !supabase) return { error: "관리자 로그인이 필요합니다.", results: [] as QualityReview[] };
  const revisions = getQualityRevisions();
  if (selected !== null && (!Array.isArray(selected) || selected.length > revisions.length || new Set(selected.map(item => item?.slug)).size !== selected.length || selected.some(item => !item || typeof item.updatedAt !== "string" || !revisions.some(r => r.slug === item.slug)))) {
    return { error: "미리보기에서 확인한 사례만 선택해 주세요.", results: [] as QualityReview[] };
  }
  const results: QualityReview[] = [];
  for (const revision of revisions) {
    const selection = selected?.find(item => item.slug === revision.slug);
    if (selected && !selection) continue;
    const { data: row, error } = await supabase.from("work_cases").select("*").eq("slug", revision.slug).maybeSingle();
    if (error) { results.push({ slug: revision.slug, title: revision.title, status: "error", message: "현재 내용을 읽지 못했습니다.", changes: [] }); continue; }
    const review = reviewQualityRevision(revision, row);
    if (row && review.status === "ready" && publicationNormalizationChanges(row).length) {
      results.push({ ...review, status: "conflict", changes: [], message: "저장 시 발행일 또는 제조사가 자동 변경될 수 있어 먼저 확인이 필요합니다." }); continue;
    }
    if (!selected || !selection || !row || review.status !== "ready") { results.push(review); continue; }
    if (row.updated_at !== selection.updatedAt) { results.push({ ...review, status: "conflict", changes: [], message: "미리보기 이후 편집되어 저장하지 않았습니다." }); continue; }
    const patch = Object.fromEntries(review.changes.map(item => [item.field, item.after]));
    let update = supabase.from("work_cases").update(patch).eq("id", row.id).eq("slug", revision.slug)
      .eq("status", "published").eq("is_published", true).is("deleted_at", null).eq("updated_at", row.updated_at);
    update = row.naver_blog_url == null ? update.is("naver_blog_url", null) : update.eq("naver_blog_url", row.naver_blog_url);
    const saved = await update.select("id").maybeSingle();
    if (saved.error || !saved.data) { results.push({ ...review, status: "conflict", message: "저장되지 않았거나 다른 편집이 발생했습니다. 다시 확인해 주세요." }); continue; }
    results.push({ ...review, status: "saved", message: "검토한 내용 수정 완료" });
    revalidatePath(`/works/${revision.slug}`);
  }
  if (results.some(result => result.status === "saved")) {
    for (const path of ["/", "/works", "/services/diesel-cleaning", "/services/transmission", "/services/electric-vehicle", "/services/drivetrain", "/rss.xml", "/sitemap.xml", "/admin/works", "/admin/quality-revisions"]) revalidatePath(path);
  }
  return { error: "", results };
}
export async function previewWorkQualityRevisions() { return execute(null); }
export async function applyWorkQualityRevisions(selected: Selection[]) { return execute(selected); }
