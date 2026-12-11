// 把 extractPageContent() 回傳的 meta 標籤與 JSON-LD 原始資料整理成精簡、可放進 Live 來源的頁面資訊。
// 全部是純函式，不碰 DOM 或 chrome.*。

const MAX_FIELD_CHARS = 300;
const MAX_FACTS = 40;
const MAX_FACTS_CHARS = 4000;
const MAX_LIST_ITEMS = 30;
const IGNORED_TYPES = new Set([
  "WebSite", "WebPage", "SearchAction", "ImageObject", "SiteNavigationElement", "WPHeader",
  "WPFooter", "WPSideBar", "ReadAction", "EntryPoint", "ListItem", "BreadcrumbList", "CollectionPage",
]);

// 每種類型挑選有閱讀價值的欄位；未列出的類型使用 DEFAULT_FIELDS。
const DEFAULT_FIELDS = ["name", "headline", "description", "author", "publisher", "datePublished", "dateModified"];
const TYPE_FIELDS = {
  Product: ["name", "brand", "description", "sku", "offers", "aggregateRating"],
  Offer: ["price", "priceCurrency", "availability", "validFrom"],
  AggregateOffer: ["lowPrice", "highPrice", "priceCurrency", "offerCount"],
  Recipe: ["name", "author", "recipeYield", "totalTime", "prepTime", "cookTime", "recipeIngredient", "recipeInstructions", "nutrition", "aggregateRating"],
  Event: ["name", "startDate", "endDate", "eventStatus", "location", "organizer", "offers"],
  FAQPage: ["mainEntity"],
  Question: ["name", "acceptedAnswer"],
  Answer: ["text"],
  HowTo: ["name", "totalTime", "step"],
  HowToStep: ["name", "text"],
  Organization: ["name", "address", "telephone"],
  LocalBusiness: ["name", "address", "telephone", "openingHours", "priceRange", "aggregateRating"],
  Restaurant: ["name", "address", "telephone", "openingHours", "servesCuisine", "priceRange", "aggregateRating"],
  Place: ["name", "address"],
  PostalAddress: ["streetAddress", "addressLocality", "addressRegion", "postalCode", "addressCountry"],
  Person: ["name"],
  AggregateRating: ["ratingValue", "bestRating", "reviewCount", "ratingCount"],
  Book: ["name", "author", "isbn", "numberOfPages", "publisher", "datePublished"],
  Movie: ["name", "director", "datePublished", "duration", "aggregateRating"],
  VideoObject: ["name", "description", "uploadDate", "duration"],
  JobPosting: ["title", "hiringOrganization", "jobLocation", "employmentType", "baseSalary", "datePosted", "validThrough"],
  Course: ["name", "provider", "description"],
  SoftwareApplication: ["name", "operatingSystem", "applicationCategory", "offers", "aggregateRating"],
};
const ARTICLE_TYPES = ["Article", "NewsArticle", "BlogPosting", "TechArticle", "ScholarlyArticle", "Report", "LiveBlogPosting"];
for (const type of ARTICLE_TYPES) TYPE_FIELDS[type] = ["headline", "author", "publisher", "datePublished", "dateModified", "articleSection"];
const NAME_ONLY_TYPES = new Set(["Person", "Organization", "Brand", "Place"]);

export function normalizePageMetadata(raw = {}) {
  const meta = raw && typeof raw.meta === "object" && raw.meta ? raw.meta : {};
  const nodes = flattenJsonLd(Array.isArray(raw?.jsonLd) ? raw.jsonLd : []);
  const primary = nodes.find((node) => typesOf(node).some((type) => ARTICLE_TYPES.includes(type))) || null;

  const result = {
    siteName: text(meta["og:site_name"] || meta["application-name"] || nameOf(primary?.publisher)),
    author: text(nameOf(primary?.author) || nonUrl(meta.author) || nonUrl(meta["article:author"])),
    published: text(meta["article:published_time"] || primary?.datePublished || meta.datepublished || meta.date),
    modified: text(meta["article:modified_time"] || primary?.dateModified || meta.datemodified || meta["og:updated_time"]),
    description: text(meta.description || meta["og:description"] || meta["twitter:description"]),
    type: text(meaningfulType(meta["og:type"]) || typesOf(primary || nodes[0] || {})[0]),
    lang: text(raw?.lang),
    keywords: text(meta.keywords),
    canonical: safeHttp(raw?.canonical),
    facts: buildFacts(nodes),
  };
  for (const key of Object.keys(result)) {
    if (!result[key] || (Array.isArray(result[key]) && !result[key].length)) delete result[key];
  }
  return Object.keys(result).length ? result : null;
}

// 已經整理過的 metadata 再清一次，確保來源物件中的資料型別與長度一致（例如從 storage 讀回時）。
export function cleanSourceMetadata(value) {
  if (!value || typeof value !== "object") return null;
  const result = {};
  for (const key of ["siteName", "author", "published", "modified", "description", "type", "lang", "keywords"]) {
    const item = text(value[key]);
    if (item) result[key] = item;
  }
  const canonical = safeHttp(value.canonical);
  if (canonical) result.canonical = canonical;
  if (Array.isArray(value.facts)) {
    const facts = capFacts(value.facts.map((fact) => String(fact ?? "").replace(/\s+/g, " ").trim()).filter(Boolean));
    if (facts.length) result.facts = facts;
  }
  return Object.keys(result).length ? result : null;
}

