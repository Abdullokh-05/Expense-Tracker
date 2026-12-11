import React, { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CarFront, Fuel, Pencil, Plus, TriangleAlert } from 'lucide-react'
import type { Refuel, Vehicle } from '@/types'
import { useAppStore } from '@/store/appStore'
import { useUiStore } from '@/store/uiStore'
import { useVehicleStore } from '@/store/vehicleStore'
import { analyzeFuel, fuelByMonth, type FuelRow } from '@/lib/fuel'
import { formatAmount, formatListAmount, formatMonthName, formatNumber, formatShortDate, MASK, parseDateString } from '@/lib/utils'
import { PageHeader, GlassIconButton } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { RefuelPopUp } from '@/components/vehicles/RefuelPopUp'
import { VehiclePopUp } from '@/components/vehicles/VehiclePopUp'
import { FuelBars } from '@/components/vehicles/FuelBars'

// The vehicle shown last time is shown first next time
const PICKED_KEY = 'xarajat-vehicle'
function readPicked(): string | null {
  try {
    return localStorage.getItem(PICKED_KEY)
  } catch {
    return null
  }
}

// One decimal for L/100 km and km/L
const one = (value: number) => (Math.round(value * 10) / 10).toFixed(1)

// Vehicles: a quick Refuel, what the car really uses (measured full tank to full tank, kept
// apart from estimates), what fuel costs, charts, and every fill to edit or delete.
// ?refuel opens the refuel form straight away; ?edit=<id> opens that fill.
export const VehiclesPage: React.FC = () => {
  const { t, i18n } = useTranslation()
  const base = useAppStore((s) => s.settings.baseCurrency)
  const masked = useUiStore((s) => s.amountsHidden)
  const { vehicles, refuels } = useVehicleStore()
  const [searchParams, setSearchParams] = useSearchParams()

  const active = vehicles.filter((v) => !v.isArchived)
  const [pickedId, setPickedId] = useState<string | null>(readPicked)
  const vehicle = active.find((v) => v.id === pickedId) ?? active[0]
  const pick = (id: string) => {
    setPickedId(id)
    try {
      localStorage.setItem(PICKED_KEY, id)
    } catch {
      // Not remembered this time
    }
  }

  // undefined = closed; null = a new one
  const [refuelOpen, setRefuelOpen] = useState<Refuel | null | undefined>(undefined)
  const [vehicleOpen, setVehicleOpen] = useState<Vehicle | null | undefined>(undefined)

  // Links from Home (⛽) and from an expense that is a fill
  useEffect(() => {
    const editId = searchParams.get('edit')
    const editing = editId ? refuels.find((r) => r.id === editId) : undefined
    if (editing) {
      pick(editing.vehicleId)
      setRefuelOpen(editing)
    } else if (searchParams.has('refuel') && vehicle) {
      setRefuelOpen(null)
    } else return
    setSearchParams({}, { replace: true })
  }, [searchParams, refuels, vehicle]) // oxlint-disable-line react-hooks/exhaustive-deps -- acts once per link

  const own = useMemo(() => (vehicle ? refuels.filter((r) => r.vehicleId === vehicle.id) : []), [refuels, vehicle])
  const analysis = useMemo(() => analyzeFuel(own), [own])
  const months = useMemo(() => fuelByMonth(analysis), [analysis])
  const { stats } = analysis

  // Units in the language shown: L / km, л / км, l / km
  const L = t('fuel.unitL')
  const KM = t('fuel.unitKm')
  const money = (amount: number) => (masked ? MASK : formatListAmount(amount, base, base))
  const day = (date: string) => formatShortDate(date, i18n.language)
  const month = (key: string) => formatMonthName(parseDateString(`${key}-01`), i18n.language, 'short')

  if (!vehicle) {
    return (
      <div className="flex flex-col gap-5 w-full max-w-[640px] mx-auto">
        <PageHeader title={t('fuel.title')} back={{ label: t('common.back') }} />
        <div className="empty">
          <span className="empty-ico">
            <CarFront size={24} strokeWidth={1.75} />
          </span>
          <p className="t-head text-ink">{t('fuel.emptyTitle')}</p>
          <p className="t-sub">{t('fuel.emptyText')}</p>
          <Button onClick={() => setVehicleOpen(null)}>
            <Plus size={18} strokeWidth={2} aria-hidden="true" />
            {t('fuel.newVehicle')}
          </Button>
        </div>
        <VehiclePopUp isOpen={vehicleOpen !== undefined} onClose={() => setVehicleOpen(undefined)} onCreated={(v) => pick(v.id)} />
      </div>
    )
  }

  const details = [
    [vehicle.brand, vehicle.model].filter(Boolean).join(' '),
    t(`fuel.type_${vehicle.fuelType}`),
    vehicle.registration,
  ]
    .filter(Boolean)
    .join(' · ')

  // ── Consumption: confirmed first; an estimate only when labelled as one ──
  const consumption = stats.confirmed ?? null
  const estimate = stats.estimated

  const tiles: { label: string; value: string; sub?: string }[] = [
    { label: t('fuel.totalSpent'), value: money(stats.totalCost), sub: t('fuel.fills', { count: stats.fills }) },
    { label: t('fuel.totalLiters'), value: `${formatNumber(stats.totalLiters)} ${L}` },
    { label: t('fuel.totalDistance'), value: `${formatNumber(stats.totalDistance)} ${KM}` },
    {
      label: t('fuel.avgPrice'),
      value: stats.averagePrice === null ? '—' : masked ? MASK : `${formatAmount(stats.averagePrice, base)}`,
      sub: t('fuel.perLiter'),
    },
    {
      label: t('fuel.costPerKm'),
      value: consumption ? (masked ? MASK : formatAmount(consumption.costPerKm, base)) : '—',
      sub: consumption ? t('fuel.confirmed') : t('fuel.needsTwoFull'),
    },
    {
      label: t('fuel.efficiency'),
      value: consumption ? `${one(consumption.kmPerLiter)} ${KM}/${L}` : '—',
      sub: consumption ? t('fuel.confirmed') : t('fuel.needsTwoFull'),
    },
  ]

  // Newest first in the list
  const history = [...analysis.rows].reverse()

  const statusOf = (row: FuelRow) => {
    if (row.issue === 'odometerBackwards') return <span className="pill warn"><TriangleAlert size={12} strokeWidth={2.25} aria-hidden="true" />{t('fuel.issueBackwards')}</span>
    if (row.issue === 'zeroDistance') return <span className="pill warn"><TriangleAlert size={12} strokeWidth={2.25} aria-hidden="true" />{t('fuel.issueZero')}</span>
    if (row.interval) return <span className="pill ok">{one(row.interval.consumption)} {L}/100</span>
    if (row.isBaseline) return <span className="pill neutral">{t('fuel.startPoint')}</span>
    if (row.beforeBaseline) return <span className="pill neutral">{t('fuel.noBaseline')}</span>
    return row.entry.isFull ? null : <span className="pill neutral">{t('fuel.waitsForFull')}</span>
  }

  return (
    <div className="flex flex-col gap-4 w-full max-w-[640px] mx-auto">
      <PageHeader
        title={t('fuel.title')}
        back={{ label: t('common.back') }}
        action={
          <GlassIconButton label={t('fuel.newVehicle')} onClick={() => setVehicleOpen(null)}>
            <Plus size={22} strokeWidth={1.75} />
          </GlassIconButton>
        }
      />

      {active.length > 1 && (
        <div className="chips" role="group" aria-label={t('fuel.vehicles')}>
          {active.map((v) => (
            <button key={v.id} type="button" className={`chip${v.id === vehicle.id ? ' on' : ''}`} aria-pressed={v.id === vehicle.id} onClick={() => pick(v.id)}>
              {v.name}
            </button>
          ))}
        </div>
      )}

      {/* The car, and the one thing done most: a refuel */}
      <section className="scard vcard">
        <div className="vcard-top">
          <span className="vcard-ico" aria-hidden="true">
            <CarFront size={22} strokeWidth={1.75} />
          </span>
          <span className="flex flex-col min-w-0 flex-1">
            <span className="t-head text-ink clip">{vehicle.name}</span>
            {details && <span className="t-sub clip">{details}</span>}
          </span>
          <button type="button" className="iconbtn filled" aria-label={t('fuel.editVehicle')} onClick={() => setVehicleOpen(vehicle)}>
            <Pencil size={18} strokeWidth={1.75} />
          </button>
        </div>
        <Button size="lg" fullWidth onClick={() => setRefuelOpen(null)}>
          <Fuel size={20} strokeWidth={1.75} aria-hidden="true" />
          {t('fuel.refuel')}
        </Button>
      </section>

      {/* What the car uses: measured full to full, or clearly an estimate */}
      <section className="scard gap-2" aria-label={t('fuel.consumption')}>
        <div className="scard-head">
          <span className="t-cap">{t('fuel.avgConsumption')}</span>
          {consumption ? (
            <span className="pill ok">{t('fuel.confirmed')}</span>
          ) : estimate ? (
            <span className="pill warn">{t('fuel.estimated')}</span>
          ) : null}
        </div>
        {consumption ? (
          <>
            <span className="hero-num">
              {one(consumption.consumption)} <span className="cur">{L}/100 {KM}</span>
            </span>
            <span className="t-sub">
              {t('fuel.confirmedOver', { km: formatNumber(consumption.distance), liters: formatNumber(consumption.liters) })}
            </span>
            {estimate && <span className="t-cap">{t('fuel.estimateAside', { value: one(estimate.consumption) })}</span>}
          </>
        ) : estimate ? (
          <>
            <span className="hero-num">
              ≈ {one(estimate.consumption)} <span className="cur">{L}/100 {KM}</span>
            </span>
            <span className="t-sub">{t('fuel.estimateOnly')}</span>
          </>
        ) : (
          <>
            <span className="hero-num text-ink-2">—</span>
            <span className="t-sub">{t('fuel.noData')}</span>
          </>
        )}
      </section>

      <div className="tiles ftiles">
        {tiles.map((tile) => (
          <div key={tile.label} className="ktile">
            <span className="t-cap">{tile.label}</span>
            <span className={`ktile-val${masked && tile.value === MASK ? ' masked' : ''}`}>{tile.value}</span>
            {tile.sub && <span className="t-cap">{tile.sub}</span>}
          </div>
        ))}
      </div>

      <FuelBars
        title={t('fuel.chartConsumption')}
        caption={t('fuel.chartConsumptionCap')}
        empty={t('fuel.noData')}
        bars={analysis.intervals.map((i) => ({ key: i.endId, label: day(i.endDate), value: i.consumption, text: `${one(i.consumption)} ${L}/100` }))}
      />
      <FuelBars
        title={t('fuel.chartPrice')}
        empty={t('fuel.noFills')}
        tone="warm"
        bars={analysis.rows.map((row) => ({
          key: row.entry.id,
          label: day(row.entry.date),
          value: row.entry.pricePerLiter,
          text: masked ? MASK : `${formatAmount(row.entry.pricePerLiter, base)}/${L}`,
        }))}
      />
      <FuelBars
        title={t('fuel.chartMonthlyCost')}
        empty={t('fuel.noFills')}
        bars={months.map((m) => ({ key: m.month, label: month(m.month), value: m.cost, text: money(m.cost) }))}
      />
      <FuelBars
        title={t('fuel.chartMonthlyDistance')}
        empty={t('fuel.noFills')}
        bars={months.map((m) => ({ key: m.month, label: month(m.month), value: m.distance, text: `${formatNumber(m.distance)} ${KM}` }))}
      />
      <FuelBars
        title={t('fuel.chartCostPerKm')}
        caption={t('fuel.chartConsumptionCap')}
        empty={t('fuel.noData')}
        tone="warm"
        bars={analysis.intervals.map((i) => ({
          key: i.endId,
          label: day(i.endDate),
          value: i.costPerKm,
          text: masked ? MASK : `${formatAmount(i.costPerKm, base)}/${KM}`,
        }))}
      />

      <section className="flex flex-col gap-2" aria-label={t('fuel.history')}>
        <h2 className="t-over px-4">{t('fuel.history')}</h2>
        {history.length === 0 ? (
          <p className="fsec-cap">{t('fuel.noFills')}</p>
        ) : (
          <div className="fgroup">
            {history.map((row) => {
              const r = row.entry
              return (
                <button key={r.id} type="button" className="frow tall fill-row" onClick={() => setRefuelOpen(own.find((x) => x.id === r.id) ?? null)}>
                  <span className={`fill-type${r.isFull ? ' full' : ''}`} aria-label={r.isFull ? t('fuel.fullTank') : t('fuel.partial')}>
                    {r.isFull ? t('fuel.fullShort') : t('fuel.partialShort')}
                  </span>
                  <span className="frow-main">
                    <span className="frow-title">
                      {day(r.date)} · {r.time}
                    </span>
                    <span className="frow-sub">
                      {[
                        `${formatNumber(r.odometer)} ${KM}`,
                        row.distanceSincePrevious !== null ? `+${formatNumber(row.distanceSincePrevious)} ${KM}` : null,
                        `${formatNumber(r.liters)} ${L} × ${masked ? MASK : formatNumber(r.pricePerLiter)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="plan-end">
                    <span className={`amt${masked ? ' masked' : ''}`}>{money(r.amount)}</span>
                    {statusOf(row)}
                  </span>
                </button>
              )
            })}
          </div>
        )}
        <p className="fsec-cap">{t('fuel.howItWorks')}</p>
      </section>

      <RefuelPopUp isOpen={refuelOpen !== undefined} onClose={() => setRefuelOpen(undefined)} vehicle={vehicle} refuel={refuelOpen ?? undefined} />
      <VehiclePopUp
        isOpen={vehicleOpen !== undefined}
        onClose={() => setVehicleOpen(undefined)}
        vehicle={vehicleOpen ?? undefined}
        onCreated={(v) => pick(v.id)}
      />
    </div>
  )
}
