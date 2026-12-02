import type { OpportunityCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface OpportunityItem {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
}

export type SourceStatusState = "ok" | "thin" | "failed" | "unused";

export interface SourceStatus {
  name: string;
  url: string;
  domain: string;
  category: OpportunityCategory;
  jsHeavy?: boolean;
  status: SourceStatusState;
  opportunitiesCount: number;
  chars?: number;
}

export interface UnderstandResult {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface SearchResultItem {
  position?: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TriageItem {
  url: string;
  reason: string;
}

export type RadarStepId =
  | "understand"
  | "search"
  | "fetch"
  | "match"
  | "done";

export type SSEEvent =
  | { type: "step"; step: RadarStepId; message: string }
  | { type: "keywords"; keywords: string[]; categories: OpportunityCategory[] }
  | { type: "reading"; urls: { url: string; label: string }[] }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceStatus[];
      stats: {
        totalExtracted: number;
        droppedExpired: number;
        totalReturned: number;
      };
    }
  | { type: "error"; message: string };
