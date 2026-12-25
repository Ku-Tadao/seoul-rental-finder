// The Atlas layout's map: price pins that talk to the list beside it, your places, subway stations, and a position that survives a reload.
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"
import type * as Leaflet from "leaflet"
import { cn } from "cn"

import { DATA, S } from "@/lib/data"
import { belowOf, median, shade, type Place, type X } from "@/lib/engine"
import { coarse, loadLeaflet, mapMotion, osmTiles, still } from "@/lib/leaflet"
import { dist, money, nameText, photoUrl, stationName, walkText } from "@/lib/text"

export type Bounds = [south: number, west: number, north: number, east: number]
export type MapView3 = [lat: number, lng: number, zoom: number]
export type MapApi = {
  hot: (key: string | null) => void // ring a listing's pin, or the cluster it sits in
  view: () => MapView3 | null
  go: (v: MapView3) => void
  center: (at: [number, number]) => void // bring a building to the middle, zooming in only if the map is far out
}
// A building: every listing at one point. What's drawn for it depends on the zoom: its own pin, or a share of a cluster.
type Spot = { at: [number, number]; x: number; y: number; xs: X[]; n: number; below: number | null }
type Shown = Leaflet.Marker & { spots: Spot[] }
type Group = { px: number; py: number; n: number; spots: Spot[] } // px, py: where it's drawn, the centre of its n listings
type St = {
  L: typeof Leaflet
  map: Leaflet.Map
  pins: Leaflet.LayerGroup
  stations: Leaflet.LayerGroup
  places: Leaflet.LayerGroup
  spots: Spot[]
  groups: { z: number; list: Group[] } | null // the buildings as grouped for this zoom, until the results change
  byKey: Map<string, Spot>
  shown: Map<string, Shown> // what's on the map now, by id
  where: Map<Spot, Shown> // …and which of those each visible building is in
  hot: Element | null
  hotKey: string | null
  user: boolean // the move in progress was started by hand
  prog: boolean // …or by us
  fitted: boolean
  stash: MapView3 | null
}

const esc = (s: string) => s.replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[m]!)
const clusterSize = (n: number) => Math.round(28 + 10 * Math.log10(n))
const pinPrice = (x: X) => (S ? money(x.e) : x.r.deal ? money(x.r.rent) : money(x.r.dep))

// Where the map was: the link's ?m=lat,lng,zoom first, then this browser's last position.
const VIEW_KEY = "finder-atlas-map" + (S ? "-short" : "")
function startView(): MapView3 | null {
  const parse = (s: string | null) => {
    const v = (s ?? "").split(",").map(Number)
    return v.length === 3 && v.every(Number.isFinite) ? (v as MapView3) : null
  }
  try {
    return parse(new URLSearchParams(location.search).get("m")) ?? parse(localStorage.getItem(VIEW_KEY))
  } catch {
    return null
  }
}
function saveView(m: Leaflet.Map) {
  const c = m.getCenter(),
    v = `${c.lat.toFixed(5)},${c.lng.toFixed(5)},${m.getZoom()}`
  try {
    localStorage.setItem(VIEW_KEY, v)
  } catch {
    /* private mode */
  }
  const q = new URLSearchParams(location.search)
  q.set("m", v)
  try {
    history.replaceState(history.state, "", location.pathname + "?" + q.toString().replace(/%2C/g, ",") + location.hash)
  } catch {
    /* Safari allows 100 of these in 30 seconds */
  }
}

// One dot per station name; several lines share a station.
const STATIONS = [...new Map(DATA.stations.map((n, i) => [n, DATA.stationAt[i]] as const).filter(([, at]) => at)).entries()]

type Props = {
  ref?: Ref<MapApi>
  results: X[]
  sel: string[] // listings picked on the map
  seen: Set<string>
  places: Place[]
  radius: number[] // metres around each place; the walking-distance ring
  picking: boolean
  fitAll: boolean // frame every pin (the saved view) instead of remembering a position
  under: number // the share of the map's height hidden under the phone's list sheet
  onPick: (at: [number, number]) => void
  onPin: (xs: X[]) => void
  onHover: (keys: string[] | null) => void
  onBounds: (b: Bounds, byUser: boolean) => void
  onClear: () => void
  className?: string
}

