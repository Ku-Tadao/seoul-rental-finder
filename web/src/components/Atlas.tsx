// Atlas: the list and the map are one tool. The list shows what the map shows, pins and rows point at each other, and a listing opens beside the map rather than over it.
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  type ReactNode,
  type RefObject,
} from "react"
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  useDragControls,
  useMotionValue,
} from "motion/react"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  TrainFrontIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  AtlasMap,
  type Bounds,
  type MapApi,
  type MapView3,
} from "@/components/AtlasMap"
import { DetailPanel } from "@/components/Detail"
import {
  FilterBar,
  Foot,
  Logo,
  NoMatch,
  Open,
  Price,
  clearAll,
  factsText,
  realText,
  type AtlasProps,
} from "@/components/AtlasParts"
import {
  DepSmall,
  distParts,
  FavButton,
  Photo,
  ValueBadge,
  termText,
} from "@/components/shared"
import { BY_KEY, S, type Row } from "@/lib/data"
import { badgeText, belowOf, score, totalText, type X } from "@/lib/engine"
import { loadShard } from "@/lib/favs"
import { still } from "@/lib/leaflet"
import {
  areaText,
  dist,
  floorText,
  fx,
  metres,
  money,
  nameText,
  priceText,
  pyeong,
  rateText,
  roomsText,
  sizeText,
  subText,
  typeText,
} from "@/lib/text"

const NONE: string[] = []
const SPRING = { type: "spring", stiffness: 420, damping: 40 } as const
const QUICK = { duration: 0.2, ease: "easeOut" } as const
const rowOf = (box: HTMLElement | null, key: string) =>
  box?.querySelector(`[data-key="${CSS.escape(key)}"]`)

// What Atlas remembers on this device: how wide the list is, whether it's folded away, and which listings you've opened.
const PREFS = "finder-atlas-v1"
const SEEN = "finder-seen-v1"
type Prefs = { w: number; closed: boolean }
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS)!)
    if (Number.isFinite(p.w)) return { w: p.w, closed: !!p.closed }
  } catch {
    /* none yet */
  }
  return { w: Math.round(Math.min(620, innerWidth * 0.45)), closed: false }
}
function loadSeen() {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(SEEN)!))
  } catch {
    return new Set<string>()
  }
}
const store = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* private mode */
  }
}

// ---------- A row ----------

// The row's photo, with arrows to look through the rest. The other photos come with the listing's details, fetched on the first press.
function RowPhoto({ r, gone }: { r: Row; gone?: boolean }) {
  const [imgs, setImgs] = useState<string[] | null>(null)
  const [i, setI] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const step = async (d: number) => {
    let list = imgs
    if (!list) {
      try {
        list = (await loadShard(r.key))?.imgs ?? []
      } catch {
        return // offline, say: the next press tries again
      }
      setImgs(list)
    }
    if (list.length) setI((n) => (n + d + list.length) % list.length)
  }
  // Once we know there's only one photo the arrows stay, switched off: a press there must not fall through and open the listing.
  const more = loaded && !gone,
    only = !!imgs && imgs.length < 2
  return (
    <div className="relative overflow-hidden rounded-xl">
      <Photo
        r={r}
        gone={gone}
        text="No photo"
        className="aspect-4/3"
        onLoaded={() => setLoaded(true)}
      />
      {imgs?.[i] && (
        <motion.img
          key={imgs[i]}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={QUICK}
          src={imgs[i]}
          alt={`Photo ${i + 1} of ${imgs.length}`}
          referrerPolicy="no-referrer"
          onError={(e) => (e.currentTarget.hidden = true)} // hidden, not removed: React removes it itself later
          className="absolute inset-0 size-full object-cover"
        />
      )}
      {more && (
        <>
          <button
            type="button"
            aria-label="Previous photo"
            disabled={only}
            className="row-arrow left-1.5"
            onClick={() => step(-1)}
          >
            <ChevronLeftIcon />
          </button>
          <button
            type="button"
            aria-label="Next photo"
            disabled={only}
            className="row-arrow right-1.5"
            onClick={() => step(1)}
          >
            <ChevronRightIcon />
          </button>
          {imgs && (
            <span className="pointer-events-none absolute top-2 right-2 z-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums">
              {only ? "1 photo" : `${i + 1} / ${imgs.length}`}
            </span>
          )}
        </>
      )}
    </div>
  )
}

