import type { ShowEvent } from "@/lib/types";

export type TicketmasterFetchInput = {
  artistNames: string[];
  departments: string[];
  years: number[];
  apiKeyOverride?: string;
};

export type TicketmasterRateLimitInfo = {
  limit?: number;
  available?: number;
  over?: number;
  resetAtMs?: number;
};

export type TicketmasterFetchMeta = {
  apiRequests: number;
  lastRateLimit?: TicketmasterRateLimitInfo;
};

export type TicketmasterFetchResult = {
  events: ShowEvent[];
  meta: TicketmasterFetchMeta;
};

type TicketmasterEvent = {
  images?: TicketmasterImage[];
  id?: string;
  name?: string;
  description?: string;
  url?: string;
  dates?: {
    start?: {
      dateTime?: string;
      localDate?: string;
      localTime?: string;
    };
  };
  _embedded?: {
    attractions?: Array<{
      id?: string;
      name?: string;
      url?: string;
      images?: TicketmasterImage[];
    }>;
    venues?: Array<{
      name?: string;
      city?: { name?: string };
      postalCode?: string;
      address?: { line1?: string };
      state?: { name?: string; stateCode?: string };
      country?: { countryCode?: string };
    }>;
  };
  priceRanges?: Array<{ min?: number; max?: number; currency?: string }>;
};

type TicketmasterVenue = NonNullable<NonNullable<TicketmasterEvent["_embedded"]>["venues"]>[number];

type TicketmasterImage = {
  url?: string;
  width?: number;
  height?: number;
  ratio?: string;
  fallback?: boolean;
};

type TicketmasterResponse = {
  _embedded?: {
    events?: TicketmasterEvent[];
  };
  page?: {
    totalElements?: number;
    totalPages?: number;
    number?: number;
  };
};

type TicketmasterAttraction = {
  id?: string;
  name?: string;
  url?: string;
  images?: TicketmasterImage[];
};

type TicketmasterAttractionsResponse = {
  _embedded?: {
    attractions?: TicketmasterAttraction[];
  };
};

const TM_MIN_REQUEST_INTERVAL_MS = 350;
const TM_MAX_RETRIES_ON_429 = 4;
const TM_429_BASE_BACKOFF_MS = 900;
let ticketmasterLastRequestAt = 0;
let ticketmasterRateLimitQueue: Promise<void> = Promise.resolve();

type TicketmasterFetchContext = {
  apiRequests: number;
  lastRateLimit?: TicketmasterRateLimitInfo;
};

function toNormalizedText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function uniq<T>(values: T[]) {
  return Array.from(new Set(values));
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForTicketmasterRequestSlot() {
  let release!: () => void;
  const previous = ticketmasterRateLimitQueue;
  ticketmasterRateLimitQueue = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    const elapsed = Date.now() - ticketmasterLastRequestAt;
    const waitMs = Math.max(0, TM_MIN_REQUEST_INTERVAL_MS - elapsed);
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    ticketmasterLastRequestAt = Date.now();
  } finally {
    release();
  }
}

function parseRetryAfterMs(value: string | null) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }

  const retryDate = new Date(value);
  const diff = retryDate.getTime() - Date.now();
  if (Number.isFinite(diff) && diff > 0) {
    return diff;
  }

  return null;
}

function parseHeaderInt(value: string | null) {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseRateLimitResetMs(value: string | null) {
  if (!value) return undefined;

  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    if (asNumber > 1_000_000_000_000) return asNumber;
    return asNumber * 1000;
  }

  const asDate = new Date(value);
  const ms = asDate.getTime();
  if (Number.isFinite(ms) && ms > 0) {
    return ms;
  }

  return undefined;
}

function captureRateLimitInfo(headers: Headers, context: TicketmasterFetchContext) {
  const limit = parseHeaderInt(headers.get("Rate-Limit"));
  const available = parseHeaderInt(headers.get("Rate-Limit-Available"));
  const over = parseHeaderInt(headers.get("Rate-Limit-Over"));
  const resetAtMs = parseRateLimitResetMs(headers.get("Rate-Limit-Reset"));

  if (limit == null && available == null && over == null && resetAtMs == null) {
    return;
  }

  context.lastRateLimit = {
    limit,
    available,
    over,
    resetAtMs,
  };
}

