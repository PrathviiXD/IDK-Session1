import fs from "node:fs";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFish } from "../lib/tinyfish";

function loadEnvLocal() {
  if (process.env.TINYFISH_API_KEY) return;
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvLocal();
  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`);

  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const pages = await fetchTinyFish(urls);

  const rows = TRUSTED_SOURCES.map((source, idx) => {
    const page = pages[idx];
    const chars = page?.text?.length ?? 0;
    const status = !page?.ok
      ? "FAILED"
      : chars >= 500
      ? "OK"
      : "THIN";
    const preview = (page?.text || page?.error || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);

    return {
      Name: source.name,
      Status: status,
      Chars: chars,
      Preview: preview,
    };
  });

  console.table(rows);
}

main().catch((err) => {
  console.error("Test script failed:", err);
  process.exit(1);
});
