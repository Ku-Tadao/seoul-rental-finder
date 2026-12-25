import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { ChevronDownIcon, MoonIcon, StarIcon, SunIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Detail } from "@/components/Detail"
import { Sheet, type SecProps } from "@/components/Filters"
import { Help } from "@/components/Help"
import { SavedHead, type SavedItem } from "@/components/Saved"
import { Atlas } from "@/components/Atlas"
import type { AtlasProps } from "@/components/AtlasParts"
import { FavsCtx } from "@/components/shared"
import { useMedia } from "@/hooks/use-media"
import { BY_KEY, DATA, ROWS } from "@/lib/data"
import { compute, loadFilters, saveFilters, score, sortOf, sortOptions, type Filters, type SecKey } from "@/lib/engine"
import { SHARED, loadFavs, loadShard, mine, saveFavs, snapshot, type Detail as D, type Favs } from "@/lib/favs"
import { RANK_HELP, UNITS, fx, koDate } from "@/lib/text"

const PAGE = 60
const isListing = () => /^#[dzm]:/.test(location.hash)
const clearHash = () => history.replaceState(null, "", location.pathname + location.search)
// The listing the link points at. One that has left the data, or a mangled link, is dropped from the address so Back doesn't return to it.
const listingKey = () => {
  if (!isListing()) return null
  const k = location.hash.slice(1).replace(/%3A/i, ":")
  if (BY_KEY.has(k)) return k
  clearHash()
  return null
}

// Other currencies use the day's rate, fetched the first time one is picked. No retry: reload to try again.
type Rates = { rates: Record<string, number> | null; note: string | null }
let ratesLoading: Promise<Rates> | null = null
const loadRates = () =>
  (ratesLoading ??= fetch("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/krw.min.json")
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status))
      return res.json()
    })
    .then((j) => ({ rates: j.krw, note: `Converted at the rate of ${koDate(j.date.replace(/-/g, "."))}. Listings are priced in won, so other currencies are approximate.` }))
    .catch(() => ({ rates: null, note: "Couldn't load exchange rates, so prices stay in won. Reload the page to try again." })))

const FOOT =
  DATA.foot ??
  `${ROWS.length.toLocaleString("en-US")} apartment and officetel rentals in Seoul and nearby cities, from Dabang and Zigbang. Usable size is the exclusive area (전용면적) from the listing, and age comes from the building's approval date. Zigbang publishes no maintenance figure for apartments, so those fees and any others missing are estimated from the median per m² of the same type in the same district. Distances are straight lines, not walking routes. Single rooms are detected from listing text and room counts, so some will slip through: if a price looks too good for the size, read the listing. Agent details aren't shown here, so use the link in a listing to contact them. Listings are a snapshot and may already be gone.`

type View = "list" | "saved"