function isTicketmasterArtistPageUrl(url: string | undefined): url is string {
  return typeof url === "string" && /ticketmaster\.[^/]+\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:artiste|artist)\//i.test(url);
}

function toTicketmasterFrUrl(rawUrl: string | undefined) {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    if (!/ticketmaster\./i.test(url.hostname)) return undefined;

    url.protocol = "https:";
    url.hostname = "www.ticketmaster.fr";

    let pathname = url.pathname || "/";

    // Replace locale prefix (e.g. /da, /en, /de-de) with /fr
    if (/^\/[a-z]{2}(?:-[a-z]{2})?(\/|$)/i.test(pathname)) {
      pathname = pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?/i, "/fr");
    } else if (!pathname.startsWith("/fr/")) {
      pathname = pathname === "/" ? "/fr" : `/fr${pathname.startsWith("/") ? "" : "/"}${pathname}`;
    }

    // Normalize artist page segments to French naming when possible.
    pathname = pathname
      .replace(/\/artist\//i, "/artiste/")
      .replace(/\/idartist(e)?\//i, "/idartiste/");

    // Some Ticketmaster URLs use /fr/artiste/<slug>-tickets/<id> or /fr/artiste/<slug>/<id>.
    // Normalize them to the FR legacy-style pattern requested by the UI: /fr/artiste/<slug>/idartiste/<id>
    pathname = pathname
      .replace(/^\/fr\/artiste\/([^/]+)\/(\d+)$/i, "/fr/artiste/$1/idartiste/$2")
      .replace(/^\/fr\/artiste\/([^/]+)-tickets\/idartiste\/(\d+)$/i, "/fr/artiste/$1/idartiste/$2")
      .replace(/^\/fr\/artiste\/([^/]+)-tickets\/(\d+)$/i, "/fr/artiste/$1/idartiste/$2");

    url.pathname = pathname;
    return url.toString();
  } catch {
    return undefined;
  }
}

function toTicketmasterFrAssetUrl(rawUrl: string | undefined) {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    if (!/ticketmaster\./i.test(url.hostname)) return rawUrl;
    url.protocol = "https:";
    url.hostname = "www.ticketmaster.fr";
    return url.toString();
  } catch {
    return rawUrl;
  }
}

