import React, { useEffect, useRef, useState } from 'react'

export interface FuelBar {
  key: string
  // Under the bar: a day or a month
  label: string
  value: number
  // What the bar stands for, shown above it when picked
  text: string
}

interface FuelBarsProps {
  title: string
  // Under the title, e.g. the unit or "confirmed only"
  caption?: React.ReactNode
  bars: FuelBar[]
  empty: string
  // Tone of the bars: the accent, or the in/out colours
  tone?: 'accent' | 'warm'
}

// A small bar chart for one series: one hue, the latest (or the tapped) bar picked and its
// value written above it. Scrolls sideways when there are many bars, starting at the newest.
export const FuelBars: React.FC<FuelBarsProps> = ({ title, caption, bars, empty, tone = 'accent' }) => {
  const [picked, setPicked] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const max = Math.max(...bars.map((b) => b.value), 0)
  const current = bars.find((b) => b.key === picked) ?? bars[bars.length - 1]

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [bars.length])

  return (
    <section className="scard fchart" aria-label={title}>
      <div className="fchart-head">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="t-head text-ink">{title}</h2>
          {caption && <span className="t-cap">{caption}</span>}
        </div>
        {current && (
          <div className="fchart-now">
            <span className="fchart-val">{current.text}</span>
            <span className="t-cap">{current.label}</span>
          </div>
        )}
      </div>
      {bars.length === 0 ? (
        <p className="t-sub">{empty}</p>
      ) : (
        <div ref={scrollRef} className="fchart-scroll">
          <div className={`fchart-cols ${tone}`} style={{ minWidth: `${bars.length * 30}px` }}>
            {bars.map((bar) => {
              const on = bar.key === current?.key
              return (
                <button
                  key={bar.key}
                  type="button"
                  className={`fcol${on ? ' on' : ''}`}
                  aria-pressed={on}
                  aria-label={`${bar.label}: ${bar.text}`}
                  onClick={() => setPicked(bar.key)}
                >
                  <span className="fcol-plot">
                    <span className="fcol-bar" style={{ height: `${max > 0 ? Math.max(3, (bar.value / max) * 100) : 0}%` }} />
                  </span>
                  <span className="fcol-label">{bar.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
