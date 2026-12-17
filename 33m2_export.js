#!/usr/bin/env node
// Every 33m2 listing (logged out): page through the rooms list, then fetch each room's detail with a few requests at once. Appends to 33m2_details.jsonl and skips rooms already there, so a blocked or interrupted run can resume.
const fs = require('fs');
const API = 'https://web.33m2.co.kr/v1/use-auth/rooms';
const OUT = '33m2_details.jsonl';
const WORKERS = 5;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      const j = await res.json();
      if (j.code === 'SCSS_001') return j.data;
      last = j.code;
    } catch (e) { last = e.message; }
    await sleep(2000 * (i + 1));
  }
  throw new Error(`${url}: ${last}`);
}

// The list stops at page 100 (10,000 rooms) for any query, so it's read a property type at a time, and a type that reaches the cap again a province at a time.
// ponytail: a property type 33m2 adds later is missed until it's added here (the API rejects unknown ones).
const TYPES = ['OFFICETEL', 'STUDIO', 'APARTMENT', 'DETACHED', 'VILLA', 'MIXED_USE', 'GOSIWON', 'SHARE_HOUSE'];

async function main() {
  const ids = new Map(); // rid -> its list row, which carries the current price
  const list = async query => { // true if it stopped at the cap
    for (let page = 1; ; page++) {
      const { rooms } = await get(`${API}?size=100&sortBy=RECOMMEND&${query}&page=${page}`);
      for (const r of rooms.content) ids.set(r.rid, r);
      if (rooms.last || rooms.content.length === 0) return page >= 100;
      await sleep(500);
    }
  };
  const capped = [];
  for (const t of TYPES) if (await list(`propertyTypes=${t}`)) capped.push(t);
  // Provinces as 33m2 names them, taken from the rooms already seen so a renamed one isn't missed.
  const states = [...new Set([...ids.values()].map(r => r.state).filter(Boolean))];
  for (const t of capped) for (const s of states)
    if (await list(`propertyTypes=${t}&keyword=${encodeURIComponent(s)}`)) console.error(`${t} in ${s} still stops at 10,000 rooms; split it further`);

  // Keep one whole line per room still listed: a run killed at its time limit can leave a torn last line, and removed rooms would pile up.
  // A room whose price or fee changed is fetched again.
  const have = new Map(), stale = new Map(); // stale: rid -> the fees its old line had
  if (fs.existsSync(OUT)) for (const l of fs.readFileSync(OUT, 'utf8').split('\n')) { try { const d = JSON.parse(l), r = ids.get(d.rid); if (r && r.usingFee === d.usingFee && r.mgmtFee === d.mgmtFee) have.set(d.rid, l); else if (r) stale.set(d.rid, d.usingFee + '+' + d.mgmtFee); } catch {} }
  fs.writeFileSync(OUT, [...have.values()].map(l => l + '\n').join(''));

  const todo = [...ids.keys()].filter(id => !have.has(id));
  console.error(`${ids.size} listings, ${todo.length} to fetch (${todo.filter(id => !stale.has(id)).length} new, ${todo.filter(id => stale.has(id)).length} with a changed price)`);
  for (const id of todo.filter(id => stale.has(id)).slice(0, 20)) console.error(`room ${id}: ${stale.get(id)} -> ${ids.get(id).usingFee}+${ids.get(id).mgmtFee}`);
  let failed = 0, n = 0, disagree = 0;
  const worker = async () => {
    while (todo.length) {
      const id = todo.shift();
      try {
        const d = await get(`${API}/${id}`), r = ids.get(id);
        fs.appendFileSync(OUT, JSON.stringify(d) + '\n');
        // A room's own page should now agree with the list. If it doesn't, the check above can't pass and the room is fetched again every run, so say so.
        if (d.rid !== id || d.usingFee !== r.usingFee || d.mgmtFee !== r.mgmtFee) { disagree++; console.error(`room ${id}: the list says ${r.usingFee}+${r.mgmtFee} (was ${stale.get(id) ?? 'new'}), its page says ${d.usingFee}+${d.mgmtFee} for room ${d.rid}`); }
        n++;
        if (n % 200 === 0) console.error(`${n} fetched`);
      } catch (e) {
        failed++;
        console.error(e.message);
      }
      await sleep(300);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  console.log(JSON.stringify({ listings: ids.size, fetched: n, failed, disagree }));
}

main().catch(e => { console.error(e.message); process.exit(1); });
