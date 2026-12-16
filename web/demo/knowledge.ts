import { blake2b } from "@noble/hashes/blake2.js";
import type { Article } from "../app/data";

type Guide = Article & { keywords: string; embedding: number[] };
declare const __SEED__: {
  schema: string[];
  articles: Guide[];
  products: string[];
  stop: string[];
  suggestions: string[];
  orders: [string, string, string, string, number, number | null][];
  times: string[];
};
export const seed = __SEED__;
const stop = new Set(seed.stop);
const isProduct = (a: Guide) => seed.products.includes(a.slug);

function words(text: string) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => !stop.has(word))
    .map((word) => word.replace(/s$/, ""));
}

// Use the same BLAKE2b buckets, lexical guard and normalized ranking as
// CatalogEmbeddings. The document vectors come directly from the Python build.
function embed(tokens: string[]) {
  const counts = new Map<string, number>();
  for (const word of tokens) counts.set(word, (counts.get(word) ?? 0) + 1);
  const vector = new Float64Array(seed.articles[0].embedding.length);
  const encoder = new TextEncoder();
  for (const [word, count] of counts) {
    const hash = blake2b(encoder.encode(word), { dkLen: 4 });
    vector[
      new DataView(hash.buffer, hash.byteOffset).getUint32(0, true) %
        vector.length
    ] += Math.sqrt(count);
  }
  const size = Math.hypot(...vector) || 1;
  return vector.map((value) => value / size);
}

export function retrieve(query: string, product?: string | null) {
  const tokens = words(query),
    terms = new Set(tokens),
    vector = embed(tokens);
  const matches = (s: string) => words(s).some((word) => terms.has(word));
  const ranked = seed.articles
    .map((article) => ({
      article,
      exact: new Set(words(article.keywords).filter((w) => terms.has(w))).size,
      score: article.embedding.reduce((sum, v, i) => sum + v * vector[i], 0),
    }))
    .filter((r) => r.exact)
    .sort((a, b) => b.exact - a.exact || b.score - a.score)
    .map((r) => r.article);
  const policy = ranked.find((a) => !isProduct(a));
  const products = ranked.filter(isProduct);
  if (
    policy &&
    (policy.slug !== "care" ||
      !(products.length || product) ||
      terms.has("charging"))
  )
    return [policy];
  if (products.length) return products.slice(0, 3);
  if (
    product &&
    matches(
      "price cost battery playback color colour hours range sound features available waterproof specification how much buy",
    )
  )
    return seed.articles.filter((a) => a.slug === product);
  if (
    matches(
      "catalog catalogue products sell prices recommend compare range options devices cheapest budget affordable",
    )
  )
    return seed.articles
      .filter(isProduct)
      .sort((a, b) => a.slug.localeCompare(b.slug));
  return [];
}
