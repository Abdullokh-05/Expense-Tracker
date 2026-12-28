import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { Refuel, Vehicle } from '@/types'
import { useAccountStore } from '@/store/accountStore'
import { useVehicleStore } from '@/store/vehicleStore'
import { accountFullName } from '@/lib/accounts'
import { litersFor, odometerBounds } from '@/lib/fuel'
import { currencySymbol, formatNumber, parseMoneyInput, roundMoney, sanitizeMoneyInput, todayDate } from '@/lib/utils'
import { PopUp } from '@/components/ui/PopUp'
import { ConfirmDialog } from '@/components/ui/BottomSheet'
import { Button } from '@/components/ui/Button'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { toast } from '@/components/ui/Toast'

interface RefuelPopUpProps {
  isOpen: boolean
  onClose: () => void
  vehicle: Vehicle
  // Edits this fill; without it a new one is added
  refuel?: Refuel
}

// "14:05" for now, in Tashkent's day like the rest of the app's dates
function nowTime(): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
}

const digitsOnly = (text: string) => text.replace(/[^\d]/g, '').slice(0, 8)
const toNumber = (text: string) => parseMoneyInput(text, { allowNegative: false }) ?? 0

// A visit to the pump: full tank or partial first (it decides how consumption is measured),
// then when, the odometer, and the money. Litres follow from the amount and the price; typing
// the litres instead works out the price. Saving also records (or updates) the expense.
export const RefuelPopUp: React.FC<RefuelPopUpProps> = ({ isOpen, onClose, vehicle, refuel }) => {
  const { t } = useTranslation()
  const allAccounts = useAccountStore((s) => s.accounts)
  const { refuels, saveRefuel, removeRefuel } = useVehicleStore()

  const [isFull, setIsFull] = useState(true)
  const [date, setDate] = useState(todayDate())
  const [time, setTime] = useState('12:00')
  const [odometer, setOdometer] = useState('')
  const [amount, setAmount] = useState('')
  const [price, setPrice] = useState('')
  const [liters, setLiters] = useState('')
  const [accountId, setAccountId] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const accounts = allAccounts.filter((a) => !a.isArchived || a.id === refuel?.accountId)
  const own = useMemo(() => refuels.filter((r) => r.vehicleId === vehicle.id), [refuels, vehicle.id])
  // The newest fill of this car, for sensible starting values
  const latest = useMemo(
    () => [...own].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))[0],
    [own]
  )

  useEffect(() => {
    if (!isOpen) return
    const active = allAccounts.filter((a) => !a.isArchived)
    setIsFull(refuel?.isFull ?? true)
    setDate(refuel?.date ?? todayDate())
    setTime(refuel?.time ?? nowTime())
    setOdometer(refuel ? String(refuel.odometer) : '')
    setAmount(refuel ? String(refuel.amount) : '')
    // The last price is usually still right
    setPrice(refuel ? String(refuel.pricePerLiter) : latest ? String(latest.pricePerLiter) : '')
    setLiters(refuel ? String(refuel.liters) : '')
    setAccountId(refuel?.accountId ?? latest?.accountId ?? active.find((a) => a.isDefault)?.id ?? active[0]?.id ?? '')
    setNote(refuel?.note ?? '')
    setDeleting(false)
  }, [isOpen, refuel]) // oxlint-disable-line react-hooks/exhaustive-deps -- reset only when it opens

  // Amount and price decide the litres…
  const changeAmount = (text: string) => {
    const next = sanitizeMoneyInput(text)
    setAmount(next)
    const l = litersFor(toNumber(next), toNumber(price))
    if (l > 0) setLiters(String(l))
  }
  const changePrice = (text: string) => {
    const next = sanitizeMoneyInput(text)
    setPrice(next)
    const l = litersFor(toNumber(amount), toNumber(next))
    if (l > 0) setLiters(String(l))
  }
  // …and litres typed by hand decide the price, so the three always agree
  const changeLiters = (text: string) => {
    const next = sanitizeMoneyInput(text)
    setLiters(next)
    const l = toNumber(next)
    const a = toNumber(amount)
    if (l > 0 && a > 0) setPrice(String(roundMoney(a / l)))
  }

  const account = accounts.find((a) => a.id === accountId)
  const symbol = currencySymbol(account?.currency ?? 'UZS').symbol
  const odo = Number(odometer)
  const bounds = odometerBounds(own, { date, time }, refuel?.id)
  const odoError =
    odometer && bounds.min !== null && odo < bounds.min
      ? t('fuel.odoTooLow', { km: formatNumber(bounds.min) })
      : odometer && bounds.max !== null && odo > bounds.max
        ? t('fuel.odoTooHigh', { km: formatNumber(bounds.max) })
        : null
  const odoHint = bounds.min !== null ? t('fuel.odoLast', { km: formatNumber(bounds.min) }) : t('fuel.odoFirst')
  const distance = odometer && bounds.min !== null && odo >= bounds.min ? odo - bounds.min : null

  const save = async () => {
    const a = toNumber(amount)
    const p = toNumber(price)
    const l = toNumber(liters)
    if (!odometer || !(odo > 0)) return toast.error(t('fuel.odoRequired'))
    if (odoError) return toast.error(odoError)
    if (!(a > 0)) return toast.error(t('transaction.amountRequired'))
    if (!(p > 0) || !(l > 0)) return toast.error(t('fuel.priceRequired'))
    if (!account) return toast.error(t('transaction.accountRequired'))
    setSaving(true)
    try {
      await saveRefuel(
        {
          vehicleId: vehicle.id,
          date,
          time,
          odometer: odo,
          amount: a,
          pricePerLiter: p,
          liters: l,
          isFull,
          note: note.trim() || null,
          accountId: account.id,
        },
        refuel?.id
      )
      toast.success(refuel ? t('settings.saved') : t('fuel.saved', { liters: formatNumber(l) }))
      onClose()
    } catch {
      toast.error(t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PopUp
        isOpen={isOpen}
        onClose={onClose}
        title={refuel ? t('fuel.editRefuel') : t('fuel.refuel')}
        subtitle={vehicle.name}
        footer={
          <Button size="lg" fullWidth onClick={save} loading={saving}>
            {t('common.save')}
          </Button>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          {/* Full or partial first: it decides how consumption is measured */}
          <div className="field">
            <SegmentedControl<'full' | 'partial'>
              label={t('fuel.fillType')}
              value={isFull ? 'full' : 'partial'}
              onChange={(next) => setIsFull(next === 'full')}
              options={[
                { value: 'full', label: t('fuel.fullTank') },
                { value: 'partial', label: t('fuel.partial') },
              ]}
            />
            <span className="t-cap">{isFull ? t('fuel.fullHint') : t('fuel.partialHint')}</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              <span className="field-label">{t('add.date')}</span>
              <span className="input">
                <input type="date" value={date} max={todayDate()} onChange={(e) => e.target.value && setDate(e.target.value)} />
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t('fuel.time')}</span>
              <span className="input">
                <input type="time" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} />
              </span>
            </label>
          </div>

          <label className="field">
            <span className="field-label">{t('fuel.odometer')}</span>
            <span className={`input${odoError ? ' err' : ''}`}>
              <input inputMode="numeric" value={odometer} placeholder={bounds.min !== null ? String(bounds.min) : '0'} onChange={(e) => setOdometer(digitsOnly(e.target.value))} />
              <span className="suffix" aria-hidden="true">{t('fuel.unitKm')}</span>
            </span>
            <span className={`help${odoError ? ' err' : ''}`}>
              {odoError ?? (distance !== null ? t('fuel.sinceLast', { km: formatNumber(distance) }) : odoHint)}
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              <span className="field-label">{t('fuel.paid')}</span>
              <span className="input">
                <input inputMode="decimal" value={amount} placeholder="0" onChange={(e) => changeAmount(e.target.value)} />
                <span className="suffix" aria-hidden="true">{symbol}</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t('fuel.pricePerLiter')}</span>
              <span className="input">
                <input inputMode="decimal" value={price} placeholder="0" onChange={(e) => changePrice(e.target.value)} />
                <span className="suffix" aria-hidden="true">/{t('fuel.unitL')}</span>
              </span>
            </label>
          </div>

          <label className="field">
            <span className="field-label">{t('fuel.liters')}</span>
            <span className="input">
              <input inputMode="decimal" value={liters} placeholder="0" onChange={(e) => changeLiters(e.target.value)} />
              <span className="suffix" aria-hidden="true">{t('fuel.unitL')}</span>
            </span>
            <span className="help">{t('fuel.litersHint')}</span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              <span className="field-label">{t('transaction.account')}</span>
              <span className="input">
                <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountFullName(a)}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t('fuel.note')}</span>
              <span className="input">
                <input value={note} maxLength={80} placeholder={t('fuel.notePlaceholder')} onChange={(e) => setNote(e.target.value)} />
              </span>
            </label>
          </div>

          {refuel && (
            <button type="button" className="btn ghost text-danger-text self-center" onClick={() => setDeleting(true)}>
              <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
              {t('fuel.deleteRefuel')}
            </button>
          )}
        </form>
      </PopUp>

      <ConfirmDialog
        isOpen={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          if (!refuel) return
          try {
            await removeRefuel(refuel.id)
            toast.success(t('fuel.deleted'))
            onClose()
          } catch {
            toast.error(t('common.error'))
          }
        }}
        title={t('fuel.deleteTitle')}
        description={t('fuel.deleteText')}
        confirmLabel={t('common.delete')}
        danger
      />
    </>
  )
}
