// Scrapes https://afs-foiling.com/marketplace and writes docs/feed.xml (RSS 2.0).
// pubDate = the time a listing was first seen (the site shows no listing dates),
// persisted in data/seen.json so it stays stable between runs.

import { load } from 'cheerio';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://afs-foiling.com';
// Each market is a separate view of the marketplace (?marche=us for United States).
const SOURCES = [
  { name: 'Europe', url: `${BASE}/marketplace` },
  { name: 'United States', url: `${BASE}/marketplace?marche=us` },
];

const OUT_FILE = 'docs/feed.xml';
const STATE_FILE = 'data/seen.json';

// Where the feed will live (used for <atom:link rel="self">).
const [owner, repo] = (process.env.GITHUB_REPOSITORY || 'OWNER/REPO').split('/');
const FEED_URL = process.env.FEED_URL || `https://${owner}.github.io/${repo}/feed.xml`;

const UA =
  'Mozilla/5.0 (compatible; afs-marketplace-rss/1.0; +https://github.com/' + `${owner}/${repo})`;

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const esc = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

async function fetchHtml(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

// Next.js serves images as /_next/image?url=<encoded original>&w=..; unwrap to the original.
function resolveImage(src) {
  if (!src) return null;
  try {
    const u = new URL(src, BASE);
    if (u.pathname === '/_next/image' && u.searchParams.get('url')) {
      return new URL(u.searchParams.get('url'), BASE).href;
    }
    return u.href;
  } catch {
    return null;
  }
}

const mimeFor = (url) => {
  const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
  return { png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' }[ext] || 'image/jpeg';
};

export function parseListings(html, market) {
  const $ = load(html);
  const items = [];

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    // Listing links look like /marketplace/<id>
    if (!/^(https:\/\/afs-foiling\.com)?\/marketplace\/[^/?#]+\/?$/.test(href)) return;

    const link = new URL(href, BASE).href;
    const text = clean($(el).text());
    if (!text) return;

    const img = resolveImage($(el).find('img').first().attr('src'));
    const heading = clean($(el).find('h1,h2,h3,h4,h5,[class*="title" i]').first().text());
    const imgAlt = clean($(el).find('img').first().attr('alt'));

    const badge = /\bAFS Private\b/i.test(text) ? 'AFS Private' : /\bAFS\b/.test(text) ? 'AFS' : '';
    const priceMatch = text.match(/(?:[$€£]\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£]|EUR|USD|GBP))/);
    const price = priceMatch ? priceMatch[0] : '';

    // Location: text between the price and the trailing "Buy" button label.
    let location = '';
    if (priceMatch) {
      location = clean(text.slice(text.indexOf(priceMatch[0]) + priceMatch[0].length).replace(/\bBuy\b\s*$/i, ''));
    }

    // Title: heading > image alt > text before the badge.
    let title = heading || imgAlt;
    if (!title) {
      const cut = text.search(/\bAFS( Private)?\b/);
      title = clean(cut > 0 ? text.slice(0, cut) : text.slice(0, 80));
    }

    items.push({ link, title, price, badge, location, market, image: img, raw: text });
  });

  return items;
}

async function loadState() {
  try {
    return JSON.parse(await readFile(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function buildRss(items) {
  const lastBuild = items.length ? items[0].firstSeen : new Date().toISOString();
  const rows = items.map((it) => {
    const titleParts = [it.title, it.price && `– ${it.price}`, it.badge && `[${it.badge}]`].filter(Boolean);
    const descHtml =
      (it.image ? `<p><img src="${esc(it.image)}" alt="${esc(it.title)}" width="400"/></p>` : '') +
      `<p><strong>${esc(it.title)}</strong></p><ul>` +
      (it.price ? `<li>Price: ${esc(it.price)}</li>` : '') +
      (it.badge ? `<li>Seller: ${esc(it.badge)}</li>` : '') +
      (it.location ? `<li>Location: ${esc(it.location)}</li>` : '') +
      `<li>Market: ${esc(it.market)}</li></ul>`;

    return `    <item>
      <title>${esc(titleParts.join(' '))}</title>
      <link>${esc(it.link)}</link>
      <guid isPermaLink="true">${esc(it.link)}</guid>
      <pubDate>${new Date(it.firstSeen).toUTCString()}</pubDate>
      ${it.badge ? `<category>${esc(it.badge)}</category>` : ''}
      <description><![CDATA[${descHtml}]]></description>
      ${it.image ? `<enclosure url="${esc(it.image)}" length="0" type="${mimeFor(it.image)}"/>` : ''}
    </item>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>AFS Marketplace – Used Wing Foil Gear</title>
    <link>${BASE}/marketplace</link>
    <description>New second-hand listings on the AFS Foiling marketplace (unofficial feed).</description>
    <language>en</language>
    <lastBuildDate>${new Date(lastBuild).toUTCString()}</lastBuildDate>
    <atom:link href="${esc(FEED_URL)}" rel="self" type="application/rss+xml"/>
${rows.join('\n')}
  </channel>
</rss>
`;
}

async function main() {
  const byLink = new Map();

  for (const src of SOURCES) {
    try {
      const html = await fetchHtml(src.url);
      const found = parseListings(html, src.name);
      console.log(`${src.name}: ${found.length} listing(s)`);
      for (const it of found) if (!byLink.has(it.link)) byLink.set(it.link, it);
    } catch (err) {
      console.error(`Failed to fetch ${src.name}: ${err.message}`);
    }
  }

  const state = await loadState();
  const now = new Date().toISOString();
  const listings = [...byLink.values()];

  // Safety: never overwrite a good feed with an empty one if scraping broke.
  // (Genuinely empty marketplace? Delete docs/feed.xml and re-run to force.)
  if (listings.length === 0) {
    const hadFeed = await readFile(OUT_FILE, 'utf8').then(
      () => true,
      () => false,
    );
    if (hadFeed) {
      console.error('No listings parsed – keeping existing feed. Has the site markup changed?');
      process.exit(1);
    }
  }

  for (const it of listings) {
    state[it.link] ??= { firstSeen: now };
    it.firstSeen = state[it.link].firstSeen;
  }
  // Drop state for listings that are gone (sold / removed).
  for (const link of Object.keys(state)) if (!byLink.has(link)) delete state[link];

  listings.sort((a, b) => new Date(b.firstSeen) - new Date(a.firstSeen));

  await mkdir(path.dirname(OUT_FILE), { recursive: true });
  await mkdir(path.dirname(STATE_FILE), { recursive: true });
  await writeFile(OUT_FILE, buildRss(listings));
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  console.log(`Wrote ${OUT_FILE} with ${listings.length} item(s)`);
}

// Run only when executed directly (not when imported for testing).
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