type RowProps = {
  x: X
  gone?: boolean
  sel?: boolean
  seen?: boolean
  cmp?: boolean
  cmpFull?: boolean
  onCmp: (k: string) => void
  onHot: (k: string | null) => void
}
// Memoised: moving the map changes which rows are in the list, not the rows that stay.
const AtlasRow = memo(function AtlasRow({
  x,
  gone,
  sel,
  seen,
  cmp,
  cmpFull,
  onCmp,
  onHot,
}: RowProps) {
  const r = x.r,
    near = distParts(r, x.pd)[0]
  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={QUICK}
      data-key={r.key}
      data-sel={sel || undefined}
      data-seen={seen || undefined}
      onMouseEnter={() => onHot(r.key)}
      onMouseLeave={() => onHot(null)}
      // The star and the Compare box sit under the photo where the list is narrow, and in a column of their own where it's wide.
      className="atlas-row group/card relative isolate grid grid-cols-[min(40%,12rem)_minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 border-b py-4 @[35rem]:grid-cols-[12rem_minmax(0,1fr)_auto] @[35rem]:grid-rows-1"
    >
      <div className="@container relative self-start">
        <RowPhoto r={r} gone={gone} />
        {gone ? (
          <Badge
            variant="none"
            size="lg"
            className="absolute bottom-2 left-2 z-2"
          >
            No longer listed
          </Badge>
        ) : (
          <ValueBadge
            x={x}
            className="row-badge absolute bottom-2 left-2 z-2"
          />
        )}
      </div>
      {!gone && <Open r={r} />}
      <div className="row-span-2 flex min-w-0 flex-col gap-1 @[35rem]:row-span-1">
        <div>
          <div className="kicker flex items-center gap-2">
            <span className="truncate">{areaText(r)}</span>
            {seen && <span className="seen-tag">Seen</span>}
          </div>
          <Price x={x} className="text-lg @[24rem]:text-xl" />
        </div>
        <div className="text-sm font-semibold tabular-nums">{realText(x)}</div>
        <div className="row-name truncate text-sm font-medium">
          {nameText(r)}
        </div>
        <div className="mt-auto text-sm text-balance text-muted-foreground">
          {factsText(r)}
        </div>
        {near && (
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <TrainFrontIcon aria-hidden className="size-3.5 flex-none" />
            <span className="truncate">{near[0]}</span>
            <span className="flex-none">{dist(near[1])}</span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between self-start @[35rem]:flex-col @[35rem]:items-end @[35rem]:self-stretch">
        <FavButton
          k={r.key}
          size="icon-lg"
          className="relative z-2 -ml-2 pointer-coarse:-ml-3 pointer-coarse:size-11 @[35rem]:-mt-2 @[35rem]:-mr-2"
        />
        {!gone && (
          <button
            type="button"
            aria-pressed={!!cmp}
            aria-label={"Compare " + nameText(r)}
            disabled={!cmp && cmpFull}
            title={
              !cmp && cmpFull ? "Three at most. Untick one first." : undefined
            }
            className="cmp-tick relative z-2"
            onClick={() => onCmp(r.key)}
          >
            <span aria-hidden>{cmp && <CheckIcon />}</span>
            Compare
          </button>
        )}
      </div>
    </motion.article>
  )
})

// ---------- Compare ----------

// Two or three listings side by side. Where one clearly wins a row (cheaper, bigger, closer), that cell is marked.
function Compare({
  xs,
  open,
  onClose,
}: {
  xs: X[]
  open: boolean
  onClose: () => void
}) {
  type Line = [string, (x: X) => ReactNode, ((x: X) => number)?]
  const rows: Line[] = S
    ? [
        ["Price a " + fx.U[1], (x) => money(x.e), (x) => x.e],
        ["For your stay", (x) => totalText(x), (x) => x.tot],
        [
          "Against the median",
          (x) => (x.m ? badgeText(x) : "Not compared"),
          (x) => (x.m ? -belowOf(x) : Infinity),
        ],
        ["Rating", (x) => rateText(x.r), (x) => -(x.r.rating ?? 0)],
        [
          "Minimum stay",
          (x) => x.r.minW + (x.r.minW > 1 ? " weeks" : " week"),
          (x) => x.r.minW,
        ],
        [
          "Size",
          (x) => `${sizeText(x.r)} · ${pyeong(x.r.m2)}평`,
          (x) => -x.r.m2,
        ],
        ["Type", (x) => typeText(x.r)],
      ]
    : [
        [
          "Price",
          (x) => (
            <>
              {termText(x.r)} {priceText(x.r)} <DepSmall r={x.r} />
            </>
          ),
        ],
        ["Real monthly cost", (x) => money(x.e), (x) => x.e],
        [
          "Against the median",
          (x) => (x.m ? badgeText(x) : "Not compared"),
          (x) => (x.m ? -belowOf(x) : Infinity),
        ],
        [
          "Maintenance",
          (x) =>
            x.r.fee ? (x.r.feeEst ? "about " : "") + money(x.r.fee) : "None",
          (x) => x.r.fee,
        ],
        [
          "Size",
          (x) => `${sizeText(x.r)} · ${pyeong(x.r.m2)}평`,
          (x) => -x.r.m2,
        ],
        ["Rooms", (x) => roomsText(x.r) || "–"],
        ["Floor", (x) => floorText(x.r.floor) || "–"],
        [
          "Building age",
          (x) =>
            x.r.age === null
              ? "Unknown"
              : x.r.age === 0
                ? "New build"
                : x.r.age + (x.r.age > 1 ? " years" : " year"),
          (x) => x.r.age ?? Infinity,
        ],
        ["Type", (x) => typeText(x.r)],
      ]
  rows.push([
    "Nearest station",
    (x) => `${subText(x.r)} · ${dist(x.r.subM)}`,
    (x) => x.r.subM,
  ])
  fx.places.forEach((p, i) => {
    const m = (x: X) =>
      x.r.lat == null || x.r.lng == null
        ? Infinity
        : (x.pd[i] ?? metres(x.r.lat, x.r.lng, p.at))
    rows.push([
      "To " + p.name,
      (x) => (Number.isFinite(m(x)) ? dist(m(x)) : "–"),
      m,
    ])
  })
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="compare max-h-[calc(100dvh-1.5rem)] w-[min(960px,calc(100vw-1.5rem))] max-w-none gap-0 overflow-auto rounded-2xl bg-card p-0 text-base sm:max-w-none">
        <DialogTitle className="px-5 pt-4.5 pb-3 text-lg font-bold">
          Compare listings
        </DialogTitle>
        <div className="overflow-x-auto px-5 pb-5">
          <table
            className="w-full table-fixed border-collapse text-sm"
            style={{ minWidth: 104 + xs.length * 150 }}
          >
            <thead>
              <tr>
                <td className="sticky left-0 z-1 w-26 bg-card" />
                {xs.map((x) => (
                  <th
                    key={x.r.key}
                    scope="col"
                    className="p-2 text-left align-top font-normal"
                  >
                    <Photo
                      r={x.r}
                      text="No photo"
                      className="mb-2 aspect-4/3 rounded-lg"
                    />
                    <a
                      href={"#" + x.r.key}
                      onClick={onClose}
                      className="font-semibold [overflow-wrap:anywhere] hover:underline"
                    >
                      {nameText(x.r)}
                    </a>
                    <div className="kicker mt-0.5">{areaText(x.r)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, cell, rank]) => {
                const v = rank ? xs.map(rank) : [],
                  best = Math.min(...v)
                const wins =
                  rank && Number.isFinite(best) && v.some((n) => n !== best)
                return (
                  <tr key={label} className="border-t">
                    <th
                      scope="row"
                      className="sticky left-0 z-1 bg-card py-2 pr-3 text-left align-top font-medium text-muted-foreground"
                    >
                      {label}
                    </th>
                    {xs.map((x, i) => (
                      <td
                        key={x.r.key}
                        className={cn(
                          "p-2 align-top tabular-nums",
                          wins && v[i] === best && "cmp-best"
                        )}
                      >
                        {cell(x)}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Phones: the list is a sheet over the map ----------

// It moves by transform, never by height, so dragging it doesn't re-lay-out the list inside. Three stops: a peek, half, and full.
const PEEK = 92
function ListSheet({
  snap,
  setSnap,
  head,
  scroller,
  children,
}: {
  snap: number
  setSnap: (n: number) => void
  head: ReactNode
  scroller: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  const box = useRef<HTMLElement>(null)
  const placed = useRef(false)
  const [room, setRoom] = useState(0)
  const y = useMotionValue(0)
  const controls = useDragControls()
  useEffect(() => {
    const p = box.current!.parentElement!
    const ro = new ResizeObserver(() => setRoom(p.clientHeight))
    ro.observe(p)
    return () => ro.disconnect()
  }, [])
  const full = Math.max(0, room - 12)
  const stops = useMemo(
    () => [full - PEEK, full - room * 0.52, 0],
    [full, room]
  )
  useEffect(() => {
    if (!room) return
    if (!placed.current || still()) {
      placed.current = true
      return y.set(stops[snap])
    }
    const a = animate(y, stops[snap], SPRING)
    return () => a.stop()
  }, [snap, stops, room, y])
  return (
    <motion.section
      ref={box}
      aria-label="Listings"
      drag="y"
      dragListener={false}
      dragControls={controls}
      dragConstraints={{ top: 0, bottom: stops[0] }}
      dragElastic={0.06}
      dragMomentum={false}
      onDragEnd={(_, info) => {
        // Where a flick would carry it decides the stop, not just where the finger let go.
        const to = y.get() + info.velocity.y * 0.2,
          next = stops.reduce(
            (b, v, i) => (Math.abs(v - to) < Math.abs(stops[b] - to) ? i : b),
            0
          )
        if (next === snap) animate(y, stops[next], SPRING)
        else setSnap(next)
      }}
      style={{
        y,
        height: full || "100%",
        visibility: room ? "visible" : "hidden",
      }}
      className="list-sheet absolute inset-x-0 top-3 z-2 flex flex-col rounded-t-3xl border-t bg-background"
    >
      <motion.button
        type="button"
        aria-label={snap === 2 ? "Show the map" : "Show more of the list"}
        className="flex flex-none touch-none flex-col items-center gap-2 px-4 pt-2.5 pb-2 select-none"
        onPointerDown={(e) => controls.start(e)}
        onTap={() => setSnap(snap === 1 ? 2 : 1)}
      >
        <span aria-hidden className="h-1.5 w-10 rounded-full bg-input" />
        <span className="w-full truncate text-left text-sm font-semibold">
          {head}
        </span>
      </motion.button>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4"
        style={{ paddingBottom: stops[snap] + 80 }}
      >
        {children}
      </div>
    </motion.section>
  )
}

// ---------- The page ----------

export function Atlas(s: AtlasProps) {
  const { wide, results, f } = s
  const saved = s.view === "saved"
  const map = useRef<MapApi>(null)
  const rowsEl = useRef<HTMLDivElement>(null)
  const sheetEl = useRef<HTMLDivElement>(null)
  const hdrEl = useRef<HTMLElement>(null)
  const back = useRef<MapView3 | null>(null) // where the map was before a listing pulled it to its building
  const [hdr, setHdr] = useState(109)
  const [prefs, setPrefs] = useState(loadPrefs)
  const [bounds, setBounds] = useState<Bounds | null>(null)
  const [sel, setSel] = useState<{ keys: string[]; name: string } | null>(null)
  const [seen, setSeen] = useState(loadSeen)
  const [cmp, setCmp] = useState<string[]>([])
  const [cmpOpen, setCmpOpen] = useState(false)
  const [snap, setSnap] = useState(1)
  // A building picked on the map doesn't follow you into, or out of, the saved view.
  const [wasSaved, setWasSaved] = useState(saved)
  if (wasSaved !== saved) {
    setWasSaved(saved)
    setSel(null)
  }

  useEffect(() => {
    const el = hdrEl.current!
    const ro = new ResizeObserver(() => setHdr(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => store(PREFS, prefs), [prefs])

  // A listing you open is marked as seen from then on, here and on the map.
  const openKey = s.detail.r?.key
  if (openKey && !seen.has(openKey)) setSeen(new Set(seen).add(openKey))
  useEffect(() => store(SEEN, [...seen].slice(-3000)), [seen])

  // Beside the map, an open listing brings its building to the middle; closing it puts the map back.
  const mapReady = !!bounds
  useEffect(() => {
    if (!wide || !mapReady) return
    const r = openKey ? BY_KEY.get(openKey) : null
    if (r?.lat != null && r.lng != null) {
      back.current ??= map.current?.view() ?? null
      map.current?.center([r.lat, r.lng])
    } else if (!openKey && back.current) {
      map.current?.go(back.current)
      back.current = null
    }
  }, [openKey, wide, mapReady])

  // Closing the panel hands the keyboard back to the row it came from. (On phones the dialog does this itself.)
  const lastOpen = useRef(openKey)
  useEffect(() => {
    const key = lastOpen.current
    lastOpen.current = openKey
    if (openKey || !key || !wide) return
    const at = document.activeElement
    if (at && at !== document.body && !at.closest(".detail-panel")) return
    const row = rowOf(rowsEl.current, key)?.querySelector("a")
    ;(row ?? rowsEl.current)?.focus({ preventScroll: true })
  }, [openKey, wide])

  // What the list holds: the saved listings, one building picked on the map, or whatever the map is showing.
  const savedKey = s.savedItems.map((i) => i.x.r.key + +i.gone).join()
  // prettier-ignore
  const base = useMemo(() => (saved ? s.savedItems.filter((i) => !i.gone).map((i) => i.x) : results), [saved, savedKey, results]) // eslint-disable-line react-hooks/exhaustive-deps
  const building = sel && sel.keys.length > 1 ? sel : null
  const selKey = sel?.keys.length === 1 ? sel.keys[0] : null
  const inView = useMemo(() => {
    if (saved) return base
    if (building) return base.filter((x) => building.keys.includes(x.r.key))
    if (!bounds) return base
    const [south, west, north, east] = bounds
    return base.filter(
      ({ r }) =>
        r.lat != null &&
        r.lng != null &&
        r.lat >= south &&
        r.lat <= north &&
        r.lng >= west &&
        r.lng <= east
    )
  }, [base, saved, building, bounds])
  // A pin picked far down the list comes to the top rather than making the page render thousands of rows to reach it.
  const rows = useMemo(() => {
    const out = inView.slice(0, s.shown)
    const pick =
      selKey && !out.some((x) => x.r.key === selKey)
        ? inView.find((x) => x.r.key === selKey)
        : null
    return pick ? [pick, ...out] : out
  }, [inView, s.shown, selKey])
  const gone = saved ? s.savedItems.filter((i) => i.gone) : []

  useEffect(() => {
    if (selKey)
      rowOf(rowsEl.current, selKey)?.scrollIntoView({
        block: "center",
        behavior: still() ? "auto" : "smooth",
      })
  }, [selKey])

  const toTop = () => {
    if (!wide) sheetEl.current?.scrollTo(0, 0)
    else if (scrollY) scrollTo(0, 0)
  }
  // The list catching up with the map is not urgent: the map stays responsive and the list follows.
  const onBounds = (b: Bounds, byUser: boolean) => {
    if (wide && openKey && bounds) return // the list is under the open listing, and keeps its place until that closes
    startTransition(() => setBounds(b))
    if (byUser && !openKey) toTop()
  }
  // One listing: the first press finds it in the list, the second opens it. A building with several: the list narrows to them.
  const onPin = (xs: X[]) => {
    const keys = xs.map((x) => x.r.key)
    if (keys.length === 1 && selKey === keys[0])
      return void (location.hash = keys[0])
    setSel({ keys, name: nameText(xs[0].r) })
    if (keys.length > 1) toTop()
    if (!wide && snap === 0) setSnap(1)
  }
  const onHover = (keys: string[] | null) => {
    rowsEl.current
      ?.querySelectorAll("[data-hot]")
      .forEach((e) => e.removeAttribute("data-hot"))
    keys?.forEach((k) => rowOf(rowsEl.current, k)?.setAttribute("data-hot", ""))
  }
  const onHot = useCallback((k: string | null) => map.current?.hot(k), [])
  const onCmp = useCallback(
    (k: string) =>
      setCmp((c) =>
        c.includes(k) ? c.filter((x) => x !== k) : c.length < 3 ? [...c, k] : c
      ),
    []
  )
  const cmpXs = cmp
    .map(
      (k) =>
        results.find((x) => x.r.key === k) ??
        s.savedItems.find((i) => i.x.r.key === k)?.x ??
        (BY_KEY.has(k)
          ? score(BY_KEY.get(k)!, fx.rate, fx.penalty, s.med)
          : null)
    )
    .filter((x): x is X => !!x)

  // Dragging the divider resizes the list; the arrow keys do the same.
  const setW = (w: number) =>
    setPrefs((p) => ({
      ...p,
      w: Math.round(Math.max(380, Math.min(innerWidth - 400, w))),
    }))
  // The width was saved on this device but perhaps in a bigger window, so the map always keeps its 400px.
  const listW = `clamp(380px, ${prefs.w}px, 100vw - 400px)`
  const drag = (e: RPointerEvent) =>
    e.currentTarget.hasPointerCapture(e.pointerId) && setW(e.clientX)

  const n = inView.length
  const count = saved
    ? null
    : building
      ? `${n} listing${n === 1 ? "" : "s"} in ${building.name}`
      : n === s.n
        ? s.countText
        : `${n.toLocaleString("en-US")} of ${s.n.toLocaleString("en-US")} on the map`

  const list = (
    <>
      {building && (
        <div className="mb-1 flex items-center justify-between gap-3 rounded-xl bg-accent py-1.5 pr-1.5 pl-3.5 text-sm font-semibold text-accent-foreground">
          <span className="min-w-0 truncate">
            {n} listings in {building.name}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="flex-none pointer-coarse:h-11"
            onClick={() => setSel(null)}
          >
            Show all
            <XIcon data-icon="inline-end" />
          </Button>
        </div>
      )}
      <div ref={rowsEl} tabIndex={-1} className="@container outline-none">
        {rows.map((x) => (
          <AtlasRow
            key={x.r.key}
            x={x}
            sel={sel?.keys.includes(x.r.key)}
            seen={seen.has(x.r.key)}
            cmp={cmp.includes(x.r.key)}
            cmpFull={cmp.length >= 3}
            onCmp={onCmp}
            onHot={onHot}
          />
        ))}
        {gone.map(({ x }) => (
          <AtlasRow key={x.r.key} x={x} gone onCmp={onCmp} onHot={onHot} />
        ))}
      </div>
      {!rows.length &&
        !gone.length &&
        (saved ? (
          <Empty className="mt-3 border border-dashed">
            <EmptyHeader>
              <EmptyTitle>Nothing saved yet</EmptyTitle>
              <EmptyDescription>
                {wide ? "Click" : "Tap"} the star on a listing to keep it here
                and on this map.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : s.n ? (
          <Empty className="mt-3 border border-dashed">
            <EmptyHeader>
              <EmptyTitle>Nothing in this part of the map</EmptyTitle>
              <EmptyDescription>
                Zoom out or drag the map to where the listings are.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="mt-3">
            <NoMatch onClear={() => s.secProps.set(clearAll)} />
          </div>
        ))}
      {s.sentinelEl}
      {!saved && <Foot text={s.foot} />}
    </>
  )

  const radius = useMemo(
    () => f.p.map((_, i) => f.s["place" + i] * 1000),
    [f.p, f.s]
  )
  const mapEl = (
    <AtlasMap
      ref={map}
      results={base}
      sel={sel?.keys ?? NONE}
      seen={seen}
      places={f.p}
      radius={radius}
      picking={s.picking}
      fitAll={saved}
      under={wide ? 0 : 0.52}
      onPick={s.onPick}
      onPin={onPin}
      onHover={onHover}
      onBounds={onBounds}
      onClear={() => setSel(null)}
      className={wide ? "size-full border-l" : "absolute inset-0"}
    />
  )
  const cmpBar = (
    <AnimatePresence>
      {cmp.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: wide ? 16 : -16, x: "-50%" }}
          animate={{ opacity: 1, y: 0, x: "-50%" }}
          exit={{ opacity: 0, y: wide ? 16 : -16, x: "-50%" }}
          transition={SPRING}
          className={cn(
            "cmp-bar absolute left-1/2 z-1001 flex items-center gap-1 rounded-full bg-card p-1.5 shadow-card-hover ring-1 ring-foreground/10",
            wide ? "bottom-7" : "top-3"
          )}
        >
          <Button
            size="lg"
            className="rounded-full px-4 pointer-coarse:h-11"
            disabled={cmp.length < 2}
            onClick={() => setCmpOpen(true)}
          >
            <Columns2Icon data-icon="inline-start" />
            {cmp.length < 2
              ? "Tick one more to compare"
              : `Compare ${cmp.length} listings`}
          </Button>
          <Button
            variant="ghost"
            size="icon-lg"
            className="rounded-full pointer-coarse:size-11"
            aria-label="Clear the comparison"
            onClick={() => setCmp([])}
          >
            <XIcon />
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  )

  // The header doesn't depend on the map, so it isn't rebuilt each time the map moves.
  const { tabsEl, themeEl, savedBtn, secProps, setSheet } = s
  const header = useMemo(() => {
    const tabs = (
      <div className="w-56 flex-none max-lg:[&>nav]:basis-auto">{tabsEl}</div>
    )
    return (
      <header
        ref={hdrEl}
        className="sticky top-0 z-10 flex-none border-b bg-background"
      >
        <div className="flex h-14 items-center gap-3 px-4 lg:px-5">
          <h1 className="flex min-w-0 items-center gap-2.5 text-[15px] leading-tight font-bold lg:text-base">
            <Logo />
            Seoul Rental Value Finder
          </h1>
          <div className="ml-auto flex flex-none items-center gap-2">
            {wide && tabsEl && tabs}
            {themeEl}
            {savedBtn}
          </div>
        </div>
        {(!saved || (!wide && tabsEl)) && (
          <div className="flex h-13 items-center border-t px-4 lg:px-5">
            <FilterBar
              p={secProps}
              className="flex-1"
              onOpen={wide ? undefined : setSheet}
              before={!wide && tabsEl ? tabs : undefined}
            />
          </div>
        )}
      </header>
    )
  }, [tabsEl, themeEl, savedBtn, secProps, setSheet, wide, saved])

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={cn("atlas", !wide && "flex h-dvh flex-col overflow-hidden")}
        style={{ "--hdr": hdr + "px" } as CSSProperties}
      >
        {header}

        {wide ? (
          <div
            className="grid"
            style={{
              gridTemplateColumns: prefs.closed
                ? "0px minmax(0,1fr)"
                : `${listW} minmax(0,1fr)`,
            }}
          >
            <main
              hidden={prefs.closed}
              inert={!!openKey}
              className="flex min-w-0 flex-col px-5 pb-10"
            >
              {saved ? (
                <div className="py-3">{s.savedHead}</div>
              ) : (
                <div className="flex min-w-0 items-center gap-0.5 py-2">
                  {s.sortCtl}
                  <span
                    aria-live="polite"
                    className="ml-2.5 line-clamp-2 text-sm leading-tight text-muted-foreground"
                  >
                    {count}
                  </span>
                </div>
              )}
              {list}
            </main>
            <div
              className="sticky col-start-2 self-start"
              style={{ top: hdr, height: `calc(100dvh - ${hdr}px)` }}
            >
              {mapEl}
              {!prefs.closed && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize the list"
                  aria-valuemin={380}
                  aria-valuemax={innerWidth - 400}
                  aria-valuenow={Math.min(prefs.w, innerWidth - 400)}
                  tabIndex={0}
                  className="atlas-split"
                  onPointerDown={(e) =>
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }
                  onPointerMove={drag}
                  onKeyDown={(e) =>
                    e.key === "ArrowLeft"
                      ? setW(prefs.w - 32)
                      : e.key === "ArrowRight"
                        ? setW(prefs.w + 32)
                        : null
                  }
                />
              )}
              <Button
                variant="outline"
                size="lg"
                className="absolute top-3 left-3 z-1001 bg-card shadow-card-hover"
                aria-expanded={!prefs.closed}
                onClick={() => setPrefs((p) => ({ ...p, closed: !p.closed }))}
              >
                {prefs.closed ? (
                  <PanelLeftOpenIcon data-icon="inline-start" />
                ) : (
                  <PanelLeftCloseIcon data-icon="inline-start" />
                )}
                {prefs.closed ? "Show the list" : "Hide the list"}
              </Button>
              {cmpBar}
            </div>
            <AnimatePresence>
              {s.detail.r && (
                <DetailPanel
                  key="panel"
                  {...s.detail}
                  className="fixed bottom-0 left-0 z-9 border-r shadow-card-hover"
                  style={{ top: hdr, width: listW }}
                />
              )}
            </AnimatePresence>
          </div>
        ) : (
          <div className="relative isolate min-h-0 flex-1">
            <p aria-live="polite" className="sr-only">
              {count}
            </p>
            {mapEl}
            {cmpBar}
            <ListSheet
              snap={s.picking ? 0 : snap}
              setSnap={setSnap}
              scroller={sheetEl}
              head={
                saved
                  ? `${s.savedItems.length} saved listing${s.savedItems.length === 1 ? "" : "s"}`
                  : count
              }
            >
              {saved ? (
                <div className="pb-2">{s.savedHead}</div>
              ) : (
                <div className="flex items-center">{s.sortCtl}</div>
              )}
              {list}
            </ListSheet>
          </div>
        )}
        <Compare
          xs={cmpXs}
          open={cmpOpen && cmpXs.length > 1}
          onClose={() => setCmpOpen(false)}
        />
      </div>
    </MotionConfig>
  )
}
