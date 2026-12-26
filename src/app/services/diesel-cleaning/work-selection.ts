import type { WorkCase } from "@/lib/types";

function publishedTime(work: WorkCase): number {
  const timestamp = Date.parse(work.published_at || work.created_at);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

/** Pick recent cases from each cleaning field without repeating combined jobs. */
export function selectCleaningWorks(groups: WorkCase[][], limit = 6): WorkCase[] {
  const queues = groups.map((works) =>
    [...works].sort((a, b) => publishedTime(b) - publishedTime(a)),
  );
  const selected: WorkCase[] = [];
  const seen = new Set<string>();

  while (selected.length < limit) {
    let added = false;
    for (const queue of queues) {
      let work = queue.shift();
      while (work && seen.has(work.id)) work = queue.shift();
      if (!work) continue;

      selected.push(work);
      seen.add(work.id);
      added = true;
      if (selected.length === limit) break;
    }
    if (!added) break;
  }

  return selected.sort((a, b) => publishedTime(b) - publishedTime(a));
}
