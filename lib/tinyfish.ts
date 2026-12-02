import type { SearchResultItem } from "./types";

const SEARCH_URL = "https://api.search.tinyfish.ai";
const FETCH_URL = "https://api.fetch.tinyfish.ai";
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CONCURRENT = 4;

export class TinyFishError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "TinyFishError";
    this.status = status;
  }
}

export function mapTinyFishError(status?: number, fallback?: string): TinyFishError {
  if (status === 401 || status === 403) {
    return new TinyFishError("Your API key looks wrong", status);
  }
  if (status === 429) {
    return new TinyFishError("Too many requests, wait a minute", status);
  }
  if (status === 402) {
    return new TinyFishError("Daily free limit reached", status);
  }
  return new TinyFishError(fallback || "Couldn't reach TinyFish", status);
}

// Simple semaphore for max 4 concurrent TinyFish calls
let activeCalls = 0;
const waitQueue: Array<() => void> = [];

async function withConcurrencyLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeCalls >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  activeCalls++;
  try {
    return await fn();
  } finally {
    activeCalls--;
    const next = waitQueue.shift();
    if (next) next();
  }
}

function getApiKey(): string {
  const key = process.env.TINYFISH_API_KEY;
  if (!key) {
    throw new TinyFishError("Your API key looks wrong", 401);
  }
  return key;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attempt = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      throw mapTinyFishError(
        undefined,
        err instanceof Error && err.name === "AbortError"
          ? "Couldn't reach TinyFish (request timed out)"
          : "Couldn't reach TinyFish"
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await attempt();
  if (res.status === 429) {
    console.warn("[TinyFish] 429 rate limit hit, retrying once after 3s...");
    await new Promise((r) => setTimeout(r, 3000));
    res = await attempt();
  }
  return res;
}

export interface SearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
}

let loggedFirstSearch = false;

export async function searchTinyFish(
  params: SearchParams
): Promise<SearchResultItem[]> {
  return withConcurrencyLimit(async () => {
    const apiKey = getApiKey();
    const qs = new URLSearchParams();
    qs.set("query", params.query);
    qs.set("location", params.location ?? "IN");
    qs.set("language", params.language ?? "en");
    if (params.after_date) qs.set("after_date", params.after_date);
    if (params.include_domains && params.include_domains.length > 0) {
      qs.set("include_domains", params.include_domains.join(","));
    }
    if (params.exclude_domains && params.exclude_domains.length > 0) {
      qs.set("exclude_domains", params.exclude_domains.join(","));
    }

    const res = await fetchWithRetry(
      `${SEARCH_URL}?${qs.toString()}`,
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
        },
      },
      15_000
    );

    if (!res.ok) {
      throw mapTinyFishError(res.status);
    }

    const data = await res.json();
    if (!loggedFirstSearch) {
      loggedFirstSearch = true;
      console.log(
        "[TinyFish Search] Raw response of first call:",
        JSON.stringify(data).slice(0, 1500)
      );
    }

    const results: SearchResultItem[] = Array.isArray(data?.results)
      ? data.results
      : [];
    return results;
  });
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  ok: boolean;
  error?: string;
}

interface CacheEntry {
  page: FetchedPage;
  cachedAt: number;
}

const pageCache = new Map<string, CacheEntry>();

export async function fetchTinyFish(urls: string[]): Promise<FetchedPage[]> {
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  const now = Date.now();
  const results = new Map<string, FetchedPage>();
  const toFetch: string[] = [];

  for (const url of uniqueUrls) {
    const cached = pageCache.get(url);
    if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
      results.set(url, cached.page);
    } else {
      toFetch.push(url);
    }
  }

  // Batch into chunks of max 10 URLs
  const batches: string[][] = [];
  for (let i = 0; i < toFetch.length; i += 10) {
    batches.push(toFetch.slice(i, i + 10));
  }

  await Promise.all(
    batches.map((batch) =>
      withConcurrencyLimit(async () => {
        const apiKey = getApiKey();
        let res: Response;
        try {
          res = await fetchWithRetry(
            FETCH_URL,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-API-Key": apiKey,
              },
              body: JSON.stringify({ urls: batch }),
            },
            150_000
          );
        } catch (err) {
          if (
            err instanceof TinyFishError &&
            (err.status === 401 || err.status === 402 || err.status === 403 || err.status === 429)
          ) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : "Couldn't reach TinyFish";
          for (const u of batch) {
            results.set(u, {
              url: u,
              title: "",
              text: "",
              ok: false,
              error: msg,
            });
          }
          return;
        }

        if (!res.ok) {
          if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
            throw mapTinyFishError(res.status);
          }
          for (const u of batch) {
            results.set(u, {
              url: u,
              title: "",
              text: "",
              ok: false,
              error: `HTTP ${res.status}`,
            });
          }
          return;
        }

        const data = await res.json();
        const pages: Array<{ url?: string; title?: string; text?: string }> =
          Array.isArray(data?.results)
            ? data.results
            : Array.isArray(data?.pages)
            ? data.pages
            : Array.isArray(data)
            ? data
            : [];

        const errors: Array<{ url?: string; error?: string }> = Array.isArray(
          data?.errors
        )
          ? data.errors
          : [];

        for (const p of pages) {
          if (!p?.url) continue;
          const page: FetchedPage = {
            url: p.url,
            title: p.title || "",
            text: p.text || "",
            ok: true,
          };
          results.set(p.url, page);
          pageCache.set(p.url, { page, cachedAt: Date.now() });
        }

        for (const e of errors) {
          if (!e?.url) continue;
          results.set(e.url, {
            url: e.url,
            title: "",
            text: "",
            ok: false,
            error: e.error || "Failed to fetch",
          });
        }

        // Ensure any URL in batch not in pages or errors is marked failed
        for (const u of batch) {
          if (!results.has(u)) {
            results.set(u, {
              url: u,
              title: "",
              text: "",
              ok: false,
              error: "No content returned",
            });
          }
        }
      })
    )
  );

  return uniqueUrls.map(
    (u) =>
      results.get(u) ?? {
        url: u,
        title: "",
        text: "",
        ok: false,
        error: "Unknown error",
      }
  );
}