export function App() {
  const [f, setF] = useState<Filters>(loadFilters)
  const [rates, setRates] = useState<Rates>({ rates: null, note: null })
  const [favs, setFavs] = useState<Favs>(loadFavs)
  const [view, setViewState] = useState<View>(SHARED ? "saved" : "list")
  const [hashKey, setHashKey] = useState(listingKey)
  const [sheet, setSheet] = useState<SecKey | null>(null)
  const [picking, setPicking] = useState(false)
  const [placeQ, setPlaceQ] = useState("")
  const [shown, setShown] = useState(PAGE)
  // How many history entries up from the list the open listing is, kept in history.state. NaN: the page was opened on a listing, so there's no list to go back to.
  const depth = useRef<number>(isListing() ? (history.state?.depth ?? NaN) : 0)
  const sentinel = useRef<HTMLDivElement>(null)
  const wide = useMedia("(min-width: 900px)")
  // The formatting context every component reads; set before any child renders.
  Object.assign(fx, { cur: f.u, rates: rates.rates, W: f.w, U: UNITS[f.n], rate: f.s.rate, penalty: f.s.penalty, places: f.p })

  // Ranking every listing takes a while, so the controls answer first and the results follow. New rates count as new results: they redraw every price in the list and on the map.
  const late = useDeferredValue(f)
  const { out: results, med } = useMemo(() => compute(late), [late, rates]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => saveFilters(f), [f])
  useEffect(() => setShown(PAGE), [results])
  useEffect(() => {
    if (f.u !== "KRW") loadRates().then(setRates)
  }, [f.u])
  useEffect(() => {
    if (wide) setSheet(null)
  }, [wide])

  const set = useCallback((fn: (f: Filters) => Filters) => setF(fn), [])
  const setView = (v: View) => {
    setViewState(v)
    setPicking(false)
    scrollTo(0, 0)
  }

  // A listing is a real URL (#d:id), so Back closes it and it can be linked.
  useEffect(() => {
    // Opened on a listing: mark the entry, or coming Back to it later would count it as opened from the list.
    if (isListing() && history.state?.depth === undefined) history.replaceState({ depth: NaN }, "")
    const on = () => {
      const k = listingKey()
      if (k && history.state?.depth === undefined) history.replaceState({ depth: depth.current + 1 }, "")
      depth.current = k ? history.state.depth : 0
      setHashKey(k)
    }
    // Not hashchange: Back skips that event when ?m= differs too, and opening a listing moves the map.
    addEventListener("popstate", on)
    return () => removeEventListener("popstate", on)
  }, [])
  const detailRow = hashKey ? (BY_KEY.get(hashKey) ?? null) : null
  const closeDetail = () => {
    setHashKey(null)
    if (!isListing()) return
    if (depth.current) history.go(-depth.current)
    else clearHash()
    depth.current = 0
  }

  // Saved listings.
  const favApi = useMemo(
    () => ({
      has: (k: string) => favs.has(k),
      toggle: (k: string) => {
        const next = new Map(favs)
        if (next.has(k)) next.delete(k)
        else {
          const r = BY_KEY.get(k)
          if (!r) return
          next.set(k, snapshot(r))
          loadShard(k)
            .then((d) => d?.addr && onLoaded(k, d))
            .catch(() => {})
        }
        saveFavs(next)
        setFavs(next)
      },
    }),
    [favs]
  )
  const onLoaded = (k: string, d: D) =>
    setFavs((fv) => {
      if (!fv.has(k) || !d.addr || fv.get(k)!.addr === d.addr) return fv
      const next = new Map(fv).set(k, { ...fv.get(k)!, addr: d.addr })
      saveFavs(next)
      return next
    })
  const myKeys = [...favs.keys()].filter(mine)
  const savedItems: SavedItem[] = myKeys
    .map((k) => {
      const r = BY_KEY.get(k),
        s = favs.get(k)!
      return { x: score(r ?? s, f.s.rate, f.s.penalty, med), gone: !r, addr: s.addr }
    })
    .sort((a, b) => +a.gone - +b.gone || a.x.v - b.x.v)

  // The list grows 60 at a time as you scroll.
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((es) => es[0].isIntersecting && setShown((n) => n + PAGE), { rootMargin: "1200px" })
    io.observe(el)
    return () => io.disconnect()
  }, [view, wide])

  const startPick = () => {
    setSheet(null)
    setViewState("list")
    setPicking(true)
  }
  const onPick = (at: [number, number]) => {
    setPicking(false)
    const n = f.p.length
    if (n >= 2) return
    setF((f) => ({ ...f, p: [...f.p, { name: placeQ.trim().split(",")[0] || "Pinned place", at }], s: { ...f.s, ["place" + n]: Infinity }, o: f.o === "v" ? "w" + n : f.o }))
    setPlaceQ("")
  }

  const curNote = f.u === "KRW" ? "Prices are in won, as listed." : (rates.note ?? "Loading exchange rates…")
  const secProps: SecProps = { f, set, curNote, placeQ, setPlaceQ, onPick: startPick }
  const n = results.length
  const countText = `${n.toLocaleString("en-US")} listing${n === 1 ? "" : "s"}, updated ${DATA.date}`
  const sort = sortOf(f)
  const opts = sortOptions(f.p)
  const tabs = !!(DATA.site || DATA.short) // no short-term data yet, so no page to switch to

  const sortCtl = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="xl" className="min-w-0 px-0.5 font-semibold hover:bg-transparent" aria-label="Sort listings" />}>
          <span className="truncate">{opts.find(([v]) => v === sort)?.[1]}</span>
          <ChevronDownIcon data-icon="inline-end" className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuRadioGroup value={sort} onValueChange={(o: string) => setF((f) => ({ ...f, o }))}>
            {opts.map(([v, l]) => (
              <DropdownMenuRadioItem key={v} value={v} className="min-h-11">
                {l}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Help text={RANK_HELP} label="How the ranking works" className="h-11 w-8 justify-center pointer-coarse:w-11" />
    </>
  )
  const tabsEl = tabs && (
    <nav aria-label="Rental length" className="order-3 flex flex-1 basis-[calc(100%-56px)] rounded-full bg-secondary p-1 lg:order-none lg:flex-none lg:basis-auto">
            {(["long", "short"] as const).map((t) => {
              const here = t === (DATA.site ?? "long")
              return (
                <a
                  key={t}
                  href={here ? "./" : DATA.site ? "../" : t + "/"} // relative, so it works under a GitHub Pages project path
                  aria-current={here ? "page" : undefined}
                  className="relative flex h-9.5 flex-1 items-center justify-center rounded-full px-5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-all duration-300 before:absolute before:inset-x-0 before:-inset-y-1 hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-card"
                >
                  {t === "long" ? "Long term" : "Short term"}
                </a>
              )
            })}
          </nav>
  )
  const savedBtn = (
          <Button variant={view === "saved" ? "default" : "outline"} size="xl" className="rounded-full" aria-pressed={view === "saved"} onClick={() => setView(view === "saved" ? "list" : "saved")}>
            <StarIcon data-icon="inline-start" className="fill-current" />
            Saved {myKeys.length}
          </Button>
  )
  const savedHead = <SavedHead items={savedItems} keys={[...favs.keys()]} />
  const atlas: AtlasProps = { f, wide, view, results, med, n, shown, sentinelEl: <div ref={sentinel} />, countText, sortCtl, tabsEl, themeEl: <ThemeButton />, savedBtn, savedHead, savedItems, detail: { r: detailRow, med, onClose: closeDetail, onLoaded }, secProps, setSheet, picking, onPick, foot: FOOT }

  return (
    <FavsCtx.Provider value={favApi}>
      <Atlas {...atlas} />
      {!wide && <Sheet {...secProps} sec={sheet} onClose={() => setSheet(null)} count={n} />}
      {/* On a wide screen Atlas shows the listing as a panel of its own, beside the map. */}
      {!wide && <Detail r={detailRow} med={med} onClose={closeDetail} onLoaded={onLoaded} />}
    </FavsCtx.Provider>
  )
}

// Light is the default; dark is saved as finder-theme and applied before paint by the script in index.html.
function ThemeButton() {
  const [light, setLight] = useState(() => document.documentElement.classList.contains("light"))
  const flip = () => {
    const next = !light
    document.documentElement.classList.toggle("light", next)
    try {
      localStorage.setItem("finder-theme", next ? "light" : "dark")
    } catch {
      /* private mode */
    }
    setLight(next)
  }
  return (
    <Button variant="outline" size="icon-xl" className="rounded-full" aria-label={light ? "Switch to dark mode" : "Switch to light mode"} title={light ? "Dark mode" : "Light mode"} onClick={flip}>
      {light ? <MoonIcon /> : <SunIcon />}
    </Button>
  )
}
