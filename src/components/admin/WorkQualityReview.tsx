"use client";

import { useState, useTransition } from "react";
import { previewWorkQualityRevisions, applyWorkQualityRevisions } from "@/lib/actions/work-quality-revisions";
import type { QualityReview } from "@/lib/works/quality-revisions";

export function WorkQualityReview() {
  const [results, setResults] = useState<QualityReview[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const ready = results.filter(item => item.status === "ready" && item.updatedAt);
  function run(apply: boolean) {
    start(async () => {
      setError("");
      try {
        const response = apply ? await applyWorkQualityRevisions(ready.map(item => ({ slug: item.slug, updatedAt: item.updatedAt! }))) : await previewWorkQualityRevisions();
        setResults(response.results); setError(response.error);
      } catch { setError("처리 결과를 확인하지 못했습니다. 현재값 미리보기로 다시 확인해 주세요."); }
    });
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap gap-3"><button className="btn btn-secondary" disabled={pending} onClick={() => run(false)}>현재값과 수정안 확인</button><button className="btn btn-primary" disabled={pending || !ready.length} onClick={() => run(true)}>{pending ? "처리 중…" : `확인한 ${ready.length}편 수정 적용`}</button></div>
    <p aria-live="polite">{error}</p>
    {results.map(result => <section key={result.slug} className="rounded-xl border border-border bg-white p-5 space-y-3">
      <h2 className="font-bold">{result.title}</h2><p>{result.message}</p>
      <a className="underline text-sm" href={`/works/${result.slug}`} target="_blank" rel="noopener noreferrer">공개 사례 보기 ↗</a>
      {result.changes.map(change => <details key={change.field}><summary>{change.field} 변경 전후</summary><div className="grid gap-4 py-3 text-sm md:grid-cols-2"><div><strong>변경 전</strong><pre className="whitespace-pre-wrap break-all">{typeof change.before === "string" ? change.before : JSON.stringify(change.before, null, 2)}</pre></div><div><strong>변경 후</strong><pre className="whitespace-pre-wrap break-all">{typeof change.after === "string" ? change.after : JSON.stringify(change.after, null, 2)}</pre></div></div></details>)}
    </section>)}
  </div>;
}
