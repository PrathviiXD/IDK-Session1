import { NextRequest } from "next/server";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import {
  extractOpportunitiesFromPage,
  triageSearchResults,
  understandUser,
} from "@/lib/gemini";
import {
  fetchTinyFish,
  searchTinyFish,
  TinyFishError,
  type FetchedPage,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  SearchResultItem,
  SourceStatus,
  SSEEvent,
} from "@/lib/types";

export const maxDuration = 300;

const EXCLUDE_OPEN_WEB_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function slugifyKeyword(kw: string): string {
  return kw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeKey(title: string, org: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .trim();
  return `${clean(title)}::${clean(org)}`;
}

function infoRichness(item: OpportunityItem): number {
  let score = 0;
  if (item.deadline_iso) score += 3;
  if (item.stipend_or_prize) score += 2;
  if (item.eligibility) score += 1;
  if (item.evidence) score += 1;
  if (item.location) score += 1;
  return score;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export async function POST(req: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: SSEEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      try {
        const body = await req.json();
        const lookingFor = String(body?.lookingFor || "").trim();
        const profile = String(body?.profile || "").trim();
        const rawCategories: string[] = Array.isArray(body?.categories)
          ? body.categories
          : [];
        const selectedCategories = rawCategories.filter(
          (c): c is OpportunityCategory =>
            ALL_CATEGORIES.includes(c as OpportunityCategory)
        );

        if (!lookingFor) {
          send({
            type: "error",
            message: "Please tell us what opportunities you are looking for.",
          });
          controller.close();
          return;
        }

        const todayDate = new Date();
        const today = formatDateISO(todayDate);
        const sixtyDaysAgoDate = new Date(todayDate);
        sixtyDaysAgoDate.setDate(sixtyDaysAgoDate.getDate() - 60);
        const afterDate = formatDateISO(sixtyDaysAgoDate);

        // STEP 1: UNDERSTAND
        send({
          type: "step",
          step: "understand",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUser({
          lookingFor,
          profile,
          selectedCategories,
          today,
        });

        console.log("[Radar] Step 1 - Understood:", {
          categories: understood.categories,
          keywords: understood.keywords,
          search_queries: understood.search_queries,
        });

        send({
          type: "keywords",
          keywords: understood.keywords,
          categories: understood.categories,
        });

        // STEP 2: GATHER (A + B in parallel)
        send({
          type: "step",
          step: "search",
          message: "Searching trusted sites and live listings...",
        });

        const activeSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const includeDomains = activeSources.map((s) => s.domain);

        const searchPromise = (async () => {
          const queryCalls = understood.search_queries.map((q) =>
            searchTinyFish({
              query: q,
              location: "IN",
              language: "en",
              after_date: afterDate,
              include_domains: includeDomains,
            }).catch((err) => {
              if (err instanceof TinyFishError && (err.status === 401 || err.status === 402)) {
                throw err;
              }
              console.warn(`[Radar] Search failed for "${q}":`, err);
              return [] as SearchResultItem[];
            })
          );

          const bestQuery = understood.search_queries[0] || lookingFor;
          const openWebCall = searchTinyFish({
            query: bestQuery,
            location: "IN",
            language: "en",
            after_date: afterDate,
            exclude_domains: EXCLUDE_OPEN_WEB_DOMAINS,
          }).catch((err) => {
            if (err instanceof TinyFishError && (err.status === 401 || err.status === 402)) {
              throw err;
            }
            console.warn(`[Radar] Open-web search failed:`, err);
            return [] as SearchResultItem[];
          });

          const allBatches = await Promise.all([...queryCalls, openWebCall]);
          const flat = allBatches.flat();

          // Dedupe by URL, max 3 URLs per domain
          const seenUrls = new Set<string>();
          const domainCounts = new Map<string, number>();
          const deduped: SearchResultItem[] = [];

          for (const item of flat) {
            if (!item?.url || seenUrls.has(item.url)) continue;
            const dom = getDomain(item.url);
            const count = domainCounts.get(dom) || 0;
            if (count >= 3) continue;
            seenUrls.add(item.url);
            domainCounts.set(dom, count + 1);
            deduped.push(item);
          }

          console.log(
            `[Radar] Step 2A - Search results: ${flat.length} raw -> ${deduped.length} deduped`
          );
          return deduped;
        })();

        // 2B: Listing URLs + Internshala keyword URLs
        const listingUrls: Array<{ url: string; sourceName: string; isListing: boolean }> =
          activeSources.map((s) => ({
            url: s.url,
            sourceName: s.name,
            isListing: true,
          }));

        if (understood.categories.includes("Internships")) {
          for (const kw of understood.keywords.slice(0, 2)) {
            const slug = slugifyKeyword(kw);
            if (slug) {
              listingUrls.push({
                url: `https://internshala.com/internships/${slug}-internship/`,
                sourceName: "Internshala",
                isListing: false,
              });
            }
          }
        }

        const searchResults = await searchPromise;

        // STEP 3: TRIAGE SEARCH RESULTS
        const triaged = await triageSearchResults({
          results: searchResults,
          keywords: understood.keywords,
          today,
        });
        console.log("[Radar] Step 3 - Triaged URLs:", triaged);

        // Combine listing URLs + triaged URLs
        const urlToSource = new Map<string, string>();
        const allFetchUrls: string[] = [];

        for (const item of listingUrls) {
          if (!urlToSource.has(item.url)) {
            urlToSource.set(item.url, item.sourceName);
            allFetchUrls.push(item.url);
          }
        }
        for (const t of triaged) {
          if (!urlToSource.has(t.url)) {
            const dom = getDomain(t.url);
            const matchedSource = TRUSTED_SOURCES.find(
              (s) => dom === s.domain || dom.endsWith(`.${s.domain}`)
            );
            urlToSource.set(t.url, matchedSource?.name || dom || "Web");
            allFetchUrls.push(t.url);
          }
        }

        // STEP 4: FETCH
        send({
          type: "step",
          step: "fetch",
          message: `Reading ${allFetchUrls.length} pages...`,
        });
        send({
          type: "reading",
          urls: allFetchUrls.map((u) => ({
            url: u,
            label: urlToSource.get(u) || getDomain(u),
          })),
        });

        const fetchedPages = await fetchTinyFish(allFetchUrls);
        for (const p of fetchedPages) {
          console.log(
            `[Radar] Step 4 - Fetched ${p.url}: ok=${p.ok}, chars=${p.text.length}${
              p.error ? `, err=${p.error}` : ""
            }`
          );
        }

        // Track per-source status
        const sourceStatusMap = new Map<string, SourceStatus>();
        for (const s of TRUSTED_SOURCES) {
          const isUsed = activeSources.some((a) => a.name === s.name);
          sourceStatusMap.set(s.name, {
            name: s.name,
            url: s.url,
            domain: s.domain,
            category: s.category,
            jsHeavy: s.jsHeavy,
            status: isUsed ? "failed" : "unused",
            opportunitiesCount: 0,
          });
        }

        for (const p of fetchedPages) {
          const matchedSource = TRUSTED_SOURCES.find((s) => s.url === p.url);
          if (matchedSource) {
            const entry = sourceStatusMap.get(matchedSource.name)!;
            entry.chars = p.text.length;
            if (!p.ok) {
              entry.status = "failed";
            } else if (p.text.length >= 500) {
              entry.status = "ok";
            } else {
              entry.status = "thin";
            }
          }
        }

        // STEP 5: EXTRACT AND MATCH (max 4 at a time)
        send({
          type: "step",
          step: "match",
          message: "Extracting open opportunities and matching to your profile...",
        });

        const pagesToExtract = fetchedPages.filter(
          (p: FetchedPage) => p.ok && p.text.trim().length >= 100
        );

        const extractedPerPage = await mapWithConcurrency(
          pagesToExtract,
          4,
          async (page) => {
            const sourceName = urlToSource.get(page.url) || getDomain(page.url);
            try {
              const items = await extractOpportunitiesFromPage({
                pageText: page.text,
                pageUrl: page.url,
                sourceName,
                today,
                keywords: understood.keywords,
                profile,
              });
              console.log(
                `[Radar] Step 5 - Extracted ${items.length} items from ${page.url}`
              );
              return items;
            } catch (err) {
              console.warn(`[Radar] Extract failed for ${page.url}:`, err);
              return [] as OpportunityItem[];
            }
          }
        );

        const allExtracted = extractedPerPage.flat();

        // STEP 6: VALIDATE AND RANK
        let droppedExpired = 0;
        const validItems: OpportunityItem[] = [];

        for (const item of allExtracted) {
          if (item.deadline_iso && /^\d{4}-\d{2}-\d{2}$/.test(item.deadline_iso)) {
            if (item.deadline_iso < today) {
              droppedExpired++;
              continue;
            }
          }
          validItems.push(item);
        }

        console.log(
          `[Radar] Step 6 - Extracted: ${allExtracted.length}, Dropped expired: ${droppedExpired}, Remaining: ${validItems.length}`
        );

        // Dedupe by normalized title + organization
        const dedupedMap = new Map<string, OpportunityItem>();
        for (const item of validItems) {
          const key = normalizeKey(item.title, item.organization || "");
          const existing = dedupedMap.get(key);
          if (!existing || infoRichness(item) > infoRichness(existing)) {
            dedupedMap.set(key, item);
          }
        }

        const ranked = Array.from(dedupedMap.values())
          .sort((a, b) => {
            if (b.fit_score !== a.fit_score) return b.fit_score - a.fit_score;
            if (a.deadline_iso && b.deadline_iso) {
              return a.deadline_iso.localeCompare(b.deadline_iso);
            }
            if (a.deadline_iso) return -1;
            if (b.deadline_iso) return 1;
            return 0;
          })
          .slice(0, 30);

        // Count opportunities per source
        for (const item of ranked) {
          const entry = sourceStatusMap.get(item.source_name);
          if (entry) {
            entry.opportunitiesCount += 1;
          }
        }

        send({
          type: "step",
          step: "done",
          message: `Found ${ranked.length} matching opportunities.`,
        });

        send({
          type: "result",
          opportunities: ranked,
          sources: Array.from(sourceStatusMap.values()),
          stats: {
            totalExtracted: allExtracted.length,
            droppedExpired,
            totalReturned: ranked.length,
          },
        });
      } catch (err) {
        console.error("[Radar] Pipeline error:", err);
        const message =
          err instanceof TinyFishError
            ? err.message
            : "Something went wrong while scanning opportunities. Please try again.";
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