export function AtlasMap({ ref, results, sel, seen, places, radius, picking, fitAll, under, onPick, onPin, onHover, onBounds, onClear, className }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const lf = useRef<St | null>(null)
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading")
  const now = useRef({ sel, seen, picking, fitAll, onPick, onPin, onHover, onBounds, onClear })
  useEffect(() => {
    now.current = { sel, seen, picking, fitAll, onPick, onPin, onHover, onBounds, onClear }
  })

  // A pin's look follows what the list knows: picked, already opened.
  const sync = (mk: Shown) => {
    const pin = mk.getElement()?.firstElementChild
    if (!pin || mk.spots.length > 1) return
    const { sel, seen } = now.current
    const xs = mk.spots[0].xs
    pin.classList.toggle("sel", xs.some((x) => sel.includes(x.r.key)))
    pin.classList.toggle("seen", xs.every((x) => seen.has(x.r.key)))
  }

  const ring = (m: St) => {
    m.hot?.classList.remove("hot")
    const spot = m.hotKey ? m.byKey.get(m.hotKey) : null
    const mk = spot && m.where.get(spot)
    const icon = mk?.getElement()
    m.hot = (mk && mk.spots.length === 1 ? icon?.firstElementChild : icon) ?? null
    m.hot?.classList.add("hot")
  }

  // Clusters are drawn at their listings' centre, not where they started, so some come out on top of each other. Those become one, until none touch.
  const spread = (list: Group[]) => {
    const half = ({ n, spots }: Group) => (spots.length > 1 ? clusterSize(n) / 2 + 3 : 0) // a pin is 80 × 28, standing on its point
    for (let before = Infinity; list.length < before; ) {
      before = list.length
      const grid = new Map<number, Group[]>(),
        out: Group[] = []
      for (const g of list) {
        const cx = Math.floor(g.px / 100),
          cy = Math.floor(g.py / 100),
          r = half(g)
        let hit: Group | undefined
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            hit ??= grid.get((cx + dx) * 2 ** 24 + cy + dy)?.find((o) => {
              const s = half(o)
              return (r || s) && Math.hypot((o.px - g.px) / ((r || 40) + (s || 40)), (o.py - (s ? 0 : 20) - g.py + (r ? 0 : 20)) / ((r || 14) + (s || 14))) < 1
            })
        if (hit) {
          const n = hit.n + g.n
          Object.assign(hit, { px: (hit.px * hit.n + g.px * g.n) / n, py: (hit.py * hit.n + g.py * g.n) / n, n, spots: hit.spots.concat(g.spots) })
          continue
        }
        const k = cx * 2 ** 24 + cy
        ;(grid.get(k) ?? grid.set(k, []).get(k)!).push(g)
        out.push(g)
      }
      list = out
    }
    return list
  }

  // Each building joins the nearest group already started within a pin's width of it, or starts its own: a group of one is a pin, a bigger one a cluster.
  // A grid finds the neighbours, so a pass over every building is a few milliseconds and there's no tree to build when the filters change.
  // Every building is grouped, not just those in view, and once per zoom level: that way moving the map can't change who is grouped with whom.
  const group = (m: St, z: number) => {
    const scale = 256 * 2 ** z,
      reach = z >= m.map.getMaxZoom() ? 0 : z >= 16 ? 52 : 64
    const grid = new Map<number, Group[]>(),
      list: Group[] = []
    for (const s of m.spots) {
      const px = s.x * scale,
        py = s.y * scale,
        g = { px, py, n: s.n, spots: [s] }
      if (reach) {
        const cx = Math.floor(px / reach),
          cy = Math.floor(py / reach)
        let near: Group | null = null,
          best = reach * reach
        for (let dx = -2; dx <= 2; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (const g of grid.get((cx + dx) * 2 ** 24 + cy + dy) ?? []) {
              const d = ((g.px - px) * 0.7) ** 2 + (g.py - py) ** 2 // pins are wider than they are tall
              if (d < best) [near, best] = [g, d]
            }
        if (near) {
          near.spots.push(s)
          continue
        }
        const k = cx * 2 ** 24 + cy
        ;(grid.get(k) ?? grid.set(k, []).get(k)!).push(g)
      }
      list.push(g)
    }
    if (reach)
      for (const g of list) {
        g.n = g.spots.reduce((t, s) => t + s.n, 0)
        g.px = (g.spots.reduce((t, s) => t + s.x * s.n, 0) * scale) / g.n
        g.py = (g.spots.reduce((t, s) => t + s.y * s.n, 0) * scale) / g.n
      }
    return { z, list: reach ? spread(list) : list }
  }

  // Draw what's in view, and only that, so the page never holds more than a few hundred markers. A marker's id says everything it shows,
  // so one that would come out the same stays on the map as it is; only the rest are added or removed.
  const draw = (m: St) => {
    const { L, map } = m,
      z = map.getZoom(),
      b = map.getPixelBounds(),
      pad = 96
    if (m.groups?.z !== z) m.groups = group(m, z)
    const next = new Map<string, Shown>()
    m.where.clear()
    for (const { px, py, n, spots } of m.groups.list) {
      if (px < b.min!.x - pad || px > b.max!.x + pad || py < b.min!.y - pad || py > b.max!.y + pad) continue
      let id: string, make: () => Leaflet.Marker, label: string, press: () => void
      if (spots.length === 1) {
        const best = spots[0].xs[0],
          r = best.r,
          html = `<span class="pin${best.m ? " " + shade(belowOf(best)) : ""}">${esc(pinPrice(best))}${n > 1 ? `<b>${n}</b>` : ""}</span>`
        id = r.key + html
        label = `${pinPrice(best)}, ${n > 1 ? n + " listings in " : ""}${nameText(r)}`
        press = () => now.current.onPin(mk!.spots[0].xs)
        make = () =>
          L.marker(spots[0].at, { icon: L.divIcon({ className: "pin-anchor", iconSize: [0, 0], html }), riseOnHover: true })
            .on("mouseover", () => now.current.onHover(mk!.spots[0].xs.map((x) => x.r.key)))
            .on("mouseout", () => now.current.onHover(null))
            // The photo shows when you point at the pin, so the map itself stays readable.
            .bindTooltip(
              () => {
                const p = mk!.spots[0].xs.find((x) => x.r.photo)?.r
                return `${p ? `<img src="${esc(photoUrl(p))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<div><b>${esc(pinPrice(best))}</b>${n > 1 ? ` · ${n} listings` : ` · ${Math.round(r.m2)} m²`}<br>${esc(nameText(r))}</div>`
              },
              { direction: "top", offset: [0, -32], opacity: 1, className: "pin-card" }
            )
      } else {
        // Sized by how many listings it holds, coloured by how its typical building compares with the median, and placed at their centre.
        const size = clusterSize(n),
          below = median(spots.map((s) => s.below).filter((v): v is number => v !== null)),
          x = Math.round(px),
          y = Math.round(py),
          at = map.unproject([x, y], z),
          className = "map-cluster" + (below !== null ? " " + shade(below) : "")
        id = [z, x, y, n, className].join()
        label = n.toLocaleString("en-US") + " listings here, zoom in"
        press = () => {
          m.user = true
          map.setView(at, z + 2, { animate: !still() })
        }
        make = () => L.marker(at, { icon: L.divIcon({ html: n.toLocaleString("en-US"), className, iconSize: [size, size] }) })
      }
      let mk = m.shown.get(id)
      const fresh = !mk
      mk ??= make() as Shown
      mk.spots = spots
      if (fresh) {
        mk.on("click", press)
        // Leaflet gives a marker the button role but no name, and presses nothing for Enter or Space.
        mk.on("keydown", (e) => {
          const { originalEvent: k } = e as unknown as Leaflet.LeafletKeyboardEvent
          if (k.key !== "Enter" && k.key !== " ") return
          k.preventDefault()
          press()
        })
        mk.addTo(m.pins).getElement()!.setAttribute("aria-label", label)
      }
      sync(mk)
      next.set(id, mk)
      for (const s of spots) m.where.set(s, mk)
    }
    const box = map.getContainer(),
      held = box.contains(document.activeElement)
    for (const [id, mk] of m.shown) if (!next.has(id)) m.pins.removeLayer(mk)
    if (held && !box.contains(document.activeElement)) box.focus({ preventScroll: true }) // the pressed cluster has split up; stay on the map
    m.shown = next
    ring(m)
  }

  useImperativeHandle(ref, () => {
    const move = (at: [number, number], zoom: number) => {
      const m = lf.current
      if (!m) return
      m.prog = true
      m.map.setView(at, zoom, { animate: !still() })
    }
    return {
      hot(key) {
        const m = lf.current
        if (!m) return
        m.hotKey = key
        ring(m)
      },
      view() {
        const m = lf.current?.map
        return m ? [m.getCenter().lat, m.getCenter().lng, m.getZoom()] : null
      },
      go: (v) => move([v[0], v[1]], v[2]),
      center: (at) => move(at, Math.max(lf.current?.map.getZoom() ?? 0, 15)),
    }
  }, [])

  useEffect(() => {
    let live = true,
      made: St | null = null,
      watch: ResizeObserver | null = null
    loadLeaflet().then(
      (L) => {
        if (!live || !el.current) return
        const start = startView()
        const map = L.map(el.current, { zoomControl: !coarse(), ...mapMotion() }).setView(start ? [start[0], start[1]] : [37.55, 126.99], start ? start[2] : 11)
        map.zoomControl?.setPosition("topright")
        osmTiles(L, map)
        Object.assign(map.createPane("stations").style, { zIndex: "450", pointerEvents: "none" })
        Object.assign(map.createPane("places").style, { zIndex: "640", pointerEvents: "none" })
        const st: St = { L, map, pins: L.layerGroup().addTo(map), stations: L.layerGroup().addTo(map), places: L.layerGroup().addTo(map), spots: [], groups: null, byKey: new Map(), shown: new Map(), where: new Map(), hot: null, hotKey: null, user: false, prog: false, fitted: !!start, stash: null }
        const stations = () => {
          st.stations.clearLayers()
          const z = map.getZoom()
          if (z < 13) return
          const b = map.getBounds().pad(0.1)
          for (const [n, at] of STATIONS)
            if (b.contains(at)) L.marker(at, { pane: "stations", interactive: false, keyboard: false, icon: L.divIcon({ className: "stn", iconSize: [0, 0], html: `<i></i>${z >= 15 ? `<span>${esc(stationName(n))}</span>` : ""}` }) }).addTo(st.stations)
        }
        const tell = () => {
          const b = map.getBounds()
          now.current.onBounds([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], st.user)
          st.user = st.prog = false
        }
        map.on("click", (e) => {
          if (now.current.picking) now.current.onPick([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)])
          else now.current.onClear()
        })
        map.on("dragstart", () => (st.user = true))
        map.on("zoomstart", () => {
          if (!st.prog) st.user = true
        })
        map.on("moveend", () => {
          draw(st)
          if (!now.current.fitAll) saveView(map)
          stations()
          tell()
        })
        watch = new ResizeObserver(() => map.invalidateSize({ debounceMoveend: true }))
        watch.observe(el.current)
        lf.current = made = st
        stations()
        tell()
        setState("ready")
      },
      () => live && setState("failed")
    )
    return () => {
      live = false
      watch?.disconnect()
      made?.map.off("moveend") // a resize may still have one on the way
      made?.map.remove()
      lf.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the saved view puts the map back where it was.
  useEffect(() => {
    const m = lf.current
    if (!m) return
    if (fitAll) m.stash ??= [m.map.getCenter().lat, m.map.getCenter().lng, m.map.getZoom()]
    else if (m.stash) {
      m.prog = true
      m.map.setView([m.stash[0], m.stash[1]], m.stash[2], { animate: false })
      m.stash = null
    }
  }, [fitAll, state])

  // New results: group them into buildings (every listing in one shares a point, and its pin shows the best value), then draw.
  useEffect(() => {
    const m = lf.current
    if (state !== "ready" || !m) return
    const at = new Map<string, X[]>()
    for (const x of results)
      if (x.r.lat != null && x.r.lng != null) {
        const k = x.r.lat + "," + x.r.lng
        ;(at.get(k) ?? at.set(k, []).get(k)!).push(x)
      }
    m.byKey.clear()
    m.spots = [...at.values()].map((xs) => {
      xs.sort((a, b) => a.v - b.v)
      const { lat, lng } = xs[0].r as { lat: number; lng: number },
        sin = Math.sin((lat * Math.PI) / 180)
      // Web Mercator, as a share of the world: times 256 × 2^zoom, it's the pixel Leaflet draws at.
      const spot: Spot = { at: [lat, lng], x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI), xs, n: xs.length, below: median(xs.filter((x) => x.m).map(belowOf)) }
      for (const x of xs) m.byKey.set(x.r.key, spot)
      return spot
    })
    m.spots.sort((a, b) => a.y - b.y || a.x - b.x) // grouping starts from the first, so a new sort order alone changes nothing on the map
    m.groups = null
    if (m.spots.length && (fitAll || !m.fitted)) {
      m.fitted = true
      m.prog = true
      // A listing with a mistyped position (one sits in Spain) would zoom the first view out to the whole world.
      const inKorea = m.spots.map((s) => s.at).filter(([lat, lng]) => lat > 33 && lat < 39 && lng > 124 && lng < 132)
      // Its moveend does the drawing; if the view was already there, none comes, so draw below as well.
      m.map.fitBounds(m.L.latLngBounds(inKorea.length ? inKorea : m.spots.map((s) => s.at)), { paddingTopLeft: [48, 48], paddingBottomRight: [48, 48 + m.map.getSize().y * under], maxZoom: 16, animate: false })
    }
    draw(m)
  }, [results, state, fitAll, under]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = lf.current
    if (state === "ready" && m) for (const mk of m.shown.values()) sync(mk)
  }, [sel, seen, state])

  // Your places, each with the distance you'd walk (or the limit you set) drawn around it.
  useEffect(() => {
    const m = lf.current
    if (state !== "ready" || !m) return
    m.places.clearLayers()
    places.forEach((p, i) => {
      const r = Number.isFinite(radius[i]) ? radius[i] : 1000
      m.L.circle(p.at, { radius: r, interactive: false, className: "place-ring" }).addTo(m.places)
      m.L.marker(p.at, { pane: "places", interactive: false, keyboard: false, icon: m.L.divIcon({ className: "place-anchor", iconSize: [0, 0], html: `<span class="place-pin">${esc(p.name)}<small>${esc(walkText(r) || dist(r))}</small></span>` }) }).addTo(m.places)
    })
  }, [places, radius.join(), state]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={cn("atlas-map relative isolate overflow-hidden bg-muted", picking && "cursor-crosshair", className)}>
      {state !== "ready" && <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-muted-foreground">{state === "failed" ? "Couldn't load the map. Check your connection and try again." : "Loading the map…"}</p>}
      <div ref={el} className="size-full" />
      {picking && <div className="absolute top-3 left-1/2 z-1000 -translate-x-1/2 rounded-full bg-card px-4 py-2 text-sm font-semibold whitespace-nowrap shadow-card-hover ring-1 ring-foreground/10">Tap the map where your place is</div>}
    </div>
  )
}
