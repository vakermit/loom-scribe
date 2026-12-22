/**
 * Looking things up for the adventure builder: Wikipedia, and a Fandom wiki the author names. Both run MediaWiki, whose
 * public API searches pages and gives back their opening. Only what the author ticks is shown to the model, a few
 * sentences of each, so a 12B model with 8K of context has room for it and for the story.
 *
 * Nothing here runs unless the author has turned lookups on in Settings: Loom Scribe is otherwise wholly offline.
 * Only en.wikipedia.org and *.fandom.com are ever asked, never an address taken from what the author typed.
 *
 * Real people are a case of their own. When Wikipedia's page for a name is a living person, or a band or other group
 * of them, the Fandom wiki is not asked about that name: Wikipedia's opening is public, plain facts, where a fan wiki
 * keeps birthdays, heights and gossip.
 */
import type { DraftSource } from "../shared/types.ts";
import { HttpError, newId, norm } from "./util.ts";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const AGENT = "LoomScribe (https://github.com/vakermit/loom-scribe)";
const WIKIPEDIA = "en.wikipedia.org";
/** About 150 words: what one page may add to what the model is told. */
export const MAX_SOURCE_TEXT = 900;
const PER_TERM = 3;
export const MAX_TERMS = 6;
const TIMEOUT_MS = 12_000;

/** Short descriptions Wikipedia gives a person or a group of people who are real. */
const REAL = /\b(boy band|girl group|band|singer|rapper|musician|idol|actor|actress|politician|footballer|athlete|youtuber|streamer|comedian|presenter|dancer|journalist|businessman|businesswoman|entrepreneur|duo|trio)\b/i;

/**
 * The Fandom wiki an author means, as a host name: "harrypotter", "harrypotter.fandom.com" and a link to one of its
 * pages all give "harrypotter.fandom.com". Anything that is not a Fandom wiki gives null.
 */
export function fandomHost(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^https?:\/\//, "").split(/[/?#]/)[0]!;
  if (s.endsWith(".fandom.com")) s = s.slice(0, -".fandom.com".length);
  if (s.startsWith("www.")) s = s.slice(4);
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(s) ? `${s}.fandom.com` : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…" };

/** Text from HTML: tags gone, entities read, spaces tidied. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\[\d+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cut to at most `max` characters at the end of a sentence where there is one. */
export function clipSentences(text: string, max = MAX_SOURCE_TEXT): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/**
 * What a Fandom page's opening says: its infobox as "Label: value" lines, then its first paragraphs. Notices about
 * spoilers and sources, which wikis put in tables above the text, are left out.
 */
export function readFandomPage(html: string): string {
  const clean = html.replace(/<sup[^>]*class="reference"[\s\S]*?<\/sup>/g, "").replace(/<table[\s\S]*?<\/table>/g, "");
  const facts = [...clean.matchAll(/<h3 class="pi-data-label[^"]*"[^>]*>([\s\S]*?)<\/h3>\s*<div class="pi-data-value[^"]*"[^>]*>([\s\S]*?)<\/div>/g)]
    .map(([, label, value]) => [plainText(label!), plainText(value!.replace(/<\/li>\s*<li[^>]*>|<br\s*\/?>/g, "; "))] as const)
    .filter(([label, value]) => label && value)
    .slice(0, 8)
    .map(([label, value]) => `${label}: ${clipSentences(value, 160)}`);
  const body = clean.replace(/<aside[\s\S]*?<\/aside>/g, "");
  const paragraphs = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => plainText(m[1]!)).filter((p) => p.length > 40);
  return [paragraphs.join("\n"), facts.join("\n")].filter(Boolean).join("\n");
}

