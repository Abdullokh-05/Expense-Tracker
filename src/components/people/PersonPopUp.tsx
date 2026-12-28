import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Person, PersonKind } from '@/types'
import { useAppStore } from '@/store/appStore'
import { useAccountStore } from '@/store/accountStore'
import { useCategoryStore } from '@/store/categoryStore'
import { usePeopleStore } from '@/store/peopleStore'
import { useTransactionStore } from '@/store/transactionStore'
import { getConverter } from '@/store/ratesStore'
import { getCategoryName } from '@/lib/categories'
import { accountFullName, paymentMethodOf } from '@/lib/accounts'
import { payables, receivables, type Debt } from '@/lib/sharing'
import { formatAmount, formatShortDate, parseMoneyInput, roundMoney, sanitizeMoneyInput, todayDate } from '@/lib/utils'
import { PopUp } from '@/components/ui/PopUp'
import { Button } from '@/components/ui/Button'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { toast } from '@/components/ui/Toast'

interface PersonPopUpProps {
  isOpen: boolean
  onClose: () => void
  person?: Person
}

// The debt being settled from here: one of theirs to the user, or the user's to them
type Settling = { debt: Debt; direction: 'in' | 'out' }

// One person: their name and kind, what they owe on each bill and what the user owes them.
// Record payment / Pay back settle a bill in one step: the money goes into (or out of) an
// account, linked to that bill, as a reimbursement or a paying-back, never income or spending.
export const PersonPopUp: React.FC<PersonPopUpProps> = ({ isOpen, onClose, person }) => {
  const { t, i18n } = useTranslation()
  const settings = useAppStore((s) => s.settings)
  const accounts = useAccountStore((s) => s.accounts).filter((a) => !a.isArchived)
  const categories = useCategoryStore((s) => s.categories)
  const { addPerson, editPerson } = usePeopleStore()
  const { transactions, addTransaction } = useTransactionStore()

  const [name, setName] = useState('')
  const [kind, setKind] = useState<PersonKind>('other')
  const [settling, setSettling] = useState<Settling | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payAccountId, setPayAccountId] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setName(person?.name ?? '')
    setKind(person?.kind ?? 'other')
    setSettling(null)
  }, [isOpen, person])

  const owesMe = person ? receivables(transactions).filter((d) => d.personId === person.id && d.status !== 'settled') : []
  const iOwe = person ? payables(transactions).filter((d) => d.personId === person.id && d.status !== 'settled') : []

  const billOf = (id: string) => transactions.find((txn) => txn.id === id)
  const billLabel = (id: string) => {
    const bill = billOf(id)
    if (!bill) return '?'
    return bill.note || getCategoryName(categories.find((c) => c.id === bill.categoryId), t)
  }
  const money = (debt: Debt, value: number) => formatAmount(value, billOf(debt.expenseId)?.currency ?? settings.baseCurrency)

  const startSettling = (debt: Debt, direction: 'in' | 'out') => {
    const bill = billOf(debt.expenseId)
    setSettling({ debt, direction })
    setPayAmount(String(debt.outstanding))
    // An account in the bill's currency, the default one first
    const sameCurrency = accounts.filter((a) => a.currency === (bill?.currency ?? settings.baseCurrency))
    setPayAccountId((sameCurrency.find((a) => a.isDefault) ?? sameCurrency[0] ?? accounts[0])?.id ?? '')
  }

  const save = async () => {
    if (!name.trim()) return toast.error(t('share.nameRequired'))
    setBusy(true)
    try {
      if (person) await editPerson(person.id, { name: name.trim(), kind })
      else await addPerson(name.trim(), kind)
      toast.success(person ? t('settings.saved') : t('share.personAdded'))
      onClose()
    } catch {
      toast.error(t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  // The money that settles the bill: into the account (reimbursement) or out of it (paying back)
  const settle = async () => {
    if (!settling || !person) return
    const amount = parseMoneyInput(payAmount, { allowNegative: false })
    const account = accounts.find((a) => a.id === payAccountId)
    if (!amount || amount <= 0) return toast.error(t('transaction.amountRequired'))
    if (!account) return toast.error(t('transaction.accountRequired'))
    const base = settings.baseCurrency
    const rate = account.currency === base ? 1 : getConverter()(1, account.currency, base)
    if (rate === null) return toast.error(t('transaction.rateUnavailable'))
    const incoming = settling.direction === 'in'
    const label = `${incoming ? t('share.kind_reimbursement') : t('share.paidBackTo', { name: person.name })} · ${billLabel(settling.debt.expenseId)}`
    setBusy(true)
    try {
      await addTransaction({
        userId: settings.userId,
        type: incoming ? 'income' : 'expense',
        status: 'confirmed',
        amount,
        currency: account.currency,
        amountInBaseCurrency: roundMoney(amount * rate),
        exchangeRate: rate,
        categoryId: null,
        subcategoryId: null,
        accountId: account.id,
        toAccountId: null,
        toAmount: null,
        date: todayDate(),
        note: label,
        noteOriginal: label,
        noteLanguage: null,
        translationConfidence: null,
        paymentMethod: paymentMethodOf(account),
        recurringTransactionId: null,
        personId: person.id,
        settlesId: settling.debt.expenseId,
        ...(incoming ? { incomeKind: 'reimbursement' as const } : { isSettlement: true }),
      })
      const left = roundMoney(settling.debt.outstanding - amount)
      toast.success(left > 0 ? t('share.partlySettled', { amount: money(settling.debt, left) }) : t('share.settled'))
      setSettling(null)
    } catch {
      toast.error(t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  const debtRow = (debt: Debt, direction: 'in' | 'out') => (
    <div key={`${direction}-${debt.expenseId}`} className="frow col">
      <div className="flex items-center gap-3 min-w-0">
        <span className="frow-main">
          <span className="frow-title">{billLabel(debt.expenseId)}</span>
          <span className="frow-sub">
            {formatShortDate(debt.date, i18n.language)} · {t(`share.status_${debt.status}`)}
            {debt.settled > 0 ? ` · ${t('share.paidSoFar', { amount: money(debt, debt.settled) })}` : ''}
          </span>
        </span>
        <span className={`amt${direction === 'in' ? ' in' : ''}`}>{money(debt, debt.outstanding)}</span>
      </div>
      {settling?.debt.expenseId === debt.expenseId && settling.direction === direction ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <span className="input">
              <input
                inputMode="decimal"
                value={payAmount}
                aria-label={t('transaction.amount')}
                onChange={(e) => setPayAmount(sanitizeMoneyInput(e.target.value))}
              />
            </span>
            <span className="input">
              <select value={payAccountId} aria-label={t('transaction.account')} onChange={(e) => setPayAccountId(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountFullName(a)}
                  </option>
                ))}
              </select>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" onClick={() => setSettling(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" loading={busy} onClick={settle}>
              {direction === 'in' ? t('share.received') : t('share.paidBack')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="tinted" size="sm" onClick={() => startSettling(debt, direction)}>
          {direction === 'in' ? t('share.recordPayment') : t('share.payBackButton')}
        </Button>
      )}
    </div>
  )

  return (
    <PopUp
      isOpen={isOpen}
      onClose={onClose}
      title={person ? person.name : t('share.newPersonTitle')}
      footer={
        <Button size="lg" fullWidth onClick={save} loading={busy && !settling}>
          {t('common.save')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="field">
          <span className="field-label">{t('share.name')}</span>
          <span className="input">
            <input value={name} maxLength={40} placeholder={t('share.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
          </span>
        </label>
        <SegmentedControl<PersonKind>
          label={t('share.personKind')}
          value={kind}
          onChange={setKind}
          options={(['family', 'friend', 'other'] as PersonKind[]).map((k) => ({ value: k, label: t(`share.personKind_${k}`) }))}
        />

        {owesMe.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="t-over px-1">{t('share.owesYou', { name: person?.name ?? '' })}</h3>
            <div className="fgroup">{owesMe.map((debt) => debtRow(debt, 'in'))}</div>
          </section>
        )}
        {iOwe.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="t-over px-1">{t('share.youOwe', { name: person?.name ?? '' })}</h3>
            <div className="fgroup">{iOwe.map((debt) => debtRow(debt, 'out'))}</div>
          </section>
        )}
        {person && owesMe.length === 0 && iOwe.length === 0 && <p className="t-sub">{t('share.allSquare')}</p>}

        {person && (
          <button
            type="button"
            className="btn ghost text-danger-text self-center"
            onClick={async () => {
              await editPerson(person.id, { isArchived: !person.isArchived })
              onClose()
            }}
          >
            {person.isArchived ? t('share.restorePerson') : t('share.hidePerson')}
          </button>
        )}
      </div>
    </PopUp>
  )
}
