import { useState } from "react"

import { Button } from "@/components/ui/button"
import { BY_KEY } from "@/lib/data"
import type { X } from "@/lib/engine"
import { coarse } from "@/lib/leaflet"

export type SavedItem = { x: X; gone: boolean; addr?: string }

export function SavedHead({ items, keys }: { items: SavedItem[]; keys: string[] }) {
  const label = "Send to another device"
  const [text, setText] = useState(label)
  const share = async () => {
    const url = location.origin + location.pathname + "#favs=" + keys.filter((k) => BY_KEY.has(k)).join(",")
    if (navigator.share && coarse()) {
      try {
        await navigator.share({ title: "Saved rentals", url })
      } catch {
        /* cancelled */
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setText("Link copied")
      setTimeout(() => setText(label), 2000)
    } catch {
      prompt("Copy this link", url)
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 className="max-[899px]:sr-only text-[28px] font-semibold tracking-tight">{items.length === 1 ? "1 saved listing" : items.length + " saved listings"}</h2>
      {items.some((i) => !i.gone) && (
        <Button variant="outline" size="xl" onClick={share}>
          {text}
        </Button>
      )}
    </div>
  )
}
