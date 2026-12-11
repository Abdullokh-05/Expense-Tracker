// Fuel consumption, worked out the full-tank-to-full-tank way. Pure functions with no imports,
// so the tests (fuel.test.ts) run straight under Node.
//
// A full tank is a reference point: the tank is known to be full there. Between two full
// tanks the car burned exactly the fuel bought after the first one, partial fills included,
// up to and including the second full tank. The first full tank's own litres were burned
// before it, so they never count toward the interval it starts.
//
//   Full 20 000 km · Partial 20 150 km, 8 L · Full 20 300 km, 16 L
//   → 300 km on 8 + 16 = 24 L → 8 L/100 km (confirmed)
//
// Anything else is an estimate and is labelled as one.

export interface FuelEntry {
  id: string
  // YYYY-MM-DD and HH:MM: the order fills happened in
  date: string
  time: string
  odometer: number
  liters: number
  // Total paid
  amount: number
  isFull: boolean
}

// One full-to-full stretch with a measured consumption
export interface FuelInterval {
  // The full tank it starts from and the one that closes it
  startId: string
  endId: string
  endDate: string
  distance: number
  liters: number
  cost: number
  // L/100 km, km/L, cost per km
  consumption: number
  kmPerLiter: number
  costPerKm: number
}

export type FuelIssue =
  // Lower than an earlier fill: a typo, or fills entered in the wrong order
  | 'odometerBackwards'
  // A full tank at the same reading as the last one: no distance to divide by
  | 'zeroDistance'

export interface FuelRow<T extends FuelEntry = FuelEntry> {
  entry: T
  // km since the fill before it (when both readings can be trusted)
  distanceSincePrevious: number | null
  // Set on a full tank that closes a full-to-full stretch
  interval: FuelInterval | null
  // This fill is the first full tank, or the first after a break: it starts a stretch
  isBaseline: boolean
  // A partial fill before any full tank: kept, but no stretch can use it
  beforeBaseline: boolean
  issue: FuelIssue | null
}

export interface FuelStats {
  // Measured over full-to-full stretches only; null until there is one
  confirmed: { consumption: number; kmPerLiter: number; costPerKm: number; distance: number; liters: number } | null
  // From the first reading to the last, every litre bought after the first fill; for when
  // nothing is confirmed yet, and always labelled as an estimate
  estimated: { consumption: number; kmPerLiter: number; distance: number } | null
  totalCost: number
  totalLiters: number
  // First reading to last
  totalDistance: number
  averagePrice: number | null
  fills: number
}

export interface FuelAnalysis<T extends FuelEntry = FuelEntry> {
  // Oldest first
  rows: FuelRow<T>[]
  intervals: FuelInterval[]
  stats: FuelStats
}

