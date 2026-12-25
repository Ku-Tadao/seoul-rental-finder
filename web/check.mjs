// Checks the ranking code (src/lib/engine.ts) on a few hand-made listings: npm run check
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"

const saves = {}
globalThis.localStorage = { getItem: (k) => saves[k] ?? null, setItem: (k, v) => (saves[k] = v) }
const keys = (xs) => xs.map((x) => x.r.key).join()
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} should be ${b}`)

// The listings are read when the modules load, so each site gets a server of its own.
async function site(data, test) {
  globalThis.document = { getElementById: () => ({ textContent: JSON.stringify(data) }) }
  const vite = await createServer({ root: fileURLToPath(new URL(".", import.meta.url)), server: { middlewareMode: true, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } })
  try {
    const engine = await vite.ssrLoadModule("@/lib/engine")
    test(engine, (await vite.ssrLoadModule("@/lib/text")).fx, (change) => {
      const f = engine.defaults()
      return engine.compute({ ...f, ...change, s: { ...f.s, ...change.s }, c: { ...f.c, ...change.c } })
    })
  } finally {
    await vite.close()
  }
}

// Row arrays in the order of COLS in src/lib/data.ts, then SHORT_COLS. Prices in 만원, except the short-term ones in won.
const row = (key, r, extra = []) => {
  const o = { cat: 1, deal: 1, dep: 0, rent: 50, fee: 0, m2: 20, complex: "House " + key, reg: 0, floor: "5층", lh: 0, partial: 0, age: 0, feeEst: 0, beds: 1, subM: 100, lat: 37.5, lng: 127, ...r }
  return [key, o.cat, o.deal, o.dep, o.rent, o.fee, o.m2, o.complex, "동", o.reg, o.floor, "", 0, o.lh, "", o.partial, o.age, null, o.feeEst, 0, o.beds, o.subM, 0, 0, o.lat, o.lng, ...extra]
}
const base = { date: "2026.01.01", rate: 6, penalty: 10, regions: [{ key: "a", province: "서울", label: "강남구" }, { key: "b", province: "서울", label: "서초구" }, { key: "c", province: "부산", label: "해운대구" }], stations: ["강남역"], stationAt: [[37.5, 127]] }

const rows = [
  row("d:mid", { dep: 1000, fee: 10, age: 10 }), // 65 a month, 3.575 per m² with the age penalty
  row("d:best", { rent: 40, lat: 37.52 }), // 40, 2
  row("z:dear", { rent: 200, m2: 40, floor: "2층", lat: 37.51 }), // 200, 5
  row("d:old", { age: 31 }),
  row("d:ageless", { age: null }),
  row("d:shared", { partial: 1 }),
  row("d:lh", { lh: 1 }),
  ...[300, 320, 340].map((rent, i) => row("d:b" + i, { rent, reg: 1, complex: "Tower", lat: 37.7, m2: 10 })), // 30, 32, 34
  row("d:far", { rent: 330, reg: 2, lat: 35.1, m2: 10 }),
]
await site({ ...base, rows }, (engine, fx, run) => {
  const { SLIDERS, loadFilters, saveFilters, defaults, score, belowOf, ANY } = engine
  const A = { a: ["a"] }

  // Score: rent + fee + the deposit's yearly cost by the month, per m², plus the penalty per ten years.
  const x = run(A).out.find((x) => x.r.key === "d:mid")
  near(x.e, 65)
  near(x.v, 3.575)
  near(score(x.r, 12, 0).v, 70 / 20)

  // Medians: a district alone has its own middle listing, one with none borrows its neighbour's, and three listings beside a pricier district lean on that one.
  near(run(A).med[0].v, 3.575)
  near(run(A).med[1].v, 3.575)
  assert.ok(run({}).med[0].v > 3.575)
  assert.equal(belowOf(run(A).out[0]), 44)

  // Filters
  assert.equal(keys(run(A).out), "d:best,d:mid,z:dear")
  assert.equal(keys(run({ ...A, c: { unknownAge: true, partial: true, lh: true }, s: { maxAge: ANY } }).out).split(",").length, 7)
  assert.equal(keys(run({ ...A, s: { total: 70 } }).out), "d:best,d:mid")
  assert.equal(keys(run({ ...A, s: { deposit: 500 } }).out), "d:best,z:dear")
  assert.equal(keys(run({ ...A, s: { minA: 25 } }).out), "z:dear")
  assert.equal(keys(run({ ...A, c: { hideLow: true } }).out), "d:best,d:mid")
  assert.equal(keys(run({ ...A, c: { t_zigbang: false } }).out), "d:best,d:mid")
  assert.equal(keys(run({ q: " tower " }).out), "d:b0,d:b1,d:b2")

  // Sorting, and places: distance limits and orders by them. An unknown order falls back to best value.
  assert.equal(keys(run({ ...A, o: "a" }).out), "z:dear,d:best,d:mid")
  assert.equal(keys(run({ ...A, o: "d" }).out), "d:best,z:dear,d:mid")
  const p = [{ name: "Work", at: [37.5, 127] }]
  assert.equal(keys(run({ ...A, p, o: "p0" }).out), "d:mid,z:dear,d:best")
  assert.equal(keys(run({ ...A, p, s: { place0: 2 } }).out), "d:mid,z:dear")
  assert.equal(keys(run({ ...A, o: "p0" }).out), "d:best,d:mid,z:dear")

  // Saves: what was stored comes back; anything mangled is dropped and never stops the page.
  const load = (save) => ((saves["finder-filters-v2"] = typeof save === "string" ? save : JSON.stringify(save)), loadFilters())
  const f = { ...defaults(), a: ["b"], q: "x", p, u: "EUR", n: 1, s: { ...defaults().s, total: 100 } }
  saveFilters(f)
  assert.deepEqual(loadFilters(), f)
  for (const bad of ["{{", "null", "5", { q: 5 }, { a: ["gone"] }, { u: "toString" }, { n: "at" }, { w: 3 }, { p: [null, { at: true }, { at: ["a", "b"], name: "x" }] }, { s: { total: 71, nope: 1 } }]) assert.deepEqual(load(bad), defaults(), JSON.stringify(bad))
  assert.equal(load({ p: ["강남역"] }).p[0].at[0], 37.5)
  assert.ok(Object.values(SLIDERS).every((s) => s.steps.includes(s.def)))
})

// Short term: the long-stay discount comes off the rent only, and rooms with a longer minimum stay are left out.
const short = [row("m:1", {}, [100000, 10000, 20000, 1, [[2, 10], [4, 50]], 4.5, 3, "STUDIO"]), row("m:2", {}, [100000, 0, 0, 4, [], null, 0, "STUDIO"])]
await site({ ...base, site: "short", rows: short }, (engine, fx, run) => {
  fx.W = 2
  const { out } = run({})
  assert.equal(keys(out), "m:1")
  near(out[0].tot, 220000)
  near(out[0].v, 220000 / 14 / 1e4 / 20)
  fx.W = 4
  assert.equal(keys(run({ o: "e" }).out), "m:1,m:2")
})
console.log("The ranking checks pass.")
