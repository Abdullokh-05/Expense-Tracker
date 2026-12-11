// Run with: npm test  (node --test, no extra packages)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeFuel, fuelByMonth, litersFor, odometerBounds, type FuelEntry } from './fuel.ts'

let next = 0
// A fill on a day; litres and amount at 12 500 a litre unless given
function fill(date: string, odometer: number, liters: number, isFull: boolean, extra: Partial<FuelEntry> = {}): FuelEntry {
  next += 1
  return { id: `f${next}`, date, time: '12:00', odometer, liters, amount: liters * 12_500, isFull, ...extra }
}

test('litres come from the amount and the price', () => {
  assert.equal(litersFor(200_000, 12_500), 16)
  assert.equal(litersFor(100_000, 12_300), 8.13)
  assert.equal(litersFor(0, 12_500), 0)
  assert.equal(litersFor(100_000, 0), 0)
})

test('A: full → partial → full counts the partial and the closing fill', () => {
  const a = analyzeFuel([
    fill('2026-12-01', 20_000, 30, true),
    fill('2026-12-03', 20_150, 8, false),
    fill('2026-12-05', 20_300, 16, true),
  ])
  assert.equal(a.intervals.length, 1)
  const i = a.intervals[0]
  assert.equal(i.distance, 300)
  assert.equal(i.liters, 24)
  assert.equal(i.consumption, 8)
  assert.equal(i.cost, 24 * 12_500)
  assert.equal(a.rows[0].isBaseline, true)
  assert.equal(a.rows[1].interval, null)
  assert.equal(a.rows[2].interval?.consumption, 8)
  assert.equal(a.stats.confirmed?.consumption, 8)
  assert.equal(a.stats.confirmed?.kmPerLiter, 12.5)
})

test('B: full → full uses only the second fill', () => {
  const a = analyzeFuel([fill('2026-12-01', 10_000, 40, true), fill('2026-12-04', 10_250, 20, true)])
  assert.equal(a.intervals.length, 1)
  assert.equal(a.intervals[0].liters, 20)
  assert.equal(a.intervals[0].consumption, 8)
})

test('C: partial fills with no full tank give no consumption', () => {
  const a = analyzeFuel([fill('2026-12-01', 5_000, 10, false), fill('2026-12-03', 5_200, 12, false)])
  assert.equal(a.intervals.length, 0)
  assert.equal(a.stats.confirmed, null)
  assert.ok(a.rows.every((row) => row.beforeBaseline))
  // Only the rough estimate exists, and it is kept apart
  assert.equal(a.stats.estimated?.consumption, 6)
})

test('partials before the first full tank never count', () => {
  const a = analyzeFuel([
    fill('2026-12-01', 1_000, 15, false),
    fill('2026-12-02', 1_100, 40, true),
    fill('2026-12-04', 1_300, 18, true),
  ])
  assert.equal(a.intervals.length, 1)
  assert.equal(a.intervals[0].liters, 18)
  assert.equal(a.intervals[0].distance, 200)
})

test('D: changing a reading or an amount recalculates the stretches it touches', () => {
  const entries = [
    fill('2026-12-01', 20_000, 30, true),
    fill('2026-12-03', 20_150, 8, false),
    fill('2026-12-05', 20_300, 16, true),
    fill('2026-12-09', 20_700, 32, true),
  ]
  const before = analyzeFuel(entries)
  assert.deepEqual(
    before.intervals.map((i) => i.consumption),
    [8, 8]
  )
  // The middle full tank read 20 400, not 20 300: the first stretch is longer, the second shorter
  entries[2] = { ...entries[2], odometer: 20_400 }
  const reading = analyzeFuel(entries)
  assert.deepEqual(
    reading.intervals.map((i) => i.consumption),
    [6, 10.67]
  )
  // The partial was 10 L, not 8
  entries[1] = { ...entries[1], liters: 10, amount: 125_000 }
  const amount = analyzeFuel(entries)
  assert.equal(amount.intervals[0].liters, 26)
  assert.equal(amount.intervals[0].consumption, 6.5)
  assert.equal(amount.intervals[1].consumption, 10.67)
})

test('a reading lower than an earlier one is flagged and its stretch is not measured', () => {
  const a = analyzeFuel([
    fill('2026-12-01', 20_000, 30, true),
    fill('2026-12-03', 19_900, 8, false),
    fill('2026-12-05', 20_300, 16, true),
    fill('2026-12-08', 20_500, 15, true),
  ])
  assert.equal(a.rows[1].issue, 'odometerBackwards')
  // 20 000 → 20 300 contains the bad reading: skipped; 20 300 → 20 500 is fine
  assert.equal(a.intervals.length, 1)
  assert.equal(a.intervals[0].startId, a.rows[2].entry.id)
  assert.equal(a.intervals[0].consumption, 7.5)
})

test('two full tanks at the same reading are flagged, never divided by zero', () => {
  const a = analyzeFuel([fill('2026-12-01', 8_000, 40, true), fill('2026-12-01', 8_000, 2, true, { time: '12:05' })])
  assert.equal(a.intervals.length, 0)
  assert.equal(a.rows[1].issue, 'zeroDistance')
  assert.equal(a.stats.confirmed, null)
})

test('fills are ordered by day and time, whatever order they were entered in', () => {
  const a = analyzeFuel([
    fill('2026-12-05', 20_300, 16, true),
    fill('2026-12-01', 20_000, 30, true),
    fill('2026-12-03', 20_150, 8, false),
  ])
  assert.deepEqual(
    a.rows.map((r) => r.entry.odometer),
    [20_000, 20_150, 20_300]
  )
  assert.equal(a.intervals[0].consumption, 8)
  assert.deepEqual(
    a.rows.map((r) => r.distanceSincePrevious),
    [null, 150, 150]
  )
})

test('totals: cost, litres, distance and the average price', () => {
  const a = analyzeFuel([
    fill('2026-11-28', 20_000, 30, true),
    fill('2026-12-03', 20_150, 8, false, { amount: 104_000 }),
    fill('2026-12-05', 20_300, 16, true),
  ])
  assert.equal(a.stats.totalLiters, 54)
  assert.equal(a.stats.totalDistance, 300)
  assert.equal(a.stats.totalCost, 30 * 12_500 + 104_000 + 16 * 12_500)
  assert.equal(a.stats.fills, 3)
  const months = fuelByMonth(a)
  assert.deepEqual(
    months.map((m) => [m.month, m.distance]),
    [
      ['2026-11', 0],
      ['2026-12', 300],
    ]
  )
})

test('a new reading must sit between the fills around its moment', () => {
  const entries = [fill('2026-12-01', 20_000, 30, true), fill('2026-12-05', 20_300, 16, true)]
  assert.deepEqual(odometerBounds(entries, { date: '2026-12-03', time: '09:00' }), { min: 20_000, max: 20_300 })
  assert.deepEqual(odometerBounds(entries, { date: '2026-12-09', time: '09:00' }), { min: 20_300, max: null })
  // Editing a fill doesn't bound it by itself
  assert.deepEqual(odometerBounds(entries, { date: '2026-12-05', time: '12:00' }, entries[1].id), { min: 20_000, max: null })
})
