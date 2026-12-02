"use client";

import React, { useMemo, useState } from "react";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import type {
  OpportunityItem,
  OpportunityType,
  RadarStepId,
  SourceStatus,
  SSEEvent,
} from "@/lib/types";

const STEPS: { id: RadarStepId; label: string }[] = [
  { id: "understand", label: "Understanding you" },
  { id: "search", label: "Searching trusted sites" },
  { id: "fetch", label: "Reading pages" },
  { id: "match", label: "Matching" },
  { id: "done", label: "Done" },
];

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bangalore",
    profile:
      "B.Tech CSE, 3rd year, Pune. Skills: Python, PyTorch, NLP, scikit-learn, SQL. Interested in applied ML and LLM engineering.",
    categories: ["Internships", "Fellowships"] as OpportunityCategory[],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor:
      "Beginner-friendly hackathons or open-source programs in web development",
    profile:
      "B.E. IT, 2nd year, Mumbai. Skills: React, Next.js, TypeScript, Tailwind CSS, Node.js. Looking to build projects and win prizes.",
    categories: ["Hackathons", "Open Source"] as OpportunityCategory[],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor:
      "Merit or need-based scholarships and research fellowships for engineering students",
    profile:
      "B.Tech ECE, 2nd year, Delhi. CGPA 8.9, interested in embedded systems, robotics, and funded research programs.",
    categories: ["Scholarships", "Fellowships"] as OpportunityCategory[],
  },
];

const TYPE_BADGE_COLORS: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  Hackathon:
    "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
  Competition:
    "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  Scholarship:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  Fellowship:
    "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  "Open Source":
    "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
};