function slugifyTicketmasterArtistName(value: string | undefined) {
  const normalized = (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "artiste";
}

function slugifyTicketmasterManifestationName(value: string | undefined) {
  const slug = (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) return "spectacle";
  return slug.endsWith("-billet") ? slug : `${slug}-billet`;
}

function buildTicketmasterFrArtistUrlFromAttraction(attraction: { id?: string; name?: string }) {
  const attractionId = attraction.id?.trim();
  if (!attractionId) return undefined;
  const slug = slugifyTicketmasterArtistName(attraction.name);
  return `https://www.ticketmaster.fr/fr/artiste/${slug}/idartiste/${attractionId}`;
}

function extractTicketmasterFrArtistUrlFromHtml(html: string) {
  const absoluteMatch = html.match(/https:\/\/www\.ticketmaster\.fr\/fr\/artiste\/[^"'\\\s<>]+\/idartiste\/\d+/i);
  if (absoluteMatch?.[0]) {
    return absoluteMatch[0];
  }

  const relativeMatch = html.match(/["'](\/fr\/artiste\/[^"'\\\s<>]+\/idartiste\/\d+)["']/i);
  if (relativeMatch?.[1]) {
    return `https://www.ticketmaster.fr${relativeMatch[1]}`;
  }

  return undefined;
}

function extractTicketmasterFrManifestationUrlFromHtml(html: string) {
  const absoluteMatch = html.match(/https:\/\/www\.ticketmaster\.fr\/fr\/manifestation\/[^"'\\\s<>]+\/idmanif\/\d+(?:\/idtier\/\d+)?/i);
  if (absoluteMatch?.[0]) {
    return absoluteMatch[0];
  }

  const relativeMatch = html.match(/["'](\/fr\/manifestation\/[^"'\\\s<>]+\/idmanif\/\d+(?:\/idtier\/\d+)?)["']/i);
  if (relativeMatch?.[1]) {
    return `https://www.ticketmaster.fr${relativeMatch[1]}`;
  }

  return undefined;
}

async function fetchCanonicalEventPageLinks(ticketUrl: string) {
  const frEventUrl = toTicketmasterFrUrl(ticketUrl);
  if (!frEventUrl) return {};

  let last429Body = "";

  for (let attempt = 0; attempt <= TM_MAX_RETRIES_ON_429; attempt += 1) {
    await waitForTicketmasterRequestSlot();

    const response = await fetch(frEventUrl, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
      },
      cache: "no-store",
    });

    if (response.ok) {
      const html = await response.text().catch(() => "");
      const artistUrl = toTicketmasterFrUrl(extractTicketmasterFrArtistUrlFromHtml(html));
      const manifestationUrl = toTicketmasterFrUrl(extractTicketmasterFrManifestationUrlFromHtml(html));
      return { artistUrl, manifestationUrl };
    }

    const text = await response.text().catch(() => "");
    if (response.status === 429 && attempt < TM_MAX_RETRIES_ON_429) {
      last429Body = text;
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      const backoffMs = retryAfterMs ?? TM_429_BASE_BACKOFF_MS * (attempt + 1);
      const jitterMs = Math.floor(Math.random() * 250);
      await sleep(backoffMs + jitterMs);
      continue;
    }

    return {};
  }

  if (last429Body) {
    // Silent fallback: keep the best API-derived URL if page scraping is rate-limited.
    return {};
  }

  return {};
}

function extractTicketmasterFrManifestationIdFromImages(images: TicketmasterImage[] | undefined) {
  for (const image of images ?? []) {
    const raw = image.url;
    if (!raw) continue;
    const match = raw.match(/ticketmaster\.fr\/statics\/vignettes\/a_(\d+)_/i);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

function buildTicketmasterFrManifestationUrl(event: TicketmasterEvent) {
  const idManif = extractTicketmasterFrManifestationIdFromImages(event.images);
  if (!idManif) return undefined;
  const slug = slugifyTicketmasterManifestationName(event.name);
  return `https://www.ticketmaster.fr/fr/manifestation/${slug}/idmanif/${idManif}`;
}

function pickTicketmasterEventUrl(event: TicketmasterEvent) {
  const frApiUrl = toTicketmasterFrUrl(event.url);
  const frManifestationFromImage = buildTicketmasterFrManifestationUrl(event);

  if (frApiUrl && /ticketmaster\.fr\/fr\/manifestation\//i.test(frApiUrl)) {
    return frApiUrl;
  }

  return frManifestationFromImage || frApiUrl || "https://www.ticketmaster.fr/fr";
}

function deriveDepartmentFromPostalCode(postalCode?: string) {
  if (!postalCode) return "";
  const digits = postalCode.replace(/\D/g, "");
  if (digits.length < 2) return "";

  // FR overseas departments use 3-digit prefixes.
  if (["971", "972", "973", "974", "976"].includes(digits.slice(0, 3))) {
    return digits.slice(0, 3);
  }

  // Corsica postal codes (20xxx) map to 2A/2B but need city/INSEE to disambiguate.
  if (digits.slice(0, 2) === "20") {
    return "20";
  }

  return digits.slice(0, 2);
}

function deriveDepartmentFromAddressLine(line1?: string) {
  if (!line1) return "";
  const postalMatch = line1.match(/\b(\d{5})\b/);
  if (!postalMatch?.[1]) return "";
  return deriveDepartmentFromPostalCode(postalMatch[1]);
}

function deriveDepartmentFromCityName(cityName?: string) {
  if (!cityName) return "";
  const normalized = toNormalizedText(cityName);
  // Several Ticketmaster FR records use city labels like "Paris", "Paris 09", etc.
  if (normalized === "paris" || normalized.startsWith("paris ")) {
    return "75";
  }
  return "";
}

function deriveDepartmentFromStateCode(stateCode?: string) {
  if (!stateCode) return "";
  const raw = stateCode.trim().toUpperCase();
  if (!raw) return "";

  // Corsica can be encoded as 2A / 2B.
  if (raw === "2A" || raw === "2B") return raw;

  // Standard metropolitan / overseas numeric department codes.
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 2 || digits.length === 3) return digits;

  return "";
}

function deriveDepartment(venue?: TicketmasterVenue) {
  const fromState = deriveDepartmentFromStateCode(venue?.state?.stateCode);
  if (fromState) return fromState;
  const fromPostal = deriveDepartmentFromPostalCode(venue?.postalCode);
  if (fromPostal) return fromPostal;
  const fromAddress = deriveDepartmentFromAddressLine(venue?.address?.line1);
  if (fromAddress) return fromAddress;
  return deriveDepartmentFromCityName(venue?.city?.name);
}

function estimatePriceEur(event: TicketmasterEvent) {
  const price = event.priceRanges?.[0];
  if (!price) return 0;
  const value = typeof price.min === "number" ? price.min : typeof price.max === "number" ? price.max : 0;
  return Math.round(value);
}

function parseStartsAt(event: TicketmasterEvent) {
  const start = event.dates?.start;
  if (start?.dateTime) return start.dateTime;
  if (start?.localDate && start?.localTime) return `${start.localDate}T${start.localTime}`;
  if (start?.localDate) return `${start.localDate}T20:00:00`;
  return null;
}

function buildVenueLabel(event: TicketmasterEvent) {
  const venue = event._embedded?.venues?.[0];
  return venue?.name || venue?.address?.line1 || "Salle non précisée";
}

function buildCityLabel(event: TicketmasterEvent) {
  const venue = event._embedded?.venues?.[0];
  return venue?.city?.name || venue?.state?.name || "Ville non précisée";
}

function pickBestImageUrl(images: TicketmasterImage[] | undefined) {
  const candidates = (images ?? [])
    .filter((image): image is TicketmasterImage & { url: string } => typeof image.url === "string" && image.url.length > 0)
    .sort((a, b) => {
      const aFallback = a.fallback ? 1 : 0;
      const bFallback = b.fallback ? 1 : 0;
      if (aFallback !== bFallback) return aFallback - bFallback;

      const aWidth = typeof a.width === "number" ? a.width : 0;
      const bWidth = typeof b.width === "number" ? b.width : 0;
      const targetWidth = 480;
      const aDistance = Math.abs(aWidth - targetWidth);
      const bDistance = Math.abs(bWidth - targetWidth);
      if (aDistance !== bDistance) return aDistance - bDistance;

      return bWidth - aWidth;
    });

  return candidates[0]?.url;
}

function pickShowImageUrl(event: TicketmasterEvent) {
  const vignette = (event.images ?? [])
    .map((img) => img.url)
    .find((url): url is string => typeof url === "string" && /ticketmaster\.[^/]+\/statics\/vignettes\/a_\d+_g\.(webp|jpg|jpeg|png)/i.test(url));

  if (vignette) {
    return toTicketmasterFrAssetUrl(vignette);
  }

  return toTicketmasterFrAssetUrl(pickBestImageUrl(event.images));
}

function pickBestMatchingAttraction(event: TicketmasterEvent, artistQuery?: string) {
  const attractions = event._embedded?.attractions ?? [];
  if (attractions.length === 0) return undefined;
  if (!artistQuery) return attractions[0];

  const normalizedQuery = toNormalizedText(artistQuery);
  const ranked = attractions
    .map((attraction) => {
      const name = attraction.name?.trim() ?? "";
      const normalizedName = toNormalizedText(name);
      let score = 0;
      if (normalizedName === normalizedQuery) score += 100;
      if (normalizedName.includes(normalizedQuery)) score += 50;
      if (normalizedQuery.includes(normalizedName)) score += 25;
      return { attraction, score, nameLength: normalizedName.length };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.nameLength - b.nameLength;
    });

  const best = ranked[0];
  if (!best || best.score <= 0) {
    return undefined;
  }
  return best.attraction;
}

function pickArtistImageUrl(event: TicketmasterEvent, artistQuery?: string) {
  const matchedAttraction = pickBestMatchingAttraction(event, artistQuery);
  const attractionImages = matchedAttraction?.images;
  return pickBestImageUrl(attractionImages) ?? pickBestImageUrl(event.images);
}

function pickArtistPageUrl(event: TicketmasterEvent, artistQuery?: string) {
  const matchedAttraction = pickBestMatchingAttraction(event, artistQuery);
  const attractionUrl = matchedAttraction?.url?.trim() || buildTicketmasterFrArtistUrlFromAttraction(matchedAttraction ?? {});
  return toTicketmasterFrUrl(attractionUrl);
}

function normalizeTicketmasterEvent(event: TicketmasterEvent, artistQuery?: string): ShowEvent | null {
  const startsAt = parseStartsAt(event);
  if (!startsAt) return null;

  const venue = event._embedded?.venues?.[0];
  const countryCode = venue?.country?.countryCode;
  if (countryCode && countryCode !== "FR") return null;

  const city = buildCityLabel(event);
  const department = deriveDepartment(venue);
  const matchedAttraction = pickBestMatchingAttraction(event, artistQuery);
  const artistName = matchedAttraction?.name?.trim() || artistQuery?.trim() || event.name?.trim() || "Artiste non précisé";
  const id = event.id ? `tm-${event.id}` : `tm-${toNormalizedText(artistName)}-${new Date(startsAt).getTime()}`;

  return {
    id,
    artistName,
    showName: event.name?.trim() || undefined,
    showDescription: event.description?.trim() || undefined,
    artistImageUrl: pickArtistImageUrl(event, artistQuery),
    showImageUrl: pickShowImageUrl(event),
    artistUrl: pickArtistPageUrl(event, artistQuery),
    city,
    department,
    venue: buildVenueLabel(event),
    startsAt: new Date(startsAt).toISOString(),
    priceEur: estimatePriceEur(event),
    ticketUrl: pickTicketmasterEventUrl(event),
  };
}

async function fetchTicketmasterPage({
  apiKey,
  keyword,
  attractionId,
  page,
  startDateTime,
  endDateTime,
  countryCode,
  context,
}: {
  apiKey: string;
  keyword?: string;
  attractionId?: string;
  page: number;
  startDateTime?: string;
  endDateTime?: string;
  countryCode?: string;
  context: TicketmasterFetchContext;
}) {
  const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
  url.searchParams.set("apikey", apiKey);
  if (keyword) {
    url.searchParams.set("keyword", keyword);
  }
  if (attractionId) {
    url.searchParams.set("attractionId", attractionId);
  }
  if (countryCode) {
    url.searchParams.set("countryCode", countryCode);
  }
  url.searchParams.set("size", "50");
  url.searchParams.set("page", String(page));
  url.searchParams.set("sort", "date,asc");
  if (startDateTime) {
    url.searchParams.set("startDateTime", startDateTime);
  }
  if (endDateTime) {
    url.searchParams.set("endDateTime", endDateTime);
  }
  // Aligned with API Explorer behavior used for manual checks.
  url.searchParams.set("locale", "*");

  let last429Body = "";

  for (let attempt = 0; attempt <= TM_MAX_RETRIES_ON_429; attempt += 1) {
    await waitForTicketmasterRequestSlot();

    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
    });
    context.apiRequests += 1;
    captureRateLimitInfo(response.headers, context);

    if (response.ok) {
      return (await response.json()) as TicketmasterResponse;
    }

    const text = await response.text().catch(() => "");
    if (response.status === 429 && attempt < TM_MAX_RETRIES_ON_429) {
      last429Body = text;
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      const backoffMs = retryAfterMs ?? TM_429_BASE_BACKOFF_MS * (attempt + 1);
      const jitterMs = Math.floor(Math.random() * 250);
      await sleep(backoffMs + jitterMs);
      continue;
    }

    throw new Error(`Ticketmaster HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  throw new Error(
    `Ticketmaster HTTP 429: Limite de requêtes atteinte après retries automatiques.${last429Body ? ` ${last429Body.slice(0, 220)}` : ""}`,
  );
}

async function fetchTicketmasterAttractions({
  apiKey,
  artistName,
  context,
}: {
  apiKey: string;
  artistName: string;
  context: TicketmasterFetchContext;
}) {
  const url = new URL("https://app.ticketmaster.com/discovery/v2/attractions.json");
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("keyword", artistName);
  url.searchParams.set("size", "10");
  url.searchParams.set("locale", "*");

  let last429Body = "";

  for (let attempt = 0; attempt <= TM_MAX_RETRIES_ON_429; attempt += 1) {
    await waitForTicketmasterRequestSlot();

    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    context.apiRequests += 1;
    captureRateLimitInfo(response.headers, context);

    if (response.ok) {
      return (await response.json()) as TicketmasterAttractionsResponse;
    }

    const text = await response.text().catch(() => "");
    if (response.status === 429 && attempt < TM_MAX_RETRIES_ON_429) {
      last429Body = text;
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      const backoffMs = retryAfterMs ?? TM_429_BASE_BACKOFF_MS * (attempt + 1);
      const jitterMs = Math.floor(Math.random() * 250);
      await sleep(backoffMs + jitterMs);
      continue;
    }

    throw new Error(`Ticketmaster HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  throw new Error(
    `Ticketmaster HTTP 429: Limite de requêtes atteinte après retries automatiques.${last429Body ? ` ${last429Body.slice(0, 220)}` : ""}`,
  );
}

function pickAttractionArtistUrl(attractions: TicketmasterAttraction[] | undefined, artistQuery: string) {
  const normalizedQuery = toNormalizedText(artistQuery);
  const candidates = (attractions ?? [])
    .map((attraction) => ({
      url: attraction.url?.trim() || buildTicketmasterFrArtistUrlFromAttraction(attraction),
      normalizedName: toNormalizedText(attraction.name ?? ""),
    }))
    .filter((item): item is { url: string; normalizedName: string } => isTicketmasterArtistPageUrl(item.url))
    .sort((a, b) => {
      const aExact = a.normalizedName === normalizedQuery ? 1 : 0;
      const bExact = b.normalizedName === normalizedQuery ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;

      const aContains = a.normalizedName.includes(normalizedQuery) ? 1 : 0;
      const bContains = b.normalizedName.includes(normalizedQuery) ? 1 : 0;
      if (aContains !== bContains) return bContains - aContains;

      return a.normalizedName.length - b.normalizedName.length;
    });

  return candidates[0]?.url;
}

function rankAttractionsByArtistQuery(attractions: TicketmasterAttraction[] | undefined, artistQuery: string) {
  const normalizedQuery = toNormalizedText(artistQuery);
  return (attractions ?? [])
    .map((attraction) => {
      const normalizedName = toNormalizedText(attraction.name ?? "");
      let score = 0;
      if (normalizedName === normalizedQuery) score += 100;
      if (normalizedName.includes(normalizedQuery)) score += 60;
      if (normalizedQuery.includes(normalizedName)) score += 30;
      if (normalizedName.startsWith(normalizedQuery)) score += 15;
      return { attraction, score, normalizedNameLength: normalizedName.length };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.normalizedNameLength - b.normalizedNameLength;
    })
    .map((item) => item.attraction);
}

export async function fetchShowsFromTicketmaster(input: TicketmasterFetchInput): Promise<TicketmasterFetchResult> {
  const apiKey = input.apiKeyOverride?.trim() || process.env.TICKETMASTER_API_KEY;
  if (!apiKey) {
    throw new Error("TICKETMASTER_API_KEY manquante. Ajoute-la dans l'environnement pour activer la collecte web.");
  }

  const artistNames = uniq(input.artistNames.map((a) => a.trim()).filter(Boolean));
  if (artistNames.length === 0) {
    return {
      events: [],
      meta: {
        apiRequests: 0,
      },
    };
  }

  const now = new Date();
  const defaultYears = [now.getFullYear(), now.getFullYear() + 1];
  const years = uniq(input.years.filter((y) => Number.isInteger(y))).sort((a, b) => a - b);
  const effectiveYears = years.length > 0 ? years : defaultYears;
  const yearSet = new Set(effectiveYears);

  const minYear = effectiveYears[0];
  const maxYear = effectiveYears[effectiveYears.length - 1];
  const start = new Date(Date.UTC(minYear, 0, 1, 0, 0, 0));
  const end = new Date(Date.UTC(maxYear + 1, 0, 1, 0, 0, 0));
  if (start < now) {
    start.setTime(now.getTime());
  }

  // Ticketmaster expects UTC ISO timestamps with millis and Z.
  const startDateTime = start.toISOString().replace(/\.\d{3}Z$/, "Z");
  const endDateTime = new Date(end.getTime() - 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

  const byId = new Map<string, ShowEvent>();
  const fetchContext: TicketmasterFetchContext = {
    apiRequests: 0,
  };

  for (const artistName of artistNames) {
    let artistPageUrlFromAttractions: string | undefined;
    let artistPageUrlFromEventPage: string | undefined;
    let manifestationUrlFromEventPage: string | undefined;
    let attractionCandidates: TicketmasterAttraction[] = [];
    try {
      const attractionsPayload = await fetchTicketmasterAttractions({ apiKey, artistName, context: fetchContext });
      attractionCandidates = rankAttractionsByArtistQuery(attractionsPayload._embedded?.attractions, artistName);
      artistPageUrlFromAttractions = pickAttractionArtistUrl(attractionCandidates, artistName);
    } catch {
      artistPageUrlFromAttractions = undefined;
      attractionCandidates = [];
    }

    const searchStrategies: Array<{
      keyword?: string;
      attractionId?: string;
      startDateTime?: string;
      endDateTime?: string;
      countryCode?: string;
    }> = [{ keyword: artistName }];

    // Keep attractionIds as fallback only to avoid request explosion and 429 spikes.
    const candidateAttractionIds = uniq(
      attractionCandidates
        .map((attraction) => attraction.id?.trim())
        .filter((id): id is string => Boolean(id))
        .slice(0, 2),
    );
    for (const attractionId of candidateAttractionIds) {
      searchStrategies.push({ attractionId, countryCode: "FR", startDateTime, endDateTime });
    }

    // Additional keyword fallbacks only if the primary query has no result.
    searchStrategies.push({ keyword: artistName, countryCode: "FR" });
    searchStrategies.push({ keyword: artistName, startDateTime, endDateTime });
    searchStrategies.push({ keyword: artistName, countryCode: "FR", startDateTime, endDateTime });

    let artistFoundCount = 0;

    for (let strategyIndex = 0; strategyIndex < searchStrategies.length; strategyIndex += 1) {
      const strategy = searchStrategies[strategyIndex];
      if (strategyIndex > 0 && artistFoundCount > 0) {
        break;
      }
      let currentPage = 0;
      let totalPages = 1;

      while (currentPage < totalPages && currentPage < 20) {
        const payload = await fetchTicketmasterPage({
          apiKey,
          keyword: strategy.keyword,
          attractionId: strategy.attractionId,
          page: currentPage,
          startDateTime: strategy.startDateTime,
          endDateTime: strategy.endDateTime,
          countryCode: strategy.countryCode,
          context: fetchContext,
        });

        const events = payload._embedded?.events ?? [];
        totalPages = payload.page?.totalPages ?? 1;

        for (const event of events) {
          const normalized = normalizeTicketmasterEvent(event, artistName);
          if (!normalized) continue;

          const eventYear = new Date(normalized.startsAt).getFullYear();
          if (!yearSet.has(eventYear)) {
            continue;
          }

          if ((!artistPageUrlFromEventPage || !manifestationUrlFromEventPage) && normalized.ticketUrl) {
            try {
              const links = await fetchCanonicalEventPageLinks(normalized.ticketUrl);
              artistPageUrlFromEventPage = links.artistUrl ?? artistPageUrlFromEventPage;
              manifestationUrlFromEventPage = links.manifestationUrl ?? manifestationUrlFromEventPage;
            } catch {
              artistPageUrlFromEventPage = undefined;
              manifestationUrlFromEventPage = undefined;
            }
          }

          const normalizedArtistUrl = artistPageUrlFromEventPage
            || artistPageUrlFromAttractions
            || (isTicketmasterArtistPageUrl(normalized.artistUrl) ? normalized.artistUrl : undefined);

          if (!byId.has(normalized.id)) {
            artistFoundCount += 1;
          }
          byId.set(normalized.id, {
            ...normalized,
            artistUrl: normalizedArtistUrl,
            ticketUrl: manifestationUrlFromEventPage || normalized.ticketUrl,
          });
        }

        currentPage += 1;
      }

    }
  }

  return {
    events: Array.from(byId.values()).sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()),
    meta: {
      apiRequests: fetchContext.apiRequests,
      lastRateLimit: fetchContext.lastRateLimit,
    },
  };
}
