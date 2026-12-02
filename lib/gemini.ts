import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import type {
  OpportunityItem,
  SearchResultItem,
  TriageItem,
  UnderstandResult,
} from "./types";

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }
  return new GoogleGenAI({ apiKey });
}

function getModel(): string {
  return process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function understandUser(params: {
  lookingFor: string;
  profile: string;
  selectedCategories: OpportunityCategory[];
  today: string;
}): Promise<UnderstandResult> {
  const ai = getClient();
  const categoriesHint =
    params.selectedCategories.length > 0
      ? `The user pre-selected these categories: ${params.selectedCategories.join(", ")}. Focus on them.`
      : `Choose relevant categories from: ${ALL_CATEGORIES.join(", ")}.`;

  const prompt = `Today's date is ${params.today}.
You are helping an Indian college student find currently open opportunities.
${categoriesHint}

Student's request:
"${params.lookingFor}"

Student's profile:
"${params.profile}"

Return a JSON object with:
- "categories": array of 1-6 categories from [${ALL_CATEGORIES.map((c) => `"${c}"`).join(", ")}]
- "keywords": array of 5-8 specific keywords (e.g. "machine learning", "NLP", "Python", "stipend")
- "skills": array of skills extracted from the profile
- "level": one of "1st year" | "2nd year" | "3rd year" | "final year" | "graduate"
- "location_preference": "remote" | "<city>" | "any"
- "search_queries": array of 5 short, specific search queries combining keywords with opportunity words like "internship apply", "hackathon registration open", "scholarship 2026-27 last date", "fellowship 2027 apply"`;

  const response = await ai.models.generateContent({
    model: getModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    },
  });

  const parsed = safeParseJson<Partial<UnderstandResult>>(response.text, {});
  const validCategories = (parsed.categories || []).filter((c): c is OpportunityCategory =>
    ALL_CATEGORIES.includes(c as OpportunityCategory)
  );

  return {
    categories:
      params.selectedCategories.length > 0
        ? params.selectedCategories
        : validCategories.length > 0
        ? validCategories
        : ALL_CATEGORIES,
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 8) : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    level: parsed.level || "3rd year",
    location_preference: parsed.location_preference || "any",
    search_queries: Array.isArray(parsed.search_queries)
      ? parsed.search_queries.slice(0, 5)
      : [params.lookingFor],
  };
}

export async function triageSearchResults(params: {
  results: SearchResultItem[];
  keywords: string[];
  today: string;
}): Promise<TriageItem[]> {
  if (params.results.length === 0) return [];
  const ai = getClient();

  const compactResults = params.results.slice(0, 40).map((r, i) => ({
    index: i,
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date || null,
  }));

  const prompt = `Today's date is ${params.today}.
Keywords: ${params.keywords.join(", ")}

From the search results below, pick the 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page.
Reject listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.
Return a JSON array of objects: [{ "url": "...", "reason": "..." }]

Search results:
${JSON.stringify(compactResults)}`;

  const response = await ai.models.generateContent({
    model: getModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    },
  });

  const parsed = safeParseJson<TriageItem[]>(response.text, []);
  return Array.isArray(parsed)
    ? parsed.filter((item) => item && typeof item.url === "string").slice(0, 8)
    : [];
}

export async function extractOpportunitiesFromPage(params: {
  pageText: string;
  pageUrl: string;
  sourceName: string;
  today: string;
  keywords: string[];
  profile: string;
}): Promise<OpportunityItem[]> {
  const ai = getClient();
  const truncatedText = params.pageText.slice(0, 20_000);

  const prompt = `Today's date is ${params.today}.
Source: ${params.sourceName} (${params.pageUrl})
User keywords: ${params.keywords.join(", ")}
User profile: ${params.profile}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.today}).
Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array [].
NEVER invent or guess deadlines.
Return a JSON array, max 10 items:
[{
  "title": string,
  "organization": string,
  "type": "Internship" | "Hackathon" | "Competition" | "Scholarship" | "Fellowship" | "Open Source",
  "mode": "Online" | "In-person" | "Hybrid" | "Remote" | "Unknown",
  "location": string,
  "deadline_text": string,
  "deadline_iso": "YYYY-MM-DD" | null,
  "eligibility": string (one line),
  "stipend_or_prize": string | null,
  "link": string (the specific opportunity URL if present in the page, otherwise "${params.pageUrl}"),
  "evidence": string (short quote from the page showing the deadline or open status),
  "keyword_matches": string[] (which user keywords it matches),
  "fit_score": number (1-10, based on keywords, skills, level, location),
  "why_it_fits": string (one sentence written directly to the student)
}]

Page content:
${truncatedText}`;

  const response = await ai.models.generateContent({
    model: getModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    },
  });

  const parsed = safeParseJson<Array<Omit<OpportunityItem, "source_name">>>(
    response.text,
    []
  );
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((item) => item && item.title)
    .slice(0, 10)
    .map((item) => ({
      ...item,
      link: item.link || params.pageUrl,
      source_name: params.sourceName,
      keyword_matches: Array.isArray(item.keyword_matches)
        ? item.keyword_matches
        : [],
      fit_score:
        typeof item.fit_score === "number"
          ? Math.min(10, Math.max(1, Math.round(item.fit_score)))
          : 5,
    }));
}
