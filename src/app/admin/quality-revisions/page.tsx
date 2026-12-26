import { AdminShell } from "@/components/admin/AdminShell";
import { WorkQualityReview } from "@/components/admin/WorkQualityReview";
import { getQualityRevisions } from "@/lib/works/quality-revisions";

export const maxDuration = 60;
export default function QualityRevisionsPage() {
  return <AdminShell title="작업사례 내용 검수" description="원문 대조로 확인한 내용만 수정합니다.">
    <div className="space-y-6"><div className="rounded-xl border border-border bg-white p-5 space-y-3"><p>사진·주소·공개 상태를 유지하며 검토한 문장, 분류, 원문 연결을 수정합니다. 먼저 현재값을 확인한 뒤 적용하세요.</p><ul className="space-y-3">{getQualityRevisions().map(item => <li key={item.slug}><strong>{item.title}</strong><p className="text-sm text-muted">{item.reason}</p><a className="text-sm underline" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">확인한 블로그 원문 ↗</a></li>)}</ul></div><WorkQualityReview/></div>
  </AdminShell>;
}