const round = (value: number, digits: number) => {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

// Litres bought: what was paid over the price per litre, to the hundredth of a litre
export function litersFor(amount: number, pricePerLiter: number): number {
  if (!(amount > 0) || !(pricePerLiter > 0)) return 0
  return round(amount / pricePerLiter, 2)
}

// Oldest first: by day and time, and for the same moment by the reading
export function sortFuelEntries<T extends FuelEntry>(entries: T[]): T[] {
  return [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.odometer - b.odometer || a.id.localeCompare(b.id)
  )
}

// Generic, so each row keeps the caller's full record (a stored fill with its price and note)
export function analyzeFuel<T extends FuelEntry>(entries: T[]): FuelAnalysis<T> {
  const sorted = sortFuelEntries(entries)
  const rows: FuelRow<T>[] = []
  const intervals: FuelInterval[] = []

  // The highest reading that can be trusted so far
  let lastReading: number | null = null
  // The full tank the current stretch starts from
  let baseline: T | null = null
  // Bought since the baseline, the closing fill not yet included
  let pendingLiters = 0
  let pendingCost = 0
  // A bad reading inside the stretch: it can't be measured, it restarts at the next full tank
  let broken = false

  for (const entry of sorted) {
    const row: FuelRow<T> = {
      entry,
      distanceSincePrevious: null,
      interval: null,
      isBaseline: false,
      beforeBaseline: false,
      issue: null,
    }

    const backwards = lastReading !== null && entry.odometer < lastReading
    if (backwards) {
      row.issue = 'odometerBackwards'
      // Fuel was bought, but where in the stretch it happened is unknown
      if (baseline) broken = true
    } else {
      if (lastReading !== null) row.distanceSincePrevious = entry.odometer - lastReading
      lastReading = entry.odometer
    }

    if (entry.isFull) {
      if (baseline && !broken && !backwards) {
        const distance = entry.odometer - baseline.odometer
        const liters = round(pendingLiters + entry.liters, 2)
        const cost = pendingCost + entry.amount
        if (distance > 0 && liters > 0) {
          const interval: FuelInterval = {
            startId: baseline.id,
            endId: entry.id,
            endDate: entry.date,
            distance,
            liters,
            cost,
            consumption: round((liters / distance) * 100, 2),
            kmPerLiter: round(distance / liters, 2),
            costPerKm: cost / distance,
          }
          row.interval = interval
          intervals.push(interval)
        } else if (distance === 0) {
          row.issue = 'zeroDistance'
        }
      } else {
        // The first full tank, or the first one after a stretch that couldn't be measured
        row.isBaseline = !backwards
      }
      // A full tank with a bad reading can't anchor anything; the next good one will
      if (!backwards) {
        baseline = entry
        broken = false
        pendingLiters = 0
        pendingCost = 0
      }
    } else if (baseline) {
      pendingLiters += entry.liters
      pendingCost += entry.amount
    } else {
      row.beforeBaseline = true
    }

    rows.push(row)
  }

  return { rows, intervals, stats: fuelStats(sorted, rows, intervals) }
}

function fuelStats(sorted: FuelEntry[], rows: FuelRow[], intervals: FuelInterval[]): FuelStats {
  const totalCost = sorted.reduce((sum, e) => sum + e.amount, 0)
  const totalLiters = round(sorted.reduce((sum, e) => sum + e.liters, 0), 2)

  const trusted = rows.filter((row) => row.issue !== 'odometerBackwards').map((row) => row.entry)
  const totalDistance = trusted.length > 1 ? trusted[trusted.length - 1].odometer - trusted[0].odometer : 0

  const confirmedDistance = intervals.reduce((sum, i) => sum + i.distance, 0)
  const confirmedLiters = round(intervals.reduce((sum, i) => sum + i.liters, 0), 2)
  const confirmedCost = intervals.reduce((sum, i) => sum + i.cost, 0)
  const confirmed =
    confirmedDistance > 0 && confirmedLiters > 0
      ? {
          consumption: round((confirmedLiters / confirmedDistance) * 100, 2),
          kmPerLiter: round(confirmedDistance / confirmedLiters, 2),
          costPerKm: confirmedCost / confirmedDistance,
          distance: confirmedDistance,
          liters: confirmedLiters,
        }
      : null

  // Every litre after the first trusted fill, over the whole distance: right on average when
  // the tank ends about as full as it started, which nothing here can know
  const afterFirst = trusted.slice(1).reduce((sum, e) => sum + e.liters, 0)
  const estimated =
    totalDistance > 0 && afterFirst > 0
      ? {
          consumption: round((afterFirst / totalDistance) * 100, 2),
          kmPerLiter: round(totalDistance / afterFirst, 2),
          distance: totalDistance,
        }
      : null

  return {
    confirmed,
    estimated,
    totalCost,
    totalLiters,
    totalDistance,
    averagePrice: totalLiters > 0 ? totalCost / totalLiters : null,
    fills: sorted.length,
  }
}

export interface FuelMonth {
  // YYYY-MM
  month: string
  cost: number
  liters: number
  // km driven, counted in the month of the fill that ends each step
  distance: number
}

// Spending, litres and distance per month, oldest first, every month in between included
export function fuelByMonth(analysis: FuelAnalysis): FuelMonth[] {
  const months = new Map<string, FuelMonth>()
  const month = (key: string) => {
    if (!months.has(key)) months.set(key, { month: key, cost: 0, liters: 0, distance: 0 })
    return months.get(key)!
  }
  for (const row of analysis.rows) {
    const m = month(row.entry.date.slice(0, 7))
    m.cost += row.entry.amount
    m.liters = round(m.liters + row.entry.liters, 2)
    if (row.distanceSincePrevious !== null) m.distance += row.distanceSincePrevious
  }
  const keys = [...months.keys()].sort()
  if (keys.length === 0) return []
  // Fill the gaps, so a month without a fill shows as zero rather than vanishing
  const out: FuelMonth[] = []
  let [year, mon] = keys[0].split('-').map(Number)
  const last = keys[keys.length - 1]
  for (;;) {
    const key = `${year}-${String(mon).padStart(2, '0')}`
    out.push(months.get(key) ?? { month: key, cost: 0, liters: 0, distance: 0 })
    if (key >= last) break
    mon += 1
    if (mon > 12) {
      mon = 1
      year += 1
    }
  }
  return out
}

// Where a new reading must fall, given the fills before and after its moment: not below the
// one before, not above the one after. Either bound is null when there is none.
export function odometerBounds(
  entries: FuelEntry[],
  at: { date: string; time: string },
  excludeId?: string
): { min: number | null; max: number | null } {
  const others = sortFuelEntries(entries.filter((e) => e.id !== excludeId))
  const key = (e: { date: string; time: string }) => `${e.date} ${e.time}`
  const moment = key(at)
  const before = others.filter((e) => key(e) <= moment)
  const after = others.filter((e) => key(e) > moment)
  return {
    min: before.length > 0 ? Math.max(...before.map((e) => e.odometer)) : null,
    max: after.length > 0 ? Math.min(...after.map((e) => e.odometer)) : null,
  }
}