async function getJson(fetcher: Fetch, url: string, signal?: AbortSignal): Promise<any> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetcher(url, { headers: { "user-agent": AGENT, "api-user-agent": AGENT, accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }).catch((err) => {
    if (signal?.aborted) throw err;
    throw new HttpError(502, `Could not reach ${new URL(url).host}. Is this computer online?`);
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(502, `${new URL(url).host} answered ${res.status}`);
  return res.json();
}

const api = (host: string, params: Record<string, string>) => `https://${host}/${host === WIKIPEDIA ? "w/" : ""}api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
const pageUrl = (host: string, title: string) => `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

export async function searchWikipedia(term: string, fetcher: Fetch, signal?: AbortSignal): Promise<DraftSource[]> {
  const data = await getJson(
    fetcher,
    api(WIKIPEDIA, {
      action: "query",
      generator: "search",
      gsrsearch: term,
      gsrlimit: String(PER_TERM),
      prop: "extracts|description|categories",
      exintro: "1",
      explaintext: "1",
      exlimit: "20",
      clcategories: "Category:Living people",
      redirects: "1",
    }),
    signal,
  );
  const pages: any[] = data?.query?.pages ?? [];
  return pages
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter((p) => typeof p.title === "string" && typeof p.extract === "string" && p.extract.trim())
    .map((p) => {
      const description = String(p.description ?? "");
      const real = (Array.isArray(p.categories) && p.categories.length > 0) || (REAL.test(description) && !/fictional/i.test(description));
      // A real person's page gives only its first paragraph: who they are, not their life.
      // Wikipedia leaves empty brackets where a pronunciation was: "Hogwarts School of Witchcraft and Wizardry ()".
      const extract = String(p.extract).replace(/ \(\s*[;,]?\s*\)/g, "");
      const text = real ? extract.split("\n")[0]! : extract;
      return source(term, "Wikipedia", p.title, pageUrl(WIKIPEDIA, p.title), description, clipSentences(text.trim()), real);
    });
}

export async function searchFandom(host: string, term: string, fetcher: Fetch, signal?: AbortSignal): Promise<DraftSource[]> {
  const found = await getJson(fetcher, api(host, { action: "query", list: "search", srsearch: term, srlimit: String(PER_TERM) }), signal);
  if (found === null) throw new HttpError(404, `There is no Fandom wiki at ${host}`);
  const titles: string[] = (found?.query?.search ?? []).map((s: any) => String(s.title ?? "")).filter(Boolean);
  const out: DraftSource[] = [];
  for (const title of titles) {
    const page = await getJson(fetcher, api(host, { action: "parse", page: title, prop: "text", section: "0", redirects: "1", disablelimitreport: "1" }), signal);
    const text = clipSentences(readFandomPage(String(page?.parse?.text ?? "")));
    if (text) out.push(source(term, host.replace(/\.fandom\.com$/, " wiki"), String(page?.parse?.title ?? title), pageUrl(host, title), "", text, false));
  }
  return out;
}

function source(term: string, site: string, title: string, url: string, description: string, text: string, real: boolean): DraftSource {
  return { id: newId(), term, site, title, url, description, text, real, use: false };
}

/**
 * Looks each name up. A page whose title is the name itself is ticked to start with; the author ticks and unticks the
 * rest. A name whose Wikipedia page is a real person is not looked up on the Fandom wiki.
 */
export async function lookUp(input: { terms: string[]; fandom?: string; fetch?: Fetch; signal?: AbortSignal }): Promise<{ sources: DraftSource[]; notes: string[] }> {
  const fetcher = input.fetch ?? fetch;
  const terms = [...new Map(input.terms.map((t) => [norm(t), t.trim().slice(0, 120)] as const).filter(([k]) => k)).values()].slice(0, MAX_TERMS);
  if (!terms.length) throw new HttpError(400, "Name something to look up");
  const host = input.fandom?.trim() ? fandomHost(input.fandom) : null;
  if (input.fandom?.trim() && !host) throw new HttpError(400, `"${input.fandom.trim()}" is not a Fandom wiki. Give its name, such as harrypotter, or a link to one of its pages.`);
  const sources: DraftSource[] = [];
  const notes: string[] = [];
  for (const term of terms) {
    const wiki = await searchWikipedia(term, fetcher, input.signal);
    const best = (list: DraftSource[]) => list.find((s) => norm(s.title) === norm(term) || norm(s.title).startsWith(`${norm(term)} `));
    const wikiBest = best(wiki);
    if (wikiBest) wikiBest.use = true;
    sources.push(...wiki);
    if (!host) continue;
    if ((wikiBest ?? wiki[0])?.real) {
      notes.push(`${term}: Wikipedia has them as real people, so only Wikipedia was used for them.`);
      continue;
    }
    const fan = await searchFandom(host, term, fetcher, input.signal);
    const fanBest = best(fan);
    if (fanBest) fanBest.use = true;
    sources.push(...fan);
  }
  // The same page found for two names is shown once.
  const seen = new Set<string>();
  return { sources: sources.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true))), notes };
}