export function formatSourceMetadata(metadata) {
  const value = cleanSourceMetadata(metadata);
  if (!value) return "";
  const lines = [];
  if (value.siteName) lines.push(`網站：${value.siteName}`);
  if (value.author) lines.push(`作者：${value.author}`);
  if (value.published) lines.push(`發布時間：${value.published}`);
  if (value.modified) lines.push(`更新時間：${value.modified}`);
  if (value.type) lines.push(`類型：${value.type}`);
  if (value.lang) lines.push(`語言：${value.lang}`);
  if (value.description) lines.push(`摘要：${value.description}`);
  if (value.keywords) lines.push(`關鍵字：${value.keywords}`);
  if (value.facts?.length) lines.push("結構化資料：", ...value.facts.map((fact) => `- ${fact}`));
  return lines.join("\n");
}

// 供來源卡片顯示的短句，例如「iThome · 王小明 · 2026-12-01」。
export function describeSourceMetadata(metadata) {
  const value = cleanSourceMetadata(metadata);
  if (!value) return "";
  return [value.siteName, value.author, shortDate(value.published)].filter(Boolean).join(" · ");
}

// og:type 的 website、object 沒有資訊量，略過以免占用來源空間。
function meaningfulType(value) {
  const item = String(value || "").trim();
  return /^(website|object)$/i.test(item) ? "" : item;
}

function shortDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ""));
  return match ? match[1] : String(value || "").slice(0, 32);
}

function flattenJsonLd(items) {
  const nodes = [];
  const visit = (value, depth) => {
    if (depth > 4 || nodes.length > 200 || !value) return;
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1)); return; }
    if (typeof value !== "object") return;
    if (Array.isArray(value["@graph"])) visit(value["@graph"], depth + 1);
    if (value["@type"]) nodes.push(value);
  };
  visit(items, 0);
  return nodes;
}

function typesOf(node) {
  const value = node?.["@type"];
  return (Array.isArray(value) ? value : [value]).map((item) => String(item || "").replace(/^.*[/#]/, "")).filter(Boolean);
}

function buildFacts(nodes) {
  const facts = [];
  for (const node of nodes) {
    const types = typesOf(node);
    if (!types.length || types.every((type) => IGNORED_TYPES.has(type))) continue;
    const fields = types.map((type) => TYPE_FIELDS[type]).find(Boolean) || DEFAULT_FIELDS;
    const parts = [];
    for (const field of fields) {
      const rendered = renderValue(node[field], 0);
      if (rendered) parts.push(`${field}=${rendered}`);
    }
    if (parts.length) facts.push(`${types[0]}：${parts.join("；")}`);
  }
  return capFacts([...new Set(facts)]);
}

function capFacts(facts) {
  const result = [];
  let total = 0;
  for (const fact of facts.slice(0, MAX_FACTS)) {
    const item = fact.length > 800 ? `${fact.slice(0, 799)}…` : fact;
    if (total + item.length > MAX_FACTS_CHARS) break;
    total += item.length;
    result.push(item);
  }
  return result;
}

function renderValue(value, depth) {
  if (value == null || depth > 3) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    const item = String(value).replace(/<[^>]*>/g, " ");
    if (/^https?:\/\//i.test(item.trim())) return shortSchemaValue(item.trim());
    return text(item);
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_LIST_ITEMS).map((item) => renderValue(item, depth + 1)).filter(Boolean);
    return items.join(depth === 0 ? "、" : ", ");
  }
  if (typeof value !== "object") return "";
  const types = typesOf(value);
  if (types.some((type) => NAME_ONLY_TYPES.has(type)) && value.name && !value.address) return text(value.name);
  const fields = types.map((type) => TYPE_FIELDS[type]).find(Boolean)
    || (value.name || value.text ? ["name", "text"] : ["value", "price", "priceCurrency", "minValue", "maxValue", "unitText"]);
  const parts = fields
    .map((field) => [field, renderValue(value[field], depth + 1)])
    .filter(([, rendered]) => rendered);
  if (!parts.length) return "";
  if (parts.length === 1 || parts.every(([, rendered]) => rendered === parts[0][1])) return parts[0][1];
  return `(${parts.map(([field, rendered]) => `${field}: ${rendered}`).join(", ")})`;
}

// schema.org 列舉常以網址表示，例如 https://schema.org/InStock，只保留最後的名稱。
function shortSchemaValue(value) {
  return /schema\.org\//i.test(value) ? value.replace(/^.*[/#]/, "") : "";
}

function nameOf(value) {
  if (!value) return "";
  if (Array.isArray(value)) return value.map(nameOf).filter(Boolean).slice(0, 5).join("、");
  if (typeof value === "string") return nonUrl(value);
  return typeof value === "object" ? nonUrl(value.name) : "";
}

function nonUrl(value) {
  const item = String(value ?? "").trim();
  return /^https?:\/\//i.test(item) ? "" : item;
}

function text(value) {
  const item = String(value ?? "").replace(/\s+/g, " ").trim();
  return item.length > MAX_FIELD_CHARS ? `${item.slice(0, MAX_FIELD_CHARS - 1)}…` : item;
}

function safeHttp(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}
