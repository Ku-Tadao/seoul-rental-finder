#!/usr/bin/env node
// Builds both tabs in _site from the local web/ build and the live site's data, so the design can be worked on without any scraped data.
//   npm --prefix web run build && node preview.js   then serve _site. Re-run after rebuilding web/; shards are downloaded again only once the live site has a newer publish.
const fs = require('fs');
const { page } = require('./dabang_build_finder.js');
const LIVE = 'https://ku-tadao.github.io/seoul-rental-finder/';
const get = async path => { const r = await fetch(LIVE + path); if (!r.ok) throw new Error(`HTTP ${r.status} ${path}`); return r; };
(async () => {
  const names = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
  for (const [dir, up] of [['', './'], ['short/', '../']]) {
    const live = await get(dir + '?v=' + Date.now()), published = new Date(live.headers.get('last-modified'));
    const data = JSON.parse((await live.text()).match(/<script[^>]*id="data"[^>]*>([\s\S]*?)<\/script>/)[1]);
    fs.mkdirSync(`_site/${dir}data/d`, { recursive: true });
    for (let i = 0; i < names.length; i += 16) await Promise.all(names.slice(i, i + 16).map(async n => {
      const path = `${dir}data/d/${n}.json`, f = '_site/' + path;
      if (!fs.existsSync(f) || fs.statSync(f).mtime < published) fs.writeFileSync(f, await (await get(path)).text());
    }));
    fs.writeFileSync(`_site/${dir}index.html`, page(data, up));
    console.log(`_site/${dir} ready, ${data.rows.length} listings`);
  }
})();
