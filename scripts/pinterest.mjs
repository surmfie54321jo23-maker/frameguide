// Pulls the newest pins from public Pinterest boards via Pinterest's own RSS feeds
// (https://www.pinterest.com/<user>/<board>.rss) and writes pinterest.json for the tool.
// Runs on GitHub Actions; no server or API key needed. Only public boards have feeds.
import { readFile, writeFile } from 'node:fs/promises';

const MAX_PINS = 500; // per board, newest first; older pins are kept between runs
const TEST = process.env.TEST_URL; // dry run for one link: prints what it finds, writes nothing
const list = TEST ? [TEST] : (await readFile('pinterest-boards.txt', 'utf8').catch(() => ''))
  .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
const prev = JSON.parse(await readFile('pinterest.json', 'utf8').catch(() => '{"boards":[]}'));

const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ''; };

function feedUrl(raw) {
  const u = new URL(raw.replace(/^(?!https?:)/, 'https://'));
  if (!/(^|\.)pinterest\.[a-z.]+$/.test(u.hostname)) throw new Error('not a pinterest.com link');
  const parts = u.pathname.split('/').filter(Boolean);
  if (!parts.length) throw new Error('needs a profile or board link');
  return parts.length === 1 ? `https://www.pinterest.com/${parts[0]}/feed.rss` : `https://www.pinterest.com/${parts[0]}/${parts[1]}.rss`;
}

const boards = [];
for (const raw of list) {
  const old = prev.boards?.find(b => b.source === raw);
  try {
    const url = feedUrl(raw);
    const res = await fetch(url, { headers: { 'User-Agent': 'FrameGuide board sync (personal RSS reader)' } });
    if (!res.ok) throw new Error(`feed answered ${res.status} (is the board public?)`);
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
      const body = m[1], link = tag(body, 'link'), desc = tag(body, 'description');
      const img = (desc.match(/<img[^>]+src="([^"]+)"/) || [])[1];
      if (!img) return null;
      const id = (link.match(/\/pin\/(\d+)/) || [])[1] || img;
      return { id, link, title: decode(tag(body, 'title')).slice(0, 140), note: decode(desc).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300), img: img.replace(/\/(\d+x|originals)\//, '/736x/'), thumb: img.replace(/\/(\d+x|originals)\//, '/236x/'), date: tag(body, 'pubDate') };
    }).filter(Boolean);
    const seen = new Set(items.map(p => p.id));
    const pins = [...items, ...(old?.pins || []).filter(p => !seen.has(p.id))].slice(0, MAX_PINS);
    boards.push({ source: raw, name: tag(xml.split('<item>')[0], 'title') || raw, url: raw, pins, ok: true });
    console.log(`${raw}: ${items.length} in feed, ${pins.length} kept`);
    if (TEST) console.log(JSON.stringify(items.slice(0, 2), null, 1));
  } catch (e) {
    console.log(`${raw}: ${e.message}`);
    boards.push({ ...(old || { source: raw, name: raw, url: raw, pins: [] }), ok: false, error: e.message });
  }
}
if (!TEST) await writeFile('pinterest.json', JSON.stringify({ updated: new Date().toISOString(), boards }, null, 1) + '\n');
