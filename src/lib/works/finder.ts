import type { PaginatedWorks, ServiceOption, WorkCase, WorksFilterParams } from "@/lib/types";
import { getWorkServiceLabels, workMatchesService } from "@/lib/works/services";

/** Normalize typography only. The original vehicle and repair facts are unchanged. */
function compact(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function finderBrand(value: string) {
  const brands: Record<string, string> = {
    "메르세데스벤츠": "벤츠", "벤츠": "벤츠", "르노삼성": "르노코리아",
    "르노코리아": "르노코리아", "한국gm": "쉐보레", "쉐보레": "쉐보레",
    "bmw": "BMW", "kg모빌리티": "KG모빌리티",
  };
  return brands[compact(value || "")] || (value || "").trim();
}

/** Explicit trim aliases only: preserve generations, EV/hybrid and distinct models. */
export function finderModel(value: string) {
  const model = (value || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  const aliases: Record<string, string> = {
    "알페온": "알페온", "알페온el300": "알페온",
    "올란도": "올란도", "올란도lt": "올란도",
    "싼타페dm": "싼타페 DM", "싼타페dm20": "싼타페 DM", "싼타페dm20디젤": "싼타페 DM",
    "싼타페tm": "싼타페 TM",
    "올뉴카니발": "올뉴 카니발", "올뉴카니발22디젤": "올뉴 카니발", "올뉴카니발9인승": "올뉴 카니발",
    "니로ev": "니로 EV", "레이ev": "레이 EV", "아이오닉ev": "아이오닉 EV", "아이오닉5": "아이오닉5",
  };
  const withoutFuel = model.replace(/\s+(디젤|4WD)$/i, "");
  return aliases[compact(model)] || aliases[compact(withoutFuel)] || withoutFuel;
}

export function finderTerms(value = "") {
  // Keep familiar multiword names together, so "니로 EV" and "니로EV",
  // "흡기 클리닝" and "흡기클리닝" have the same AND-search meaning.
  return value.normalize("NFKC").toLowerCase().trim()
    .replace(/(니로|레이|쏘울|아이오닉|봉고\s*3)\s*ev/g, (_, name: string) => `${compact(name)}ev`)
    .replace(/(흡기|인젝터|dpf|디젤)\s*(클리닝|크리닝)/g, "$1클리닝")
    .replace(/(미션|[1-9]단|고속|오르막)\s*슬립/g, "$1슬립")
    .replace(/변속\s*충격/g, "변속충격")
    .replace(/후진\s*불량/g, "후진불량")
    .split(/\s+/).map(compact).filter(Boolean).slice(0, 8);
}

export function finderAlternatives(term: string) {
  return ["떨림", "진동"].includes(term) ? ["떨림", "진동"] : [term];
}

export function finderMatches(text: string, query = "") {
  const normalized = compact(text).replace(/크리닝/g, "클리닝");
  return finderTerms(query).every(term => finderAlternatives(term).some(word => normalized.includes(word)));
}

export const FINDER_SYMPTOMS = [
  { value: "shift-shock", label: "변속 충격" },
  { value: "slip", label: "미션 슬립" },
  { value: "noise", label: "소음" },
  { value: "vibration", label: "떨림·진동" },
  { value: "reverse", label: "후진 불량" },
  { value: "warning", label: "경고등" },
  { value: "charging", label: "충전 불량" },
] as const;

/** Only recorded symptom tags are evidence for shortcuts; never consultation copy. */
export function workMatchesSymptom(work: Pick<WorkCase, "symptom_tags">, symptom: string) {
  const tags = (work.symptom_tags || []).map(compact);
  switch (symptom) {
    case "shift-shock": return tags.some(tag => /^(변속충격|변속시충격)$/.test(tag));
    case "slip": return tags.some(tag => /^(미션|[1-9]단|고속|오르막|댐퍼클러치)?슬립$/.test(tag));
    case "noise": return tags.some(tag => /소음$/.test(tag));
    case "vibration": return tags.some(tag => /(떨림|진동)$/.test(tag));
    case "reverse": return tags.some(tag => /^(전후진|후진)(불량|불능|불가|안됨|충격)$/.test(tag));
    case "warning": return tags.some(tag => /경고등(재점등)?$/.test(tag));
    case "charging": return tags.some(tag => /^(완속|급속)?충전(불량|불능|불가|안됨)$/.test(tag));
    default: return false;
  }
}

export function workMatchesQuery(work: WorkCase, query = "") {
  return finderMatches([
    work.title, work.subtitle, work.excerpt, work.vehicle_brand, finderBrand(work.vehicle_brand),
    work.manufacturer, work.vehicle_model, finderModel(work.vehicle_model), work.model_year,
    work.generation, work.fuel_type, work.transmission_type, work.service_category,
    work.symptoms, work.diagnosis, work.cause, work.repair_process, work.replaced_parts,
    work.work_summary, work.detailed_content,
    ...(work.vehicle_tags || []), ...(work.symptom_tags || []), ...(work.general_tags || []),
  ].filter(Boolean).join(" \n"), query);
}

/** One matching/order implementation for public records and explicit local preview. */
export function paginateWorkResults(all: WorkCase[], services: ServiceOption[], params: WorksFilterParams): PaginatedWorks {
  const page = Number.isSafeInteger(params.page) && params.page! > 0 ? params.page! : 1;
  const pageSize = Number.isSafeInteger(params.pageSize) ? Math.min(24, Math.max(1, params.pageSize!)) : 12;
  const selectedService = services.find(service => service.id === params.service);
  const items = all.filter(work =>
    (!params.brand || compact(finderBrand(work.vehicle_brand)) === compact(finderBrand(params.brand))) &&
    (!params.model || compact(finderModel(work.vehicle_model)) === compact(finderModel(params.model))) &&
    (!params.service || (selectedService ? workMatchesService(work, selectedService) : work.service_id === params.service)) &&
    (params.service || !params.category || getWorkServiceLabels(work).includes(params.category)) &&
    (!params.symptom || workMatchesSymptom(work, params.symptom)) &&
    (!params.q || workMatchesQuery(work, params.q)),
  ).sort((a, b) => {
    const date = (work: WorkCase) => Date.parse(work.published_at || work.created_at) || 0;
    const difference = date(a) - date(b) || a.id.localeCompare(b.id);
    return params.sort === "oldest" ? difference : -difference;
  });
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length, page, pageSize, totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
    brands: [...new Set(all.map(work => finderBrand(work.vehicle_brand)).filter(Boolean))].sort(),
    models: [...new Set(all.filter(work => !params.brand || compact(finderBrand(work.vehicle_brand)) === compact(finderBrand(params.brand)))
      .map(work => finderModel(work.vehicle_model)).filter(Boolean))].sort(),
    services,
    categories: [...new Set(all.flatMap(getWorkServiceLabels))].sort(),
  };
}