function isWithinDays(iso: string | null, days: number): boolean {
  if (!iso) return false;
  const target = new Date(iso + "T00:00:00");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diffDays = (target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= days;
}

export default function Home() {
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<
    OpportunityCategory[]
  >([]);

  const [isLoading, setIsLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState<RadarStepId | null>(null);
  const [completedSteps, setCompletedSteps] = useState<Set<RadarStepId>>(
    new Set()
  );
  const [keywords, setKeywords] = useState<string[]>([]);
  const [readingUrls, setReadingUrls] = useState<
    { url: string; label: string }[]
  >([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [sources, setSources] = useState<SourceStatus[]>(() =>
    TRUSTED_SOURCES.map((s) => ({
      ...s,
      status: "unused",
      opportunitiesCount: 0,
    }))
  );
  const [hasSearched, setHasSearched] = useState(false);

  // Filters
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const toggleCategory = (cat: OpportunityCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategories(ex.categories);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() || isLoading) return;

    setIsLoading(true);
    setHasSearched(true);
    setErrorMsg(null);
    setOpportunities([]);
    setKeywords([]);
    setReadingUrls([]);
    setCurrentStep("understand");
    setCompletedSteps(new Set());
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
      });

      if (!res.ok || !res.body) {
        setErrorMsg("Couldn't start Opportunity Radar. Please try again.");
        setIsLoading(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6)) as SSEEvent;
            if (event.type === "step") {
              setCurrentStep((prev) => {
                if (prev && prev !== event.step) {
                  setCompletedSteps((s) => new Set(s).add(prev));
                }
                return event.step;
              });
              if (event.step === "done") {
                setCompletedSteps(
                  new Set(["understand", "search", "fetch", "match", "done"])
                );
              }
            } else if (event.type === "keywords") {
              setKeywords(event.keywords);
            } else if (event.type === "reading") {
              setReadingUrls(event.urls);
            } else if (event.type === "result") {
              setOpportunities(event.opportunities);
              setSources(event.sources);
            } else if (event.type === "error") {
              setErrorMsg(event.message);
            }
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }
    } catch {
      setErrorMsg("Network error while connecting to Opportunity Radar.");
    } finally {
      setIsLoading(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];
    if (typeFilter !== "All") {
      list = list.filter((o) => o.type === typeFilter);
    }
    if (closingSoonOnly) {
      list = list.filter((o) => isWithinDays(o.deadline_iso, 7));
    }
    list.sort((a, b) => {
      if (sortBy === "deadline") {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso) return -1;
        if (b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      }
      if (b.fit_score !== a.fit_score) return b.fit_score - a.fit_score;
      if (a.deadline_iso && b.deadline_iso) {
        return a.deadline_iso.localeCompare(b.deadline_iso);
      }
      return 0;
    });
    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        {/* Hero */}
        <header className="mb-8 text-center">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800">
            <span className="h-2 w-2 rounded-full bg-indigo-500 animate-pulse" />
            Live Web Data
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Opportunity Radar
          </h1>
          <p className="mt-2 text-base text-slate-600 dark:text-slate-400">
            Live opportunities from 20 trusted sources, matched to you
          </p>
        </header>

        {/* Search Form */}
        <section className="mb-8 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
          <form onSubmit={handleSearch} className="space-y-5">
            <div>
              <label
                htmlFor="lookingFor"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                What are you looking for?
              </label>
              <input
                id="lookingFor"
                type="text"
                required
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                About you{" "}
                <span className="font-normal text-slate-400">
                  (course, year, college/city, skills, interests)
                </span>
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="e.g. B.Tech CSE 3rd year in Bangalore. Skills: Python, PyTorch, React. Interested in AI/ML and open source."
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {/* Category Chips */}
            <div>
              <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Categories (optional — leave empty for AI to decide)
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    selectedCategories.length === 0
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  }`}
                >
                  All
                </button>
                {ALL_CATEGORIES.map((cat) => {
                  const active = selectedCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Examples + Submit */}
            <div className="flex flex-col gap-4 border-t border-slate-100 pt-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Try:
                </span>
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => applyExample(ex)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-700"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={isLoading || !lookingFor.trim()}
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoading ? "Scanning..." : "Find opportunities"}
              </button>
            </div>
          </form>
        </section>

        {/* Error Banner */}
        {errorMsg && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Live Progress Tracker */}
        {(isLoading || currentStep) && (
          <section className="mb-8 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {STEPS.map((s, idx) => {
                const isDone = completedSteps.has(s.id);
                const isCurrent = currentStep === s.id && isLoading;
                return (
                  <div key={s.id} className="flex items-center gap-2">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                        isDone
                          ? "bg-emerald-500 text-white"
                          : isCurrent
                          ? "bg-indigo-600 text-white animate-pulse"
                          : "bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {isDone ? "✓" : idx + 1}
                    </span>
                    <span
                      className={`text-xs font-medium sm:text-sm ${
                        isDone || isCurrent
                          ? "text-slate-900 dark:text-slate-100"
                          : "text-slate-400 dark:text-slate-500"
                      }`}
                    >
                      {s.label}
                    </span>
                    {idx < STEPS.length - 1 && (
                      <span className="hidden text-slate-300 dark:text-slate-700 sm:inline">
                        →
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {keywords.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  AI understood:
                </span>
                {keywords.map((kw) => (
                  <span
                    key={kw}
                    className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}

            {readingUrls.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  Reading:
                </span>
                {readingUrls.slice(0, 14).map((item) => (
                  <span
                    key={item.url}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                  >
                    {item.label}
                  </span>
                ))}
                {readingUrls.length > 14 && (
                  <span className="text-[11px] text-slate-400">
                    +{readingUrls.length - 14} more
                  </span>
                )}
              </div>
            )}
          </section>
        )}

        {/* Results Section */}
        {hasSearched && !isLoading && (
          <section className="space-y-5">
            {/* Filters */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {(["All", ...ALL_CATEGORIES] as const).map((t) => {
                  const mapped =
                    t === "All" ? "All" : (t.replace(/s$/, "") as OpportunityType);
                  const active =
                    t === "All"
                      ? typeFilter === "All"
                      : typeFilter === mapped || typeFilter === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        setTypeFilter(
                          t === "All"
                            ? "All"
                            : t === "Open Source"
                            ? "Open Source"
                            : (t.replace(/s$/, "") as OpportunityType)
                        )
                      }
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        active
                          ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                          : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800"
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={closingSoonOnly}
                    onChange={(e) => setClosingSoonOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Closing soon (≤7d)
                </label>

                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as "fit" | "deadline")
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <option value="fit">Sort: Best match</option>
                  <option value="deadline">Sort: Deadline</option>
                </select>
              </div>
            </div>

            {/* Cards Grid or Empty State */}
            {filteredOpportunities.length === 0 ? (
              <div className="rounded-2xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
                <p className="text-base font-medium text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched your filters.
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Try broadening your keywords, selecting &quot;All&quot; categories, or
                  turning off &quot;Closing soon&quot;.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item, idx) => {
                  const urgent = isWithinDays(item.deadline_iso, 7);
                  const scoreColor =
                    item.fit_score >= 8
                      ? "bg-emerald-100 text-emerald-800 ring-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-800"
                      : item.fit_score >= 5
                      ? "bg-amber-100 text-amber-800 ring-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-800"
                      : "bg-slate-100 text-slate-700 ring-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700";

                  return (
                    <article
                      key={`${item.title}-${idx}`}
                      className="flex flex-col justify-between rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:shadow-md dark:bg-slate-900 dark:ring-slate-800"
                    >
                      <div>
                        <div className="mb-3 flex items-start justify-between gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              TYPE_BADGE_COLORS[item.type] ||
                              "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {item.type}
                          </span>
                          <span
                            title="Fit score"
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-1 ${scoreColor}`}
                          >
                            {item.fit_score}
                          </span>
                        </div>

                        <h3 className="text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                          {item.organization}
                        </p>

                        <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                          <p>
                            <span className="font-medium">Mode:</span>{" "}
                            {item.mode}
                            {item.location ? ` · ${item.location}` : ""}
                          </p>
                          <p>
                            <span className="font-medium">Deadline:</span>{" "}
                            {item.deadline_iso ? (
                              <span
                                className={
                                  urgent
                                    ? "font-semibold text-red-600 dark:text-red-400"
                                    : ""
                                }
                              >
                                {item.deadline_text || item.deadline_iso}
                              </span>
                            ) : (
                              <span className="text-slate-400">
                                Deadline not listed - check link
                              </span>
                            )}
                          </p>
                          {item.stipend_or_prize && (
                            <p>
                              <span className="font-medium">Reward:</span>{" "}
                              {item.stipend_or_prize}
                            </p>
                          )}
                          {item.eligibility && (
                            <p className="line-clamp-2">
                              <span className="font-medium">Eligibility:</span>{" "}
                              {item.eligibility}
                            </p>
                          )}
                        </div>

                        {item.why_it_fits && (
                          <p className="mt-3 text-xs italic text-slate-600 dark:text-slate-400">
                            &ldquo;{item.why_it_fits}&rdquo;
                          </p>
                        )}

                        {item.keyword_matches.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1">
                            {item.keyword_matches.slice(0, 4).map((kw) => (
                              <span
                                key={kw}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                        <span className="text-[11px] text-slate-400">
                          via {item.source_name}
                        </span>
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                        >
                          Apply / View ↗
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <section className="mt-10 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
          <button
            type="button"
            onClick={() => setSourcesOpen((o) => !o)}
            className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-slate-800 dark:text-slate-200"
          >
            <span>Trusted Sources ({sources.length})</span>
            <span className="text-xs text-slate-400">
              {sourcesOpen ? "Hide ▲" : "Show ▼"}
            </span>
          </button>

          {sourcesOpen && (
            <div className="grid gap-2 border-t border-slate-100 p-5 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-4">
              {sources.map((s) => {
                const dotColor =
                  s.status === "ok"
                    ? "bg-emerald-500"
                    : s.status === "thin"
                    ? "bg-amber-500"
                    : s.status === "failed"
                    ? "bg-red-500"
                    : "bg-slate-300 dark:bg-slate-700";

                return (
                  <div
                    key={s.name}
                    className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                        title={s.status}
                      />
                      <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                        {s.name}
                      </span>
                    </div>
                    <span className="ml-2 shrink-0 text-slate-400">
                      {s.opportunitiesCount}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
