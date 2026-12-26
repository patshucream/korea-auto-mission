import { paginateWorkResults } from "@/lib/works/finder";
import prepared from "@/lib/data/blog-drafts.json";
import type { PaginatedWorks, ServiceOption, WorkCase, WorksFilterParams } from "@/lib/types";

/** Prepared content is always a draft. Only the explicit local preview displays it. */
export function getPreparedBlogImports() {
  return prepared.map((entry) => ({
    source: entry.source,
    work: { ...entry.work, status: "draft" as const, is_published: false } satisfies WorkCase,
  }));
}

/** Source-verified new cases for the current publication batch. */
const currentImportPostIds = new Set([
  "224530578947",
  "224527205833",
  "224524751390",
  "224521624035",
  "224520046381",
]);
export function getCurrentBlogImports() {
  return getPreparedBlogImports().filter(({ source, work }) =>
    currentImportPostIds.has(source.postId) &&
    source.blogId === "koreaautolife" &&
    source.postId !== "224380261625" && // Owner confirmed this is not a real repair case.
    naverPostKey(source.url) === `koreaautolife:${source.postId}` &&
    naverPostKey(work.naver_blog_url) === `koreaautolife:${source.postId}`,
  );
}

export function isBlogImportPreview(): boolean {
  return process.env.BLOG_IMPORT_PREVIEW === "1";
}

export function getBlogPreviewWorks(): WorkCase[] {
  if (!isBlogImportPreview()) return [];
  return getPreparedBlogImports().map(({ work }) => ({ ...work, noindex: true }));
}

export function isBlogPreviewWork(id: string): boolean {
  return getBlogPreviewWorks().some((work) => work.id === id);
}

/** Normalize both Naver permalink and PostView forms for duplicate detection. */
export function naverPostKey(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["blog.naver.com", "m.blog.naver.com"].includes(url.hostname)) return null;
    const pieces = url.pathname.split("/").filter(Boolean);
    const blog = url.searchParams.get("blogId") || pieces[0];
    const post = url.searchParams.get("logNo") || pieces[1];
    return blog && /^\d+$/.test(post || "") ? `${blog.toLowerCase()}:${post}` : null;
  } catch {
    return null;
  }
}

export function mergeBlogPreviewWorks(stored: WorkCase[]): WorkCase[] {
  const ids = new Set(stored.map((work) => work.id));
  const slugs = new Set(stored.map((work) => work.slug));
  const sources = new Set(stored.map((work) => naverPostKey(work.naver_blog_url)).filter(Boolean));
  const additions = getBlogPreviewWorks().filter((work) =>
    !ids.has(work.id) && !slugs.has(work.slug) && !sources.has(naverPostKey(work.naver_blog_url)),
  );
  return [...stored, ...additions].sort((a, b) =>
    new Date(b.published_at || b.created_at).getTime() - new Date(a.published_at || a.created_at).getTime(),
  );
}

/** Preview uses one merged list so filtering, totals and pagination agree. */
export function paginateBlogPreview(
  all: WorkCase[],
  services: ServiceOption[],
  params: WorksFilterParams,
): PaginatedWorks {
  const options = new Map(services.map(service => [service.id, service]));
  for (const work of all) {
    if (work.service_id && !options.has(work.service_id)) {
      options.set(work.service_id, { id: work.service_id, title: work.service_category });
    }
  }
  return paginateWorkResults(all, [...options.values()], params);
}
