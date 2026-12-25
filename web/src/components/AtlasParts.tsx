// The Atlas page's smaller pieces: what it's handed by App, the text helpers its rows share, and the filter bar.
import type { ReactNode } from "react"
import { XIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Section, TITLES, type SecProps } from "@/components/Filters"
import type { SavedItem } from "@/components/Saved"
import { DepSmall, termText } from "@/components/shared"
import { S, type Row } from "@/lib/data"
import type { Detail } from "@/lib/favs"
import { chipText, defaults, resetSection, totalText, type Filters, type Med, type SecKey, type X } from "@/lib/engine"
import { floorText, fx, money, nameText, priceText, roomsText, sizeText, typeText } from "@/lib/text"

export type AtlasProps = {
  f: Filters
  wide: boolean
  view: "list" | "saved"
  results: X[]
  med: (Med | null)[]
  n: number
  shown: number
  sentinelEl: ReactNode
  countText: string
  sortCtl: ReactNode
  tabsEl: ReactNode
  themeEl: ReactNode
  savedBtn: ReactNode
  savedHead: ReactNode
  savedItems: SavedItem[]
  detail: { r: Row | null; med: (Med | null)[]; onClose: () => void; onLoaded: (key: string, d: Detail) => void }
  secProps: SecProps
  setSheet: (k: SecKey) => void
  picking: boolean
  onPick: (at: [number, number]) => void
  foot: string
}

// ---------- Shared pieces ----------

export const realText = (x: X) => (S ? totalText(x) : `Real cost ${money(x.e)} a month`)
// Breaks only between facts, never inside one.
export const factsText = (r: Row) => [typeText(r), sizeText(r), roomsText(r), floorText(r.floor), !S && r.age !== null && (r.age === 0 ? "New build" : r.age + " yr")].filter((s) => !!s).map((s) => String(s).replaceAll(" ", "\u00a0")).join("\u00a0· ")

// A hanok roofline over a small house. The same drawing is the tab icon in index.html.
export const Logo = () => (
  <svg aria-hidden viewBox="0 0 48 48" className="logo size-8 flex-none">
    <rect x="0.5" y="0.5" width="47" height="47" rx="11.5" fill="#FFF6EC" stroke="#14213D" strokeOpacity="0.15" />
    <path d="M6 25c8-2 13-8 18-14 5 6 10 12 18 14" fill="none" stroke="#14213D" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="14" y="28" width="20" height="11" rx="2" fill="#E4572E" />
    <rect x="21.5" y="31" width="5" height="8" fill="#FFF6EC" />
  </svg>
)
export const Open = ({ r }: { r: Row }) => <a href={"#" + r.key} aria-label={"Open " + nameText(r)} className="absolute inset-0 z-1 rounded-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
export const Foot = ({ text }: { text: string }) => <p className="mt-10 max-w-[78ch] border-t border-border/60 pt-5 text-xs leading-relaxed text-pretty text-muted-foreground">{text}</p>
export const NoMatch = ({ onClear }: { onClear: () => void }) => (
  <Empty className="border border-dashed">
    <EmptyHeader>
      <EmptyTitle>No listings match</EmptyTitle>
      <EmptyDescription>Raise a budget limit or clear the area filter.</EmptyDescription>
    </EmptyHeader>
    <Button variant="outline" size="xl" onClick={onClear}>
      Clear all filters
    </Button>
  </Empty>
)

export function Price({ x, className }: { x: X; className?: string }) {
  return (
    <div className={cn("price flex flex-wrap items-baseline gap-x-1.5 font-bold tracking-tight tabular-nums", className)}>
      {S ? (
        <>
          <span>{money(x.e)}</span>
          <small className="text-sm font-medium tracking-normal text-muted-foreground">a {fx.U[1]}</small>
        </>
      ) : (
        <>
          <span>
            {termText(x.r)} {priceText(x.r)}
          </span>
          <DepSmall r={x.r} />
        </>
      )}
    </div>
  )
}

// Everything back to how it started, except the currency.
export const clearAll = (f: Filters): Filters => ({ ...defaults(), u: f.u })

// Filters as a row of chips. Each opens its section in a popover (or calls onOpen: phones use the bottom sheet). A filter that's set carries its own ✕, and one Clear all resets the lot.
export function FilterBar({ p, side = "bottom", className, onOpen, before }: { p: SecProps; side?: "top" | "bottom"; className?: string; onOpen?: (k: SecKey) => void; before?: ReactNode }) {
  const chips = chipText(p.f)
  return (
    <nav aria-label="Filters" className={cn("no-scrollbar flex items-center gap-1.5 overflow-x-auto", className)}>
      {before}
      {chips.map(([k, l, v, active]) => {
        const size = onOpen ? "xl" : "lg"
        const cls = cn("filter-chip flex-none rounded-full px-3.5", active && "rounded-r-none pr-2.5")
        const label = (
          <>
            {l}
            {v != null && <span className="font-normal opacity-85">{v}</span>}
          </>
        )
        return (
          <span key={k} className="flex flex-none">
            {onOpen ? (
              <Button variant={active ? "default" : "outline"} size={size} className={cls} onClick={() => onOpen(k)}>
                {label}
              </Button>
            ) : (
              <Popover>
                <PopoverTrigger render={<Button variant={active ? "default" : "outline"} size={size} className={cls} />}>{label}</PopoverTrigger>
                <PopoverContent side={side} align="start" sideOffset={10} className="max-h-[min(70dvh,580px)] w-90 gap-4 overflow-y-auto rounded-2xl p-5 text-base">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold">{TITLES[k]}</h3>
                    <Button variant="ghost" size="sm" className="-mr-2.5" onClick={() => p.set((f) => resetSection(f, k))}>
                      Reset
                    </Button>
                  </div>
                  <Section sec={k} {...p} />
                </PopoverContent>
              </Popover>
            )}
            {active && (
              <Button size={size} aria-label={"Clear the " + TITLES[k].toLowerCase() + " filter"} title="Clear" className="filter-x flex-none rounded-full rounded-l-none border-l-primary-foreground/25 pr-2.5 pl-1.5" onClick={() => p.set((f) => resetSection(f, k))}>
                <XIcon />
              </Button>
            )}
          </span>
        )
      })}
      {chips.some((c) => c[3] && c[0] !== "currency") && (
        <Button variant="ghost" size={onOpen ? "xl" : "lg"} className="flex-none rounded-full" onClick={() => p.set(clearAll)}>
          Clear all
        </Button>
      )}
    </nav>
  )
}
