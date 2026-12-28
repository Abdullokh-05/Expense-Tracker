import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Bookmark,
  Calendar,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Delete,
  Pencil,
  Plus,
  Repeat,
  StickyNote,
  Fuel,
  Gift,
  HandCoins,
  Landmark,
  Link2,
  UserPlus,
  Users,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import type { Account, Category, CategoryKind, IncomeKind, RecurringFrequency, Share, Transaction, TransactionTemplate, TransactionType } from '@/types'
import { BottomSheet, ConfirmDialog } from '@/components/ui/BottomSheet'
import { Button } from '@/components/ui/Button'
import { Switch } from '@/components/ui/Switch'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { toast } from '@/components/ui/Toast'
import { AccountIcon } from '@/components/accounts/AccountCard'
import { CategoryEditPopUp } from '@/components/categories/CategoryEditPopUp'
import { TransferCards } from '@/components/transactions/TransferCards'
import { FREQUENCIES } from '@/lib/upcoming'
import { useAppStore } from '@/store/appStore'
import { useCategoryStore } from '@/store/categoryStore'
import { useTransactionStore } from '@/store/transactionStore'
import { useRecurringStore } from '@/store/recurringStore'
import { useAccountStore } from '@/store/accountStore'
import { useTemplateStore } from '@/store/templateStore'
import { useVehicleStore } from '@/store/vehicleStore'
import { usePeopleStore } from '@/store/peopleStore'
import { receivables, splitEqually } from '@/lib/sharing'
import { useUiStore } from '@/store/uiStore'
import { useConverter, useRatesStore } from '@/store/ratesStore'
import { suggestCategory } from '@/db/operations'
import { frequentCategories, getCategoryKind, getCategoryName, subcategoriesOf } from '@/lib/categories'
import { accountFullName, accountColor, accountLook, accountTypeLabel, getAccountBalances, paymentMethodOf } from '@/lib/accounts'
import { formatRateLine } from '@/lib/rates'
import { useWideScreen } from '@/lib/useWideScreen'
import {
  addDays,
  advanceByFrequency,
  currencySymbol,
  formatAmount,
  formatDayLabel,
  formatShortDate,
  MASK,
  MONEY_DECIMALS,
  parseMoneyInput,
  roundMoney,
  sanitizeMoneyInput,
  todayDate,
} from '@/lib/utils'

interface AddTransactionSheetProps {
  isOpen: boolean
  onClose: () => void
  // When set, the sheet edits this transaction instead of adding a new one
  transaction?: Transaction
  prefilledCategory?: string
  prefilledType?: TransactionType
  onSaved?: () => void
}

// The account picked last time is offered first next time
const LAST_ACCOUNT_KEY = 'xarajat-last-account'
// Longest amount the keypad takes, in digits
const MAX_DIGITS = 12
// How long a finger rests on a category before it opens for editing
const LONG_PRESS_MS = 500

// The sheet's screens: the form, and the lists its rows open (like pages pushed on top)
type View = 'form' | 'category' | 'account' | 'date' | 'repeat' | 'templates' | 'payer' | 'split' | 'kind' | 'from' | 'settles'
// Money coming in, in the order the list shows them
const INCOME_KINDS: IncomeKind[] = ['income', 'support', 'reimbursement', 'loan', 'other']
type Field = 'amount' | 'received'
// The category form opened over the sheet: a new category, a new subcategory or an edit
type CategoryForm = { category?: Category; parent?: Category }

// A cashback or fee typed as an amount, or as a percent of the entry's amount
type ExtraUnit = 'money' | 'percent'
const UNIT_KEY = 'xarajat-extra-unit-'
function readUnit(field: 'cashback' | 'fee'): ExtraUnit {
  try {
    return localStorage.getItem(UNIT_KEY + field) === 'percent' ? 'percent' : 'money'
  } catch {
    return 'money'
  }
}
function saveUnit(field: 'cashback' | 'fee', unit: ExtraUnit) {
  try {
    localStorage.setItem(UNIT_KEY + field, unit)
  } catch {
    // Not remembered this time
  }
}

// NaN while nothing is typed
const parseAmount = (text: string) => parseMoneyInput(text, { allowNegative: false }) ?? NaN
// Typed amounts keep a dot for decimals whatever the language shows; a comma works too, only
// one of them is taken, and no more than two digits after it
const cleanAmountInput = (text: string) => sanitizeMoneyInput(text)

// "45 000" or "2,99" as the amount is being typed, keeping a trailing decimal mark
function showTyped(raw: string, locale: string): string {
  if (!raw) return '0'
  const [whole, fraction] = raw.split('.')
  const grouped = (whole || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return fraction === undefined ? grouped : grouped + (locale.startsWith('en') ? '.' : ',') + fraction
}

function sizeClass(text: string): string {
  return text.length > 13 ? 'xlong' : text.length > 10 ? 'long' : ''
}

// One row of the form: an icon, a name, what's chosen and an arrow
const FormRow: React.FC<{
  icon: React.ReactNode
  title: string
  value?: React.ReactNode
  // red for what saving needs, amber for what can wait
  tone?: 'req' | 'later'
  onClick: () => void
}> = ({ icon, title, value, tone, onClick }) => (
  <button type="button" className="frow" onClick={onClick}>
    {icon}
    <span className="frow-title">{title}</span>
    <span className={`frow-val${tone ? ` ${tone}` : ''}`}>{value}</span>
    <ChevronRight size={18} strokeWidth={2} className="frow-go" aria-hidden="true" />
  </button>
)

// Cashback or a bank fee: an amount typed in place, in money or as a percent (tap the unit to
// switch); a percent shows what it comes to
const ExtraRow: React.FC<{
  icon: React.ReactNode
  title: string
  value: string
  unit: ExtraUnit
  currency: string
  computed: string | null
  onFocus: () => void
  onChange: (value: string) => void
  onUnit: (unit: ExtraUnit) => void
  tone?: 'in'
}> = ({ icon, title, value, unit, currency, computed, onFocus, onChange, onUnit, tone }) => {
  const { t } = useTranslation()
  return (
    <div className="frow extra">
      <span className={`fico${tone === 'in' ? ' in' : ''}`} aria-hidden="true">
        {icon}
      </span>
      <span className="frow-main">
        <span className="frow-title">{title}</span>
        {computed && <span className="frow-sub num">{computed}</span>}
      </span>
      <input
        className="frow-input"
        inputMode="decimal"
        placeholder="0"
        value={value}
        aria-label={`${title}, ${unit === 'percent' ? '%' : currency}`}
        onFocus={onFocus}
        onChange={(e) => onChange(sanitizeMoneyInput(e.target.value))}
      />
      <button
        type="button"
        className="unit"
        aria-label={t('extras.switchUnit', { unit: unit === 'percent' ? currency : '%' })}
        onClick={() => onUnit(unit === 'percent' ? 'money' : 'percent')}
      >
        {unit === 'percent' ? '%' : currency}
      </button>
    </div>
  )
}

// A category's round icon in its colour
const CategoryIcon: React.FC<{ category?: Category; color?: string; small?: boolean }> = ({ category, color, small }) =>
  category ? (
    <span className={`cico${small ? ' sm' : ''}`} style={{ '--c': color ?? category.color } as React.CSSProperties} aria-hidden="true">
      {category.icon}
    </span>
  ) : (
    <span className={`cico unset${small ? ' sm' : ''}`} aria-hidden="true">?</span>
  )

// Add or edit an entry. The form reads top to bottom: the type, the amount, then rows for the
// account, category, date and repeat, and the note. A row opens its list inside the sheet;
// picking returns to the form. The keypad shows while the amount is being typed. Transfers
// move money between two accounts, converting when their currencies differ.
export const AddTransactionSheet: React.FC<AddTransactionSheetProps> = ({
  isOpen,
  onClose,
  transaction,
  prefilledCategory,
  prefilledType = 'expense',
  onSaved,
}) => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { settings } = useAppStore()
  const isEditing = Boolean(transaction)
  // A planned payment waiting to be paid: saving marks it paid, once it has an account
  const paying = transaction?.status === 'pending'
  // Wide screens type with a real keyboard, so they get a dialog without the keypad
  const wide = useWideScreen()
  // Phones use the keypad unless Settings asks for the phone's own keyboard
  const typed = wide || settings.amountInput === 'keyboard'

  const categories = useCategoryStore((s) => s.categories)
  const addCategory = useCategoryStore((s) => s.addCategory)
  const allAccounts = useAccountStore((s) => s.accounts)
  const loadRates = useRatesStore((s) => s.loadRates)
  const convert = useConverter()

  const transactions = useTransactionStore((s) => s.transactions)
  const masked = useUiStore((s) => s.amountsHidden)
  const addTransaction = useTransactionStore((s) => s.addTransaction)
  const editTransaction = useTransactionStore((s) => s.editTransaction)
  const removeTransaction = useTransactionStore((s) => s.removeTransaction)
  const recurring = useRecurringStore((s) => s.recurringTransactions)
  // The fill this expense belongs to, if it's one
  const linkedRefuel = useVehicleStore((s) => (transaction ? s.refuels.find((r) => r.transactionId === transaction.id) : undefined))
  const addRecurringTransaction = useRecurringStore((s) => s.addRecurringTransaction)
  const removeRecurringTransaction = useRecurringStore((s) => s.removeRecurringTransaction)
  const { templates, addTemplate, removeTemplate } = useTemplateStore()

  const [type, setType] = useState<TransactionType>(prefilledType)
  const [amount, setAmount] = useState('')
  const [accountId, setAccountId] = useState('')
  const [toAccountId, setToAccountId] = useState('')
  // Typed only when the two accounts of a transfer are in different currencies
  const [toAmount, setToAmount] = useState('')
  const [focus, setFocus] = useState<Field>('amount')
  // The keypad is up while an amount is being typed; a row tapped puts it away
  const [keypadOn, setKeypadOn] = useState(true)
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState('')
  const [view, setView] = useState<View>('form')
  // In the category list: the category whose subcategories are showing
  const [subParentId, setSubParentId] = useState<string | null>(null)
  const [date, setDate] = useState(todayDate())
  const [note, setNote] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [categoryForm, setCategoryForm] = useState<CategoryForm | undefined>(undefined)

  const [isRecurring, setIsRecurring] = useState(false)
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly')
  const [autoCreate, setAutoCreate] = useState(true)

  // Cashback received and the bank's fee, typed with the entry; each an amount or a percent of it
  const [cashback, setCashback] = useState('')
  // Each remembers its unit on the device: cashback is usually a percent, a fee often a sum
  const [cashbackUnit, setCashbackUnit] = useState<ExtraUnit>(() => readUnit('cashback'))
  const [fee, setFee] = useState('')
  const [feeUnit, setFeeUnit] = useState<ExtraUnit>(() => readUnit('fee'))

  // Who paid: the user (null), or a person; someone else paying moves none of the user's money
  const [payerId, setPayerId] = useState<string | null>(null)
  // …and the user will pay them back their share
  const [owedToPayer, setOwedToPayer] = useState(false)
  // How the bill splits; null = all the user's
  const [shares, setShares] = useState<Share[] | null>(null)
  // Money in: what kind, from whom, and (a reimbursement) which bill it settles
  const [incomeKind, setIncomeKind] = useState<IncomeKind>('income')
  const [fromPersonId, setFromPersonId] = useState<string | null>(null)
  const [settlesId, setSettlesId] = useState<string | null>(null)
  const [newPersonName, setNewPersonName] = useState('')
  const people = usePeopleStore((s) => s.people)
  const addPerson = usePeopleStore((s) => s.addPerson)

  const [saveAsTemplate, setSaveAsTemplate] = useState(false)
  // While on, tapping a template removes it instead of using it
  const [managingTemplates, setManagingTemplates] = useState(false)

  const [suggestedCat, setSuggestedCat] = useState<Category | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  // Synchronous guard: a double tap fires twice before isLoading has re-rendered
  const isSaving = useRef(false)
  const amountInputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  // An archived account or category stays selectable on the transaction that already uses it.
  // Accounts counted in the total come first, as on Home.
  const accounts = useMemo(() => {
    const usable = allAccounts.filter(
      (a) => !a.isArchived || a.id === transaction?.accountId || a.id === transaction?.toAccountId
    )
    return [...usable.filter((a) => a.includeInTotal), ...usable.filter((a) => !a.includeInTotal)]
  }, [allAccounts, transaction?.accountId, transaction?.toAccountId])
  const isTransfer = type === 'transfer'
  // In the order set in Settings › Categories
  const shownCategories = categories.filter(
    (c) => !c.parentId && getCategoryKind(c) === type && (!c.isArchived || c.id === transaction?.categoryId)
  )

  useEffect(() => {
    if (isOpen) {
      const active = allAccounts.filter((a) => !a.isArchived)
      const remembered = localStorage.getItem(LAST_ACCOUNT_KEY)
      // The account marked "default for new entries" wins over the one used last time
      const firstAccount = transaction
        ? (transaction.accountId ?? '')
        :
        active.find((a) => a.isDefault)?.id ??
        active.find((a) => a.id === remembered)?.id ??
        active[0]?.id ??
        ''

      setType(transaction?.type ?? prefilledType)
      setAmount(transaction ? String(transaction.amount) : '')
      setAccountId(firstAccount)
      // A transfer goes to the first other account counted in the total, if there is one
      const others = active.filter((a) => a.id !== firstAccount)
      setToAccountId(transaction?.toAccountId ?? (others.find((a) => a.includeInTotal) ?? others[0])?.id ?? '')
      setToAmount(transaction?.toAmount != null ? String(transaction.toAmount) : '')
      setFocus('amount')
      // A new entry starts with its amount; an edit shows the whole form
      setKeypadOn(!transaction)
      setSelectedCategoryId(transaction?.categoryId ?? prefilledCategory ?? '')
      setSelectedSubcategoryId(transaction?.subcategoryId ?? '')
      setView('form')
      setSubParentId(null)
      setDate(transaction?.date ?? todayDate())
      setNote(transaction?.note ?? '')
      setConfirmingDelete(false)
      setCategoryForm(undefined)
      setIsRecurring(false)
      setFrequency('monthly')
      setAutoCreate(true)
      setSaveAsTemplate(false)
      // An older entry may name who paid without linking them yet
      const payerByName = transaction?.paidBy
        ? usePeopleStore.getState().people.find((p) => p.name.toLowerCase() === transaction.paidBy!.trim().toLowerCase())?.id
        : undefined
      setPayerId(transaction?.isPhantom ? (transaction.payerId ?? payerByName ?? null) : null)
      setOwedToPayer(Boolean(transaction?.owedToPayer))
      const theirs = (transaction?.shares ?? []).filter((s) => s.personId !== null)
      setShares(theirs.length > 0 ? theirs : null)
      setIncomeKind(transaction?.incomeKind ?? 'income')
      setFromPersonId(transaction?.personId ?? null)
      setSettlesId(transaction?.settlesId ?? null)
      setNewPersonName('')
      setCashback('')
      setFee('')
      setManagingTemplates(false)
      setSuggestedCat(null)
      // Foreign-currency accounts need rates; fetch them if this session hasn't yet
      if (!useRatesStore.getState().rates) loadRates()
    }
    // Deliberately not re-run when the account list changes: that would wipe what was typed
  }, [isOpen, transaction, prefilledType, prefilledCategory]) // oxlint-disable-line react-hooks/exhaustive-deps

  // A category deleted while the sheet is open (long-press › Delete) is no longer picked
  useEffect(() => {
    if (selectedCategoryId && !categories.some((c) => c.id === selectedCategoryId)) {
      setSelectedCategoryId('')
      setSelectedSubcategoryId('')
    } else if (selectedSubcategoryId && !categories.some((c) => c.id === selectedSubcategoryId)) {
      setSelectedSubcategoryId('')
    }
    if (subParentId && !categories.some((c) => c.id === subParentId)) setSubParentId(null)
  }, [categories, selectedCategoryId, selectedSubcategoryId, subParentId])

  // Each screen starts at its top
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 })
  }, [view, subParentId])

  const account = accounts.find((a) => a.id === accountId)
  const toAccount = accounts.find((a) => a.id === toAccountId)

  // Every account's balance as it stands without this entry (an edited transfer would
  // otherwise count twice in "after")
  const balances = useMemo(
    () => getAccountBalances(accounts, transactions.filter((txn) => txn.id !== transaction?.id), settings.baseCurrency, convert),
    [accounts, transactions, transaction?.id, settings.baseCurrency, convert]
  )
  // Only an expense can be paid by someone else
  const phantom = payerId !== null && type === 'expense'
  const payer = phantom ? people.find((p) => p.id === payerId) : undefined
  const fromPerson = fromPersonId ? people.find((p) => p.id === fromPersonId) : undefined
  // Reimbursements and loans aren't earnings, so they need no income category
  const categoryShown = !(type === 'income' && (incomeKind === 'reimbursement' || incomeKind === 'loan'))
  const activePeople = people.filter((p) => !p.isArchived || p.id === payerId || p.id === fromPersonId)
  const personName = (id: string | null) => (id === null ? t('share.me') : people.find((p) => p.id === id)?.name ?? '?')
  // A phantom has no account, so it's in the main currency
  const currency = (!phantom && account?.currency) || settings.baseCurrency
  const base = settings.baseCurrency

  // Rate from the account's currency to the base currency. Saving needs a real one: recording
  // a foreign amount at a made-up rate of 1 would silently corrupt every total. Editing
  // without changing the currency keeps the rate the transaction was recorded at.
  const rate: number | null =
    currency === base
      ? 1
      : transaction && transaction.currency === currency
        ? transaction.exchangeRate
        : convert(1, currency, base)

  const parsedAmount = parseAmount(amount)
  const hasValidAmount = !isNaN(parsedAmount) && parsedAmount > 0
  // Others' parts of the bill; the user's is what's left of it
  const others = (shares ?? []).filter((s) => s.personId !== null)
  const myPart = roundMoney((parsedAmount || 0) - others.reduce((sum, s) => sum + s.amount, 0))
  // What leaves the user's account: the bill, less what friends paid themselves at the till
  const fromMyAccount = roundMoney((parsedAmount || 0) - others.filter((s) => s.paidDirectly).reduce((sum, s) => sum + s.amount, 0))

  // What arrives in the receiving account of a transfer: the same amount, or when the
  // currencies differ, what was typed, falling back to today's rate
  const crossCurrency = isTransfer && Boolean(toAccount) && toAccount!.currency !== currency
  const convertedToAmount =
    crossCurrency && hasValidAmount ? convert(parsedAmount, currency, toAccount!.currency) : null
  const typedToAmount = parseAmount(toAmount)
  const receivedAmount: number | null = !crossCurrency
    ? parsedAmount
    : !isNaN(typedToAmount) && typedToAmount > 0
      ? typedToAmount
      : convertedToAmount === null
        ? null
        : roundMoney(convertedToAmount)

  // Cashback and fee in the account's currency: a percent is taken of the amount, rounded to tiyin.
  // Only for a new entry from one of the user's accounts (a transfer has a fee, no cashback).
  const extrasShown = !isEditing && !phantom && !paying
  const extraAmount = (text: string, unit: ExtraUnit) => {
    const value = parseMoneyInput(text, { allowNegative: false })
    if (value === null || value <= 0 || !hasValidAmount) return 0
    return unit === 'percent' ? roundMoney((parsedAmount * value) / 100) : value
  }
  const cashbackAmount = extrasShown && !isTransfer ? extraAmount(cashback, cashbackUnit) : 0
  const feeAmount = extrasShown ? extraAmount(fee, feeUnit) : 0

  const handleTypeChange = (next: TransactionType) => {
    setType(next)
    setFocus('amount')
    setSubParentId(null)
    // A category belongs to one kind; don't carry an expense category over to an income
    const current = categories.find((c) => c.id === selectedCategoryId)
    if (current && getCategoryKind(current) !== next) {
      setSelectedCategoryId('')
      setSelectedSubcategoryId('')
    }
    setSuggestedCat(null)
    if (next !== 'expense') {
      setPayerId(null)
      setShares(null)
    }
    if (next !== 'income') {
      setIncomeKind('income')
      setFromPersonId(null)
      setSettlesId(null)
    }
    if (next === 'transfer') {
      setIsRecurring(false)
      // The account picked for spending may also be the transfer's destination: move the destination
      if (accountId === toAccountId) setToAccountId(accounts.find((a) => a.id !== accountId && !a.isArchived)?.id ?? '')
    }
  }

  // Picking the account money goes to as the one it leaves swaps the two
  const pickFrom = (id: string) => {
    if (id === toAccountId) setToAccountId(accountId)
    setAccountId(id)
    setToAmount('')
  }

  const handleNoteChange = async (value: string) => {
    setNote(value)
    // Settings › Adding entries can turn the suggestion off
    if (value.trim().length > 2 && !isTransfer && settings.suggestCategory !== false) {
      const suggested = await suggestCategory(settings.userId, value)
      const top = suggested?.parentId ? categories.find((c) => c.id === suggested.parentId) ?? null : suggested
      setSuggestedCat(top && getCategoryKind(top) === type ? top : null)
    } else {
      setSuggestedCat(null)
    }
  }

  // "Saved · −45 000 soʻm · Transport", with Undo for something just added
  const announce = (saved: { amount: number; currency: string; type: TransactionType; what: string }, undo?: () => void) => {
    const signed = saved.type === 'expense' ? -saved.amount : saved.amount
    const message = `${undo ? t('add.saved') : paying ? t('add.markPaid') : t('add.updated')} · ${formatAmount(signed, saved.currency, { signed: saved.type === 'income' })} · ${saved.what}`
    if (undo) toast.success(message, { label: t('add.undo'), onClick: undo })
    else toast.success(message)
  }

  // "Машина › Бензин" for a category picked with one of its subcategories
  const categoryLabel = (categoryId: string, subcategoryId?: string) => {
    if (!categoryId) return t('transaction.noCategory')
    const name = getCategoryName(categories.find((c) => c.id === categoryId), t)
    const sub = subcategoryId ? categories.find((c) => c.id === subcategoryId) : undefined
    return sub ? `${name} › ${getCategoryName(sub, t)}` : name
  }

  const handleSave = async () => {
    if (isSaving.current) return
    // Nothing picked but the note suggested one: that one
    const finalCategoryId = selectedCategoryId || suggestedCat?.id || ''
    const finalSubcategoryId = selectedCategoryId ? selectedSubcategoryId : ''

    if (!hasValidAmount) {
      toast.error(t('transaction.amountRequired'))
      setKeypadOn(true)
      return
    }
    const realShares = type === 'expense' && others.length > 0 ? [{ personId: null, amount: myPart }, ...others] : null
    if (realShares && myPart < 0) {
      toast.error(t('share.tooMuch', { amount: formatAmount(parsedAmount, currency) }))
      openView('split')
      return
    }
    if (type === 'income' && incomeKind === 'reimbursement' && !fromPersonId) {
      toast.error(t('share.fromRequired'))
      openView('from')
      return
    }
    if (!phantom && !account) {
      toast.error(t('transaction.accountRequired'))
      return
    }
    if (isTransfer) {
      if (!toAccount || toAccount.id === account?.id) {
        toast.error(t('transaction.transferAccountsRequired'))
        return
      }
      if (receivedAmount === null) {
        toast.error(t('transaction.receivedAmountRequired'))
        return
      }
    }
    if (rate === null) {
      toast.error(t('transaction.rateUnavailable'))
      return
    }
    const tooMuch = (text: string, unit: ExtraUnit) => unit === 'percent' && (parseMoneyInput(text, { allowNegative: false }) ?? 0) > 100
    if (extrasShown && (tooMuch(cashback, cashbackUnit) || tooMuch(fee, feeUnit))) {
      toast.error(t('extras.percentTooHigh'))
      return
    }

    isSaving.current = true
    setIsLoading(true)
    try {
      const fields = {
        type,
        amount: parsedAmount,
        currency,
        amountInBaseCurrency: roundMoney(parsedAmount * rate),
        exchangeRate: rate,
        categoryId: isTransfer ? null : finalCategoryId || null,
        subcategoryId: isTransfer ? null : finalSubcategoryId || null,
        accountId: phantom ? null : account!.id,
        toAccountId: isTransfer ? toAccount!.id : null,
        toAmount: isTransfer ? receivedAmount : null,
        date,
        note: note.trim() || null,
        noteOriginal: note.trim() || null,
        paymentMethod: phantom ? null : paymentMethodOf(account!),
        isPhantom: phantom,
        paidBy: phantom ? (payer?.name ?? null) : null,
        payerId: phantom ? payerId : null,
        owedToPayer: phantom && owedToPayer,
        shares: realShares,
        incomeKind: type === 'income' && incomeKind !== 'income' ? incomeKind : null,
        personId: type === 'income' && incomeKind !== 'income' ? fromPersonId : null,
        settlesId: type === 'income' && incomeKind === 'reimbursement' ? settlesId : null,
      }
      const what = isTransfer
        ? `${account!.name} → ${toAccount!.name}`
        : `${categoryLabel(finalCategoryId, finalSubcategoryId)}${phantom ? ` · 👻 ${payer?.name ?? ''}` : ''}`

      // Repeat turned on: this entry starts a planned payment, the next one a period later
      const startPlanned = async () => {
        if (!isRecurring || type === 'transfer' || phantom) return null
        const rt = await addRecurringTransaction({
          userId: settings.userId,
          type,
          amount: parsedAmount,
          currency,
          categoryId: finalCategoryId || null,
          subcategoryId: finalSubcategoryId || null,
          accountId: account!.id,
          note: note.trim() || null,
          frequency,
          nextRunDate: advanceByFrequency(date, frequency),
          autoCreate,
          isActive: true,
          remindDaysBefore: 1,
        })
        return rt.id
      }

      if (transaction) {
        // An entry whose planned payment was deleted can start a new one
        const recurringTransactionId = planned?.id ?? (await startPlanned())
        await editTransaction(transaction.id, { ...fields, recurringTransactionId, ...(paying ? { status: 'confirmed' as const } : {}) })
        await syncReturns(transaction.id, realShares, transaction.shares ?? null, what)
        announce({ amount: parsedAmount, currency, type, what })
      } else {
        const recurringTransactionId = await startPlanned()

        const created = await addTransaction({
          ...fields,
          userId: settings.userId,
          status: 'confirmed',
          noteLanguage: null,
          translationConfidence: null,
          recurringTransactionId,
        })
        if (!phantom) localStorage.setItem(LAST_ACCOUNT_KEY, account!.id)
        // Money friends gave back into an account, linked to this bill (Undo takes it too)
        await syncReturns(created.id, realShares, null, what)
        if (saveAsTemplate && type !== 'transfer' && !phantom) await saveTemplate(finalCategoryId, finalSubcategoryId)
        // Cashback and the fee go in as their own entries on the same account
        const extras = account ? await addExtras(account, what) : []
        // Undo takes back the entry, its cashback and fee, and the repeat it started
        announce({ amount: parsedAmount, currency, type, what: [what, ...extrasSummary()].join(' · ') }, () => {
          removeTransaction(created.id)
          extras.forEach((id) => removeTransaction(id))
          if (recurringTransactionId) removeRecurringTransaction(recurringTransactionId)
        })
      }

      onSaved?.()
      onClose()
    } catch {
      toast.error(t('common.error'))
    } finally {
      isSaving.current = false
      setIsLoading(false)
    }
  }

  // The category cashback (income) or fees (expense) are filed under, made the first time.
  // Fixed ids, so two devices make the same one.
  const extraCategory = async (kind: 'income' | 'expense'): Promise<Category> => {
    const id = kind === 'income' ? 'def-cashback' : 'def-bankFee'
    const existing = categories.find((c) => c.id === id)
    if (existing) return existing
    return addCategory({
      id,
      userId: settings.userId,
      name: kind === 'income' ? t('extras.cashbackCategory') : t('extras.feeCategory'),
      icon: kind === 'income' ? '💸' : '🏦',
      color: kind === 'income' ? '#4C8A5A' : '#8E8E93',
      kind,
      isArchived: false,
    })
  }

  // Records the cashback and the fee typed with an entry; returns their ids for Undo
  const addExtras = async (from: Account, what: string): Promise<string[]> => {
    const ids: string[] = []
    const extraRate = from.currency === base ? 1 : rate ?? 1
    for (const [kind, value] of [['income', cashbackAmount], ['expense', feeAmount]] as const) {
      if (value <= 0) continue
      const category = await extraCategory(kind)
      const label = kind === 'income' ? t('extras.cashbackNote', { what }) : t('extras.feeNote', { what })
      const extra = await addTransaction({
        userId: settings.userId,
        type: kind,
        status: 'confirmed',
        amount: value,
        currency: from.currency,
        amountInBaseCurrency: roundMoney(value * extraRate),
        exchangeRate: extraRate,
        categoryId: category.id,
        subcategoryId: null,
        accountId: from.id,
        toAccountId: null,
        toAmount: null,
        date,
        note: label,
        noteOriginal: label,
        noteLanguage: null,
        translationConfidence: null,
        paymentMethod: paymentMethodOf(from),
        recurringTransactionId: null,
      })
      ids.push(extra.id)
    }
    return ids
  }

  // "+2 000 cashback", "−500 fee" for the saved message
  const extrasSummary = () => [
    ...(cashbackAmount > 0 ? [`+${formatAmount(cashbackAmount, currency)} ${t('extras.cashbackShort')}`] : []),
    ...(feeAmount > 0 ? [`−${formatAmount(feeAmount, currency)} ${t('extras.feeShort')}`] : []),
  ]

  // A friend who gave their part back into one of the user's accounts: that money goes in there
  // as a reimbursement linked to the bill, kept in step with it. Changing the account, the
  // amount or how they paid updates or removes it; the bill remembers its id.
  const syncReturns = async (expenseId: string, saved: Share[] | null, previous: Share[] | null, what: string) => {
    const before = (previous ?? []).filter((s) => s.personId !== null)
    const exists = (id: string | null | undefined) => Boolean(id && useTransactionStore.getState().transactions.some((x) => x.id === id))
    let changed = false
    const updated: Share[] = []
    for (const share of saved ?? []) {
      if (share.personId === null) {
        updated.push(share)
        continue
      }
      let returnId = before.find((s) => s.personId === share.personId)?.returnId ?? null
      const into = share.returnedTo && !share.paidDirectly ? allAccounts.find((a) => a.id === share.returnedTo) : undefined
      if (into && share.amount > 0) {
        const intoRate = into.currency === base ? 1 : convert(1, into.currency, base) ?? 1
        const label = `${t('share.kind_reimbursement')} · ${what}`
        const income = {
          type: 'income' as const,
          amount: share.amount,
          currency: into.currency,
          amountInBaseCurrency: roundMoney(share.amount * intoRate),
          exchangeRate: intoRate,
          categoryId: null,
          subcategoryId: null,
          accountId: into.id,
          toAccountId: null,
          toAmount: null,
          date,
          note: label,
          noteOriginal: label,
          paymentMethod: paymentMethodOf(into),
          incomeKind: 'reimbursement' as const,
          personId: share.personId,
          settlesId: expenseId,
        }
        if (exists(returnId)) await editTransaction(returnId!, income)
        else {
          const made = await addTransaction({
            ...income,
            userId: settings.userId,
            status: 'confirmed',
            noteLanguage: null,
            translationConfidence: null,
            recurringTransactionId: null,
          })
          returnId = made.id
          changed = true
        }
      } else if (returnId) {
        if (exists(returnId)) await removeTransaction(returnId)
        returnId = null
        changed = true
      }
      updated.push({ ...share, returnId })
    }
    // Someone taken out of the split takes their return with them
    for (const gone of before.filter((s) => s.returnId && !(saved ?? []).some((x) => x.personId === s.personId))) {
      if (exists(gone.returnId)) await removeTransaction(gone.returnId!)
    }
    if (changed) await editTransaction(expenseId, { shares: updated })
  }

  // Keeps the entry as it is filled in now, for one-tap reuse later
  const saveTemplate = async (categoryId: string, subcategoryId: string) => {
    if (type === 'transfer' || !account) return
    await addTemplate({
      userId: settings.userId,
      type,
      amount: parsedAmount,
      categoryId,
      subcategoryId: subcategoryId || null,
      accountId: account.id,
      note: note.trim() || null,
    })
  }

  const handleSaveTemplateFromEdit = async () => {
    if (!hasValidAmount || !selectedCategoryId) {
      toast.error(t('transaction.amountRequired'))
      return
    }
    try {
      await saveTemplate(selectedCategoryId, selectedSubcategoryId)
      toast.success(t('transaction.templateSaved'))
    } catch {
      toast.error(t('common.error'))
    }
  }

  // One tap on a template records it for today, from the account it was saved with
  const handleUseTemplate = async (template: TransactionTemplate) => {
    if (isSaving.current) return
    const templateAccount = allAccounts.find((a) => a.id === template.accountId && !a.isArchived)
    if (!templateAccount) {
      toast.error(t('transaction.templateAccountMissing'))
      return
    }
    const templateRate = convert(1, templateAccount.currency, base)
    if (templateRate === null) {
      toast.error(t('transaction.rateUnavailable'))
      return
    }

    isSaving.current = true
    setIsLoading(true)
    try {
      const created = await addTransaction({
        userId: settings.userId,
        type: template.type,
        status: 'confirmed',
        amount: template.amount,
        currency: templateAccount.currency,
        amountInBaseCurrency: roundMoney(template.amount * templateRate),
        exchangeRate: templateRate,
        categoryId: template.categoryId,
        subcategoryId: template.subcategoryId ?? null,
        accountId: templateAccount.id,
        toAccountId: null,
        toAmount: null,
        date: todayDate(),
        note: template.note,
        noteOriginal: template.note,
        noteLanguage: null,
        translationConfidence: null,
        paymentMethod: paymentMethodOf(templateAccount),
        recurringTransactionId: null,
      })
      announce(
        {
          amount: template.amount,
          currency: templateAccount.currency,
          type: template.type,
          what: template.note || categoryLabel(template.categoryId, template.subcategoryId ?? undefined),
        },
        () => removeTransaction(created.id)
      )
      onSaved?.()
      onClose()
    } catch {
      toast.error(t('common.error'))
    } finally {
      isSaving.current = false
      setIsLoading(false)
    }
  }

  const handleTemplateTap = async (template: TransactionTemplate) => {
    if (!managingTemplates) return handleUseTemplate(template)
    try {
      await removeTemplate(template.id)
    } catch {
      toast.error(t('common.error'))
    }
  }

  const handleDelete = async () => {
    if (!transaction) return
    try {
      await removeTransaction(transaction.id)
      toast.success(t('transaction.deleted'))
      onSaved?.()
      onClose()
    } catch {
      toast.error(t('common.error'))
    }
  }

  const pickPayer = (id: string | null) => {
    setPayerId(id)
    if (id !== null) setIsRecurring(false)
    // Back to the user: it needs an account again
    else if (!accountId) {
      const active = allAccounts.filter((a) => !a.isArchived)
      setAccountId(active.find((a) => a.isDefault)?.id ?? active[0]?.id ?? '')
    }
    backToForm()
  }

  // A new person from the name typed in a list; returns them
  const addTypedPerson = async () => {
    const name = newPersonName.trim()
    if (!name) return null
    const existing = people.find((p) => p.name.toLowerCase() === name.toLowerCase() && !p.isArchived)
    const person = existing ?? (await addPerson(name))
    setNewPersonName('')
    return person
  }

  // Bills this person owes on (before this entry), for a reimbursement to settle
  const openDebts = useMemo(() => {
    if (!fromPersonId) return []
    const others = transactions.filter((txn) => txn.id !== transaction?.id)
    return receivables(others).filter((d) => d.personId === fromPersonId && (d.status !== 'settled' || d.expenseId === settlesId))
  }, [fromPersonId, transactions, transaction?.id, settlesId])
  const settledBill = settlesId ? transactions.find((txn) => txn.id === settlesId) : undefined
  const billLabel = (id: string) => {
    const bill = transactions.find((txn) => txn.id === id)
    return bill ? bill.note || categoryLabel(bill.categoryId ?? '', bill.subcategoryId ?? undefined) : '?'
  }

  // ── Moving between the form and its lists ──
  const openView = (next: View) => {
    setKeypadOn(false)
    setManagingTemplates(false)
    // The category list opens on the picked category's subcategories, if it has any
    if (next === 'category') {
      const picked = categories.find((c) => c.id === selectedCategoryId)
      setSubParentId(picked && subcategoriesOf(categories, picked.id).length > 0 ? picked.id : null)
    }
    setView(next)
  }
  const backToForm = () => {
    setView('form')
    setSubParentId(null)
  }
  // From a category's subcategories, back goes to all categories first
  const goBack = () => (view === 'category' && subParentId ? setSubParentId(null) : backToForm())

  // ── Picking a category: one with subcategories opens them first ──
  const pickCategory = (categoryId: string, subcategoryId = '') => {
    setSelectedCategoryId(categoryId)
    setSelectedSubcategoryId(subcategoryId)
    backToForm()
  }

  const tapCategory = (category: Category) => {
    if (subcategoriesOf(categories, category.id).length > 0) {
      setSubParentId(category.id)
      if (view !== 'category') setView('category')
    } else pickCategory(category.id)
  }

  // A long press (or a right click) opens the category for editing instead of picking it
  const pressTimer = useRef<number | null>(null)
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const pressFired = useRef(false)
  const cancelPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
    pressTimer.current = null
  }
  const longPress = (open: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      pressFired.current = false
      pressStart.current = { x: e.clientX, y: e.clientY }
      cancelPress()
      pressTimer.current = window.setTimeout(() => {
        pressFired.current = true
        pressTimer.current = null
        open()
      }, LONG_PRESS_MS)
    },
    // Scrolling the list isn't a press
    onPointerMove: (e: React.PointerEvent) => {
      const start = pressStart.current
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancelPress()
    },
    onPointerUp: cancelPress,
    onPointerLeave: cancelPress,
    onPointerCancel: cancelPress,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault()
      cancelPress()
      pressFired.current = true
      open()
    },
  })
  // The click that ends a long press doesn't also pick the category
  const afterPress = (action: () => void) => () => {
    if (pressFired.current) {
      pressFired.current = false
      return
    }
    action()
  }

  // ── The keypad types into the amount, or into "Gets" when that is focused ──
  const field: Field = crossCurrency && focus === 'received' ? 'received' : 'amount'
  const press = (key: string) => {
    const current = field === 'received' ? toAmount : amount
    let next = current
    if (key === 'back') next = current.slice(0, -1)
    else if (key === '.') {
      if (current.includes('.')) return
      next = (current || '0') + '.'
    } else if (key === '000') {
      if (!current || current.includes('.')) return
      next = current + '000'
    } else {
      // Two digits at most after the decimal mark
      if (current.includes('.') && current.split('.')[1].length >= MONEY_DECIMALS) return
      next = current === '0' ? key : current + key
    }
    if (next.replace('.', '').length > MAX_DIGITS) return
    if (field === 'received') setToAmount(next)
    else setAmount(next)
  }

  // In keyboard mode the amount field is focused as the sheet opens
  useEffect(() => {
    if (isOpen && typed && !isEditing) setTimeout(() => amountInputRef.current?.focus(), 50)
  }, [isOpen, typed, isEditing])

  const close = () => onClose()
  // Settings › Categories (or the category's own page); what was typed here is left behind on purpose
  const manageCategories = (categoryId?: string) => {
    onClose()
    navigate(categoryId ? `/settings/categories/${categoryId}` : '/settings/categories')
  }

  // ── What shows ──
  const amountText = showTyped(amount, i18n.language)
  const sign = !amount || isTransfer ? '' : type === 'income' ? '+' : '−'
  const amountColor = !amount ? 'var(--ink-2)' : type === 'income' ? 'var(--in)' : type === 'expense' ? 'var(--danger-text)' : 'var(--ink)'
  const conversion =
    currency !== base
      ? rate === null
        ? null
        : `${hasValidAmount ? `≈ ${formatAmount(parsedAmount * rate, base)} · ` : ''}${formatRateLine(currency, base, rate)}`
      : ''
  // A transfer's rate reads per one unit of the currency that isn't the main one: "1 $ = 12 600 soʻm".
  // `perFrom` is how much of `to` one unit of `from` buys.
  const pairRate = (from: string, to: string, perFrom: number) =>
    from === base ? formatRateLine(to, from, 1 / perFrom) : formatRateLine(from, to, perFrom)

  const today = todayDate()
  const dateLabel =
    date === today ? t('common.today') : date === addDays(today, -1) ? t('common.yesterday') : formatShortDate(date, i18n.language)
  const repeatLabel = isRecurring ? t(`planned.every_${frequency}`) : t('add.off')
  const nextDate = advanceByFrequency(date, frequency)
  const typeLabel = (tx: TransactionType) =>
    tx === 'expense' ? t('transaction.expense') : tx === 'income' ? t('transaction.income') : t('transaction.transfer')
  const saveLabel = paying ? t('add.markPaid') : isTransfer && !isEditing ? t('transaction.transfer') : t('common.save')
  // Reimbursements and paying-backs linked to this bill: deleted with it
  const linkedPayments = transaction ? transactions.filter((txn) => txn.settlesId === transaction.id).length : 0
  // The planned payment this entry belongs to, if any
  const planned = transaction?.recurringTransactionId
    ? recurring.find((rt) => rt.id === transaction.recurringTransactionId)
    : undefined
  const formKind: CategoryKind = type === 'income' ? 'income' : 'expense'
  const typeTemplates = templates.filter((tpl) => tpl.type === type)
  const pickedCategory = categories.find((c) => c.id === selectedCategoryId)
  const pickedSub = selectedSubcategoryId ? categories.find((c) => c.id === selectedSubcategoryId) : undefined
  const subParent = subParentId ? categories.find((c) => c.id === subParentId) : undefined
  const categoryTitle = type === 'income' ? t('transaction.incomeSource') : t('transaction.category')
  const viewTitle: Record<View, string> = {
    form: paying ? t('add.payTitle') : isEditing ? t('add.editEntry') : t('add.newEntry'),
    category: subParent ? getCategoryName(subParent, t) : categoryTitle,
    account: t('transaction.account'),
    date: t('add.date'),
    repeat: t('add.repeat'),
    templates: t('transaction.templates'),
    payer: t('share.paidBy'),
    split: t('share.split'),
    kind: t('share.kind'),
    from: t('share.from'),
    settles: t('share.forBill'),
  }

  // ── The top bar: close or back, the screen's name, and one action ──
  const headAction =
    view === 'form' ? (
      isEditing ? (
        <button type="button" className="iconbtn filled danger" aria-label={t('transaction.delete')} onClick={() => setConfirmingDelete(true)}>
          <Trash2 size={18} strokeWidth={1.75} />
        </button>
      ) : !isTransfer ? (
        <button type="button" className="hpill" onClick={() => openView('templates')}>
          {t('transaction.templates')}
        </button>
      ) : (
        <span className="hpill-space" />
      )
    ) : view === 'category' ? (
      <button type="button" className="iconbtn filled" aria-label={t('common.edit')} title={t('common.edit')} onClick={() => manageCategories(subParent?.id)}>
        <Pencil size={18} strokeWidth={1.75} />
      </button>
    ) : view === 'templates' && typeTemplates.length > 0 ? (
      <button
        type="button"
        className={`iconbtn filled${managingTemplates ? ' on' : ''}`}
        aria-label={managingTemplates ? t('common.done') : t('common.edit')}
        aria-pressed={managingTemplates}
        onClick={() => setManagingTemplates(!managingTemplates)}
      >
        {managingTemplates ? <Check size={20} strokeWidth={2.25} /> : <Pencil size={18} strokeWidth={1.75} />}
      </button>
    ) : (
      <span className="hpill-space" />
    )

  const head = (
    <div className="sheet-head">
      {view === 'form' ? (
        <button type="button" className="iconbtn filled" aria-label={t('common.close')} onClick={close}>
          <X size={20} strokeWidth={1.75} />
        </button>
      ) : (
        <button type="button" className="iconbtn filled" aria-label={t('common.back')} onClick={goBack}>
          <ChevronLeft size={22} strokeWidth={2} />
        </button>
      )}
      <h2 className="sheet-title">{viewTitle[view]}</h2>
      {headAction}
    </div>
  )

  // ── The form ──
  const amountBlock = (
    <div
      className={`amt-block${keypadOn && focus === 'amount' && !typed ? ' active' : ''}`}
      aria-live="polite"
      onClick={() => {
        setFocus('amount')
        setKeypadOn(true)
      }}
    >
      <span className="cur-pill">{currency}</span>
      <span className="amt-main">
        {typed ? (
          <input
            ref={amountInputRef}
            className="amt-input"
            inputMode="decimal"
            enterKeyHint="done"
            placeholder="0"
            aria-label={t('transaction.amount')}
            value={amount}
            style={{ color: amountColor }}
            onChange={(e) => setAmount(cleanAmountInput(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSave()
            }}
          />
        ) : (
          <>
            <span className={`money-xl ${sizeClass(amountText)}`} style={{ color: amountColor }}>
              {sign}
              {amountText}
            </span>
            {keypadOn && focus === 'amount' && <span className="caret" aria-hidden="true" />}
          </>
        )}
      </span>
    </div>
  )

  const amountNote =
    conversion === null ? (
      <div className="amt-sub err">{t('transaction.rateUnavailable')}</div>
    ) : crossCurrency ? (
      <div className="amt-sub">
        {hasValidAmount && receivedAmount
          ? t('add.rateUsed', { rate: pairRate(currency, toAccount!.currency, receivedAmount / parsedAmount) })
          : (() => {
              const live = convert(1, currency, toAccount!.currency)
              return live ? t('add.rateDefault', { rate: pairRate(currency, toAccount!.currency, live) }) : t('transaction.receivedAmountRequired')
            })()}
      </div>
    ) : conversion ? (
      <div className="amt-sub">{conversion}</div>
    ) : null

  // In the TO card when the currencies differ: what arrives, typed or at today's rate
  const receivedSlot = crossCurrency ? (
    typed ? (
      <span className="tcard-recv">
        <span>{t('add.receives')}</span>
        <input
          inputMode="decimal"
          value={toAmount}
          placeholder={convertedToAmount === null ? '' : String(roundMoney(convertedToAmount))}
          aria-label={t('add.received')}
          onChange={(e) => setToAmount(cleanAmountInput(e.target.value))}
        />
      </span>
    ) : (
      <button
        type="button"
        className={`tcard-recv${keypadOn && focus === 'received' ? ' focus' : ''}`}
        aria-label={`${t('add.received')}: ${receivedAmount === null ? '—' : formatAmount(receivedAmount, toAccount!.currency)}`}
        aria-pressed={keypadOn && focus === 'received'}
        onClick={(e) => {
          e.stopPropagation()
          setFocus(focus === 'received' && keypadOn ? 'amount' : 'received')
          setKeypadOn(true)
        }}
      >
        <span>{t('add.receives')}</span>
        <span className="num">
          {toAmount
            ? formatAmount(parseAmount(toAmount), toAccount!.currency)
            : convertedToAmount === null
              ? '—'
              : formatAmount(convertedToAmount, toAccount!.currency)}
        </span>
        {keypadOn && focus === 'received' ? <span className="caret h-4" aria-hidden="true" /> : <Pencil size={12} strokeWidth={2} aria-hidden="true" />}
      </button>
    )
  ) : undefined

  const form = (
    <>
      {linkedRefuel && (
        <div className="fpad">
          <button
            type="button"
            className="refuel-link"
            onClick={() => {
              onClose()
              navigate(`/vehicles?edit=${linkedRefuel.id}`)
            }}
          >
            <Fuel size={18} strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1 min-w-0">{t('fuel.linkedExpense')}</span>
            <ChevronRight size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="fpad">
        <SegmentedControl<TransactionType>
          label={t('add.typeGroup')}
          value={type}
          onChange={handleTypeChange}
          options={(['expense', 'income', 'transfer'] as TransactionType[]).map((tx) => ({ value: tx, label: typeLabel(tx) }))}
        />
      </div>
      <div className="fpad">
        {amountBlock}
        {amountNote}
      </div>

      {isTransfer && (
        <TransferCards
          accounts={accounts}
          fromId={accountId}
          toId={toAccountId}
          onFromChange={pickFrom}
          onToChange={(id) => {
            setToAccountId(id)
            setToAmount('')
          }}
          onSwap={() => {
            setAccountId(toAccountId)
            setToAccountId(accountId)
            setToAmount('')
            setFocus('amount')
          }}
          balances={balances}
          amount={hasValidAmount ? parsedAmount : null}
          received={hasValidAmount ? receivedAmount : null}
          masked={masked}
          receivedSlot={receivedSlot}
        />
      )}

      <section className="fsec">
        <h3 className="t-over fsec-title">{t('add.general')}</h3>
        <div className="fgroup">
          {type === 'expense' && (
            <FormRow
              icon={
                <span className={`fico${phantom ? ' ghost' : ''}`}>{phantom ? '👻' : <UserRound size={18} strokeWidth={1.75} />}</span>
              }
              title={t('share.paidBy')}
              value={phantom ? (payer?.name ?? '?') : t('share.me')}
              onClick={() => openView('payer')}
            />
          )}
          {phantom && (
            <div className="frow">
              <span className="fico" aria-hidden="true">
                <HandCoins size={18} strokeWidth={1.75} />
              </span>
              <span className="frow-main">
                <span className="frow-title">{t('share.payBack', { name: payer?.name ?? '' })}</span>
                <span className="frow-sub">{owedToPayer ? t('share.payBackOn') : t('share.payBackOff')}</span>
              </span>
              <Switch checked={owedToPayer} onChange={setOwedToPayer} label={t('share.payBack', { name: payer?.name ?? '' })} />
            </div>
          )}
          {type === 'income' && (
            <FormRow
              icon={
                <span className="fico">
                  <HandCoins size={18} strokeWidth={1.75} />
                </span>
              }
              title={t('share.kind')}
              value={t(`share.kind_${incomeKind}`)}
              onClick={() => openView('kind')}
            />
          )}
          {type === 'income' && incomeKind !== 'income' && (
            <FormRow
              icon={
                <span className="fico">
                  <UserRound size={18} strokeWidth={1.75} />
                </span>
              }
              title={t('share.from')}
              value={fromPerson?.name ?? (incomeKind === 'reimbursement' ? t('add.required') : t('share.nobody'))}
              tone={!fromPerson && incomeKind === 'reimbursement' ? 'req' : undefined}
              onClick={() => openView('from')}
            />
          )}
          {type === 'income' && incomeKind === 'reimbursement' && fromPerson && (
            <FormRow
              icon={
                <span className="fico">
                  <Link2 size={18} strokeWidth={1.75} />
                </span>
              }
              title={t('share.forBill')}
              value={settledBill ? billLabel(settledBill.id) : openDebts.length > 0 ? t('share.pickBill') : t('share.noBills')}
              tone={!settledBill && openDebts.length > 0 ? 'later' : undefined}
              onClick={() => openView('settles')}
            />
          )}
          {!isTransfer && !phantom && (
            <FormRow
              icon={
                <span className="fico tone" style={{ '--c': account ? accountColor(account) : undefined } as React.CSSProperties}>
                  {account ? <AccountIcon account={account} size={17} /> : '?'}
                </span>
              }
              title={t('transaction.account')}
              value={account ? accountFullName(account) : t('add.required')}
              tone={account ? undefined : 'req'}
              onClick={() => openView('account')}
            />
          )}
          {!isTransfer && categoryShown && (
            <FormRow
              icon={<CategoryIcon category={pickedSub ?? pickedCategory} color={pickedCategory?.color} />}
              title={categoryTitle}
              value={
                pickedCategory
                  ? categoryLabel(pickedCategory.id, pickedSub?.id)
                  : suggestedCat
                    ? t('add.suggestion', { name: getCategoryName(suggestedCat, t) })
                    : t('add.later')
              }
              tone={!pickedCategory && !suggestedCat ? 'later' : undefined}
              onClick={() => openView('category')}
            />
          )}
          <FormRow
            icon={
              <span className="fico">
                <CalendarDays size={18} strokeWidth={1.75} />
              </span>
            }
            title={t('add.date')}
            value={dateLabel}
            onClick={() => openView('date')}
          />
          {type === 'expense' && (
            <FormRow
              icon={
                <span className="fico">
                  <Users size={18} strokeWidth={1.75} />
                </span>
              }
              title={t('share.split')}
              value={others.length > 0 ? t('share.splitSummary', { mine: formatAmount(myPart, currency), count: others.length }) : t('add.off')}
              onClick={() => openView('split')}
            />
          )}
          {!isTransfer && !phantom && planned ? (
            <FormRow
              icon={
                <span className="fico">
                  <Repeat size={18} strokeWidth={1.75} />
                </span>
              }
              title={t('planned.title')}
              value={t(`planned.every_${planned.frequency}`)}
              onClick={() => {
                onClose()
                navigate('/settings/planned')
              }}
            />
          ) : (
            !isTransfer && !phantom && (
              <FormRow
                icon={
                  <span className="fico">
                    <Repeat size={18} strokeWidth={1.75} />
                  </span>
                }
                title={t('add.repeat')}
                value={repeatLabel}
                onClick={() => openView('repeat')}
              />
            )
          )}
        </div>
      </section>

      <section className="fsec">
        <h3 className="t-over fsec-title">{t('add.moreDetail')}</h3>
        <div className="fgroup">
          <label className="frow note">
            <span className="fico">
              <StickyNote size={18} strokeWidth={1.75} />
            </span>
            <input
              value={note}
              placeholder={t('add.addNote')}
              aria-label={t('transaction.note')}
              maxLength={120}
              onFocus={() => setKeypadOn(false)}
              onChange={(e) => handleNoteChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
            />
          </label>
          {extrasShown && !isTransfer && (
            <ExtraRow
              icon={<Gift size={18} strokeWidth={1.75} />}
              title={t('extras.cashback')}
              value={cashback}
              unit={cashbackUnit}
              currency={currencySymbol(currency).symbol}
              computed={cashbackUnit === 'percent' && cashbackAmount > 0 ? `+${formatAmount(cashbackAmount, currency)}` : null}
              onFocus={() => setKeypadOn(false)}
              onChange={setCashback}
              onUnit={(unit) => {
                setCashbackUnit(unit)
                saveUnit('cashback', unit)
              }}
              tone="in"
            />
          )}
          {extrasShown && (
            <ExtraRow
              icon={<Landmark size={18} strokeWidth={1.75} />}
              title={t('extras.fee')}
              value={fee}
              unit={feeUnit}
              currency={currencySymbol(currency).symbol}
              computed={feeUnit === 'percent' && feeAmount > 0 ? `−${formatAmount(feeAmount, currency)}` : null}
              onFocus={() => setKeypadOn(false)}
              onChange={setFee}
              onUnit={(unit) => {
                setFeeUnit(unit)
                saveUnit('fee', unit)
              }}
            />
          )}
          {!isTransfer && suggestedCat && suggestedCat.id !== selectedCategoryId && (
            <button type="button" className="frow sug" onClick={() => tapCategory(suggestedCat)}>
              <CategoryIcon category={suggestedCat} small />
              <span className="frow-title">{t('add.useSuggestion', { name: getCategoryName(suggestedCat, t) })}</span>
            </button>
          )}
          {!isTransfer && !isEditing && !phantom && (
            <div className="frow">
              <span className="fico">
                <Bookmark size={18} strokeWidth={1.75} />
              </span>
              <span className="frow-title">{t('add.keepAsTemplate')}</span>
              <Switch checked={saveAsTemplate} onChange={setSaveAsTemplate} label={t('add.keepAsTemplate')} />
            </div>
          )}
          {!isTransfer && isEditing && !phantom && (
            <button type="button" className="frow" onClick={handleSaveTemplateFromEdit}>
              <span className="fico">
                <Bookmark size={18} strokeWidth={1.75} />
              </span>
              <span className="frow-title text-accent-text font-semibold">{t('add.saveTemplate')}</span>
            </button>
          )}
        </div>
      </section>
    </>
  )

  // ── The lists the rows open ──
  const check = <Check size={20} strokeWidth={2.25} className="frow-check" aria-hidden="true" />

  // The most used categories of this type lately, as a row of round icons
  const frequent = useMemo(
    () => (isOpen && !isTransfer ? frequentCategories(categories, transactions, type as CategoryKind, 4) : []),
    [isOpen, isTransfer, categories, transactions, type]
  )

  const categoryRow = (category: Category, parentColor?: string, onTap?: () => void, label?: string) => {
    const isParent = !category.parentId
    const subs = isParent ? subcategoriesOf(categories, category.id) : []
    const on = isParent
      ? selectedCategoryId === category.id && (!selectedSubcategoryId || subs.length > 0)
      : selectedSubcategoryId === category.id
    return (
      <button
        key={category.id}
        type="button"
        className="frow"
        aria-current={on || undefined}
        {...longPress(() => setCategoryForm(isParent ? { category } : { category, parent: categories.find((c) => c.id === category.parentId) }))}
        onClick={afterPress(onTap ?? (() => tapCategory(category)))}
      >
        <CategoryIcon category={category} color={parentColor} />
        <span className="frow-title">{label ?? getCategoryName(category, t)}</span>
        {subs.length > 0 && !onTap ? (
          <>
            <span className="frow-val">{subs.length}</span>
            <ChevronRight size={18} strokeWidth={2} className="frow-go" aria-hidden="true" />
          </>
        ) : (
          on && check
        )}
      </button>
    )
  }

  const categoryView = subParent ? (
    <>
      <section className="fsec first">
        <div className="fgroup">
          {categoryRow(subParent, undefined, () => pickCategory(subParent.id), t('add.justCategory', { name: getCategoryName(subParent, t) }))}
        </div>
      </section>
      <section className="fsec">
        <h3 className="t-over fsec-title">{t('catEdit.subsTitle')}</h3>
        <div className="fgroup">
          {subcategoriesOf(categories, subParent.id).map((sub) => categoryRow(sub, subParent.color, () => pickCategory(subParent.id, sub.id)))}
          <button type="button" className="frow add" onClick={() => setCategoryForm({ parent: subParent })}>
            <span className="cico add" aria-hidden="true">
              <Plus size={18} strokeWidth={2.25} />
            </span>
            <span className="frow-title">{t('add.newSub')}</span>
          </button>
        </div>
      </section>
    </>
  ) : (
    <>
      {frequent.length > 0 && (
        <section className="fsec first">
          <h3 className="t-over fsec-title">{t('add.mostFrequent')}</h3>
          <div className="fgroup freq">
            {frequent.map((category) => (
              <button
                key={category.id}
                type="button"
                className="freq-item"
                {...longPress(() => setCategoryForm({ category }))}
                onClick={afterPress(() => tapCategory(category))}
              >
                <CategoryIcon category={category} />
                <span className="freq-name">{getCategoryName(category, t)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className={`fsec${frequent.length > 0 ? '' : ' first'}`}>
        <h3 className="t-over fsec-title">{t('add.allCategories')}</h3>
        <div className="fgroup">
          <button
            type="button"
            className="frow"
            aria-current={!selectedCategoryId || undefined}
            onClick={() => {
              setSuggestedCat(null)
              pickCategory('')
            }}
          >
            <CategoryIcon />
            <span className="frow-main">
              <span className="frow-title">{t('add.decideLater')}</span>
              <span className="frow-sub">{t('add.decideLaterSub')}</span>
            </span>
            {!selectedCategoryId && check}
          </button>
          {shownCategories.map((category) => categoryRow(category))}
          <button type="button" className="frow add" onClick={() => setCategoryForm({})}>
            <span className="cico add" aria-hidden="true">
              <Plus size={18} strokeWidth={2.25} />
            </span>
            <span className="frow-title">{t('categories.newTitle')}</span>
          </button>
        </div>
        <p className="fsec-cap">{t('add.holdToEdit')}</p>
      </section>
    </>
  )

  const accountView = (
    <section className="fsec first">
      <div className="fgroup">
        {accounts.map((item) => {
          const on = item.id === accountId
          return (
            <button
              key={item.id}
              type="button"
              className="frow tall"
              aria-current={on || undefined}
              onClick={() => {
                setAccountId(item.id)
                backToForm()
              }}
            >
              <span className="fico tone" style={{ '--c': accountColor(item) } as React.CSSProperties}>
                <AccountIcon account={item} size={17} />
              </span>
              <span className="frow-main">
                <span className="frow-title">{accountFullName(item)}</span>
                <span className="frow-sub">
                  {accountTypeLabel(accountLook(item), t)} · {masked ? MASK : formatAmount(balances[item.id] ?? 0, item.currency)}
                </span>
              </span>
              {on && check}
            </button>
          )
        })}
      </div>
    </section>
  )

  const dateView = (
    <section className="fsec first">
      <div className="fgroup">
        {[0, -1, -2, -3].map((back) => {
          const day = addDays(today, back)
          return (
            <button
              key={day}
              type="button"
              className="frow"
              aria-current={date === day || undefined}
              onClick={() => {
                setDate(day)
                backToForm()
              }}
            >
              <span className="frow-title">{formatDayLabel(day, i18n.language)}</span>
              {date === day && check}
            </button>
          )
        })}
        <label className="frow">
          <span className="fico">
            <Calendar size={18} strokeWidth={1.75} />
          </span>
          <span className="frow-title">{t('add.anotherDay')}</span>
          <input
            type="date"
            className="frow-date"
            value={date}
            max={today}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </label>
      </div>
    </section>
  )

  const repeatView = (
    <section className="fsec first">
      <div className="fgroup">
        <div className="frow">
          <span className="fico">
            <Repeat size={18} strokeWidth={1.75} />
          </span>
          <span className="frow-title">{t('add.repeat')}</span>
          <Switch checked={isRecurring} onChange={setIsRecurring} label={t('add.repeat')} />
        </div>
        {isRecurring && (
          <div className="frow col">
            <span className="t-label">{t('add.howOften')}</span>
            <SegmentedControl<RecurringFrequency>
              label={t('add.howOften')}
              value={frequency}
              onChange={setFrequency}
              options={FREQUENCIES.map((f) => ({ value: f, label: t(`planned.unit_${f}`) }))}
            />
            <span className="t-label">{t('add.whenDue')}</span>
            <SegmentedControl<'auto' | 'ask'>
              label={t('add.whenDue')}
              value={autoCreate ? 'auto' : 'ask'}
              onChange={(next) => setAutoCreate(next === 'auto')}
              options={[
                { value: 'auto', label: t('add.addForMe') },
                { value: 'ask', label: t('add.askFirst') },
              ]}
            />
          </div>
        )}
      </div>
      {isRecurring && (
        <p className="fsec-cap">{t(autoCreate ? 'add.nextAuto' : 'add.nextAsk', { date: formatDayLabel(nextDate, i18n.language) })}</p>
      )}
    </section>
  )

  const templatesView =
    typeTemplates.length > 0 ? (
      <section className="fsec first">
        <div className="fgroup">
          {typeTemplates.map((template) => {
            const category = categories.find((c) => c.id === template.categoryId)
            const sub = template.subcategoryId ? categories.find((c) => c.id === template.subcategoryId) : undefined
            const tplAccount = allAccounts.find((a) => a.id === template.accountId)
            const name = template.note || categoryLabel(template.categoryId, template.subcategoryId ?? undefined)
            return (
              <button
                key={template.id}
                type="button"
                className="frow tall"
                aria-label={managingTemplates ? t('add.removeTemplate', { name }) : t('add.useTemplate', { name })}
                onClick={() => handleTemplateTap(template)}
              >
                {managingTemplates ? (
                  <span className="cico del" aria-hidden="true">
                    <Trash2 size={16} strokeWidth={2} />
                  </span>
                ) : (
                  <CategoryIcon category={sub ?? category} color={category?.color} />
                )}
                <span className="frow-main">
                  <span className="frow-title">{name}</span>
                  {tplAccount && <span className="frow-sub">{tplAccount.name}</span>}
                </span>
                <span className="frow-val num">{formatAmount(template.amount, tplAccount?.currency ?? base)}</span>
              </button>
            )
          })}
        </div>
        <p className="fsec-cap">{managingTemplates ? t('add.templatesRemoveHint') : t('add.templatesHint')}</p>
      </section>
    ) : (
      <div className="fempty">
        <span className="fempty-ico">
          <Bookmark size={24} strokeWidth={1.75} />
        </span>
        <span className="t-sub">{t('add.noTemplates')}</span>
      </div>
    )

  // ── Who paid, how it splits, what came in ──
  const personAdder = (onAdded: (personId: string) => void) => (
    <div className="frow">
      <span className="cico add" aria-hidden="true">
        <UserPlus size={17} strokeWidth={2} />
      </span>
      <input
        className="frow-input left"
        value={newPersonName}
        maxLength={40}
        placeholder={t('share.newPerson')}
        aria-label={t('share.newPerson')}
        onChange={(e) => setNewPersonName(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          const person = await addTypedPerson()
          if (person) onAdded(person.id)
        }}
      />
      <button
        type="button"
        className="hpill"
        disabled={!newPersonName.trim()}
        onClick={async () => {
          const person = await addTypedPerson()
          if (person) onAdded(person.id)
        }}
      >
        {t('common.add')}
      </button>
    </div>
  )

  const personRow = (id: string | null, on: boolean, onTap: () => void, sub?: string) => (
    <button key={id ?? 'me'} type="button" className="frow" aria-current={on || undefined} onClick={onTap}>
      <span className={`cico${id === null ? ' me' : ''}`} style={{ '--c': '#5E6AD2' } as React.CSSProperties} aria-hidden="true">
        {personName(id).slice(0, 1).toUpperCase()}
      </span>
      <span className="frow-main">
        <span className="frow-title">{personName(id)}</span>
        {sub && <span className="frow-sub">{sub}</span>}
      </span>
      {on && check}
    </button>
  )

  const payerView = (
    <section className="fsec first">
      <div className="fgroup">
        {personRow(null, payerId === null, () => pickPayer(null), t('share.meSub'))}
        {activePeople.map((p) => personRow(p.id, payerId === p.id, () => pickPayer(p.id)))}
        {personAdder((id) => pickPayer(id))}
      </div>
      <p className="fsec-cap">{t('share.payerHint')}</p>
    </section>
  )

  const fromView = (
    <section className="fsec first">
      <div className="fgroup">
        {incomeKind !== 'reimbursement' &&
          personRow(null, fromPersonId === null, () => {
            setFromPersonId(null)
            backToForm()
          })}
        {activePeople.map((p) =>
          personRow(p.id, fromPersonId === p.id, () => {
            if (fromPersonId !== p.id) setSettlesId(null)
            setFromPersonId(p.id)
            backToForm()
          })
        )}
        {personAdder((id) => {
          setFromPersonId(id)
          setSettlesId(null)
          backToForm()
        })}
      </div>
    </section>
  )

  const kindView = (
    <section className="fsec first">
      <div className="fgroup">
        {INCOME_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className="frow tall"
            aria-current={incomeKind === kind || undefined}
            onClick={() => {
              setIncomeKind(kind)
              if (kind !== 'reimbursement') setSettlesId(null)
              backToForm()
            }}
          >
            <span className="frow-main">
              <span className="frow-title">{t(`share.kind_${kind}`)}</span>
              <span className="frow-sub">{t(`share.kindSub_${kind}`)}</span>
            </span>
            {incomeKind === kind && check}
          </button>
        ))}
      </div>
    </section>
  )

  const settlesView = (
    <section className="fsec first">
      {openDebts.length === 0 ? (
        <p className="fsec-cap">{t('share.noBillsLong', { name: fromPerson?.name ?? '' })}</p>
      ) : (
        <div className="fgroup">
          {openDebts.map((debt) => (
            <button
              key={debt.expenseId}
              type="button"
              className="frow tall"
              aria-current={settlesId === debt.expenseId || undefined}
              onClick={() => {
                setSettlesId(debt.expenseId)
                // Nothing typed yet: what's left on that bill
                if (!hasValidAmount) setAmount(String(debt.outstanding))
                backToForm()
              }}
            >
              <span className="frow-main">
                <span className="frow-title">{billLabel(debt.expenseId)}</span>
                <span className="frow-sub">
                  {formatShortDate(debt.date, i18n.language)} · {t(`share.status_${debt.status}`)}
                </span>
              </span>
              <span className="frow-val num">{formatAmount(debt.outstanding, currency)}</span>
              {settlesId === debt.expenseId && check}
            </button>
          ))}
        </div>
      )}
      <p className="fsec-cap">{t('share.settlesHint')}</p>
    </section>
  )

  const setShareAmount = (personId: string | null, text: string) =>
    setShares((current) =>
      (current ?? []).map((s) => (s.personId === personId ? { ...s, amount: parseMoneyInput(sanitizeMoneyInput(text), { allowNegative: false }) ?? 0 } : s))
    )
  // Someone new in the split paid their own part: only the user's part is theirs to pay
  const addToSplit = (personId: string) => setShares((current) => [...(current ?? []), { personId, amount: 0, paidDirectly: true }])
  // How they paid: themselves at the till, back into one of the user's accounts, or still owe it
  const returnMode = (share: Share) => (share.paidDirectly ? 'direct' : share.returnedTo ? share.returnedTo : 'later')
  const setReturnMode = (personId: string | null, mode: string) =>
    setShares((current) =>
      (current ?? []).map((s) =>
        s.personId !== personId
          ? s
          : mode === 'direct'
            ? { ...s, paidDirectly: true, returnedTo: null }
            : mode === 'later'
              ? { ...s, paidDirectly: false, returnedTo: null }
              : { ...s, paidDirectly: false, returnedTo: mode }
      )
    )
  const returnAccounts = allAccounts.filter((a) => !a.isArchived)
  const splitView = (
    <section className="fsec first">
      <div className="fgroup">
        <div className="frow">
          <span className="cico me" aria-hidden="true">
            {personName(null).slice(0, 1).toUpperCase()}
          </span>
          <span className="frow-main">
            <span className="frow-title">{t('share.yourPart')}</span>
            <span className="frow-sub">{t('share.yourPartSub', { amount: formatAmount(parsedAmount || 0, currency) })}</span>
          </span>
          <span className={`frow-val num${myPart < 0 ? ' req' : ''}`}>{formatAmount(myPart, currency)}</span>
        </div>
        {others.map((share) => (
          <div key={share.personId ?? 'me'} className="frow split-row">
            <span className={`cico${share.personId === null ? ' me' : ''}`} style={{ '--c': '#5E6AD2' } as React.CSSProperties} aria-hidden="true">
              {personName(share.personId).slice(0, 1).toUpperCase()}
            </span>
            <span className="frow-title">{personName(share.personId)}</span>
            <input
              className="frow-input"
              inputMode="decimal"
              value={share.amount ? String(share.amount) : ''}
              placeholder="0"
              aria-label={t('share.shareOf', { name: personName(share.personId) })}
              onChange={(e) => setShareAmount(share.personId, e.target.value)}
            />
            {share.personId !== null && (
              <button
                type="button"
                className="iconbtn"
                aria-label={t('share.removeFromSplit', { name: personName(share.personId) })}
                onClick={() => setShares((current) => (current ?? []).filter((s) => s.personId !== share.personId))}
              >
                <X size={16} strokeWidth={2} />
              </button>
            )}
            <label className="return-to">
              <select value={returnMode(share)} aria-label={t('share.returnedTo')} onChange={(e) => setReturnMode(share.personId, e.target.value)}>
                <option value="direct">{t('share.noAccount')}</option>
                {returnAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {t('share.returnedInto', { account: accountFullName(a) })}
                  </option>
                ))}
                <option value="later">{t('share.willReturn')}</option>
              </select>
            </label>
          </div>
        ))}
        {personAdder(addToSplit)}
      </div>
      {activePeople.some((p) => !(shares ?? []).some((s) => s.personId === p.id)) && (
        <div className="chips px-4">
          {activePeople
            .filter((p) => !(shares ?? []).some((s) => s.personId === p.id))
            .map((p) => (
              <button key={p.id} type="button" className="chip" onClick={() => addToSplit(p.id)}>
                + {p.name}
              </button>
            ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4">
        <span className={`t-cap${myPart < 0 ? ' text-warn' : ''}`}>
          {myPart < 0 ? t('share.tooMuch', { amount: formatAmount(parsedAmount || 0, currency) }) : t('share.fromYourAccount', { amount: formatAmount(fromMyAccount, currency) })}
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className="hpill"
            disabled={!hasValidAmount || others.length === 0}
            onClick={() => {
              // Everyone the same, the user included; the tiyin left over is the user's
              const equal = splitEqually(parsedAmount, [null, ...others.map((s) => s.personId)])
              setShares((current) => (current ?? []).map((s) => ({ ...s, amount: equal.find((e) => e.personId === s.personId)?.amount ?? s.amount })))
            }}
          >
            {t('share.equally')}
          </button>
          <button
            type="button"
            className="hpill"
            onClick={() => {
              setShares(null)
              backToForm()
            }}
          >
            {t('share.noSplit')}
          </button>
        </span>
      </div>
      <p className="fsec-cap">{t('share.splitHint')}</p>
    </section>
  )

  const views: Record<View, React.ReactNode> = {
    payer: payerView,
    split: splitView,
    kind: kindView,
    from: fromView,
    settles: settlesView,
    form,
    category: categoryView,
    account: accountView,
    date: dateView,
    repeat: repeatView,
    templates: templatesView,
  }

  // ── The bottom: the keypad while typing an amount, otherwise one Save button ──
  const keys = ['1', '2', '3', 'back', '4', '5', '6', '7', '8', '9', '000', '0', '.']
  const keypad = (
    <div className="keys">
      {keys.map((key) => {
        const isBack = key === 'back'
        return (
          <button
            key={key}
            type="button"
            className={`key${isBack || key === '000' || key === '.' ? ' fn' : ''}`}
            aria-label={isBack ? t('add.deleteKey') : key === '.' ? t('add.decimal') : key}
            onClick={() => press(key)}
          >
            {isBack ? <Delete size={22} strokeWidth={1.75} /> : key === '.' ? (i18n.language.startsWith('en') ? '.' : ',') : key}
          </button>
        )
      })}
      <button type="button" className="key save" disabled={!hasValidAmount || isLoading} aria-label={saveLabel} onClick={handleSave}>
        <Check size={22} strokeWidth={2} aria-hidden="true" />
        <span>{saveLabel}</span>
      </button>
    </div>
  )
  const saveRow = (
    <div className="save-row">
      {wide && (
        <Button variant="secondary" onClick={close}>
          {t('common.cancel')}
        </Button>
      )}
      <Button className="fill" size="lg" onClick={handleSave} disabled={!hasValidAmount} loading={isLoading}>
        {saveLabel}
      </Button>
    </div>
  )
  const dock = view === 'form' ? <div className="dock">{!typed && keypadOn ? keypad : saveRow}</div> : undefined

  return (
    <>
      <BottomSheet
        isOpen={isOpen}
        onClose={close}
        label={viewTitle[view]}
        className={`add-sheet${typed ? ' typed' : ''}`}
        bodyClassName="add-body"
        header={head}
        footer={dock}
      >
        <div
          ref={bodyRef}
          className="add-scroll"
          // Scrolling the form puts the keypad away, as a phone keyboard would
          onTouchMove={() => keypadOn && view === 'form' && setKeypadOn(false)}
        >
          {views[view]}
        </div>
      </BottomSheet>

      {/* A new category (or subcategory) is picked as soon as it's saved; the amount and the
          rest of the sheet stay as they were */}
      <CategoryEditPopUp
        isOpen={isOpen && categoryForm !== undefined}
        onClose={() => setCategoryForm(undefined)}
        category={categoryForm?.category}
        parent={categoryForm?.parent}
        kind={categoryForm?.parent ? getCategoryKind(categoryForm.parent) : categoryForm?.category ? getCategoryKind(categoryForm.category) : formKind}
        onCreated={(created) => (created.parentId ? pickCategory(created.parentId, created.id) : pickCategory(created.id))}
      />

      <ConfirmDialog
        isOpen={isOpen && confirmingDelete}
        onClose={() => setConfirmingDelete(false)}
        onConfirm={handleDelete}
        title={t(`add.deleteTitle_${type}`)}
        description={[t('add.deleteText'), linkedPayments > 0 ? t('share.deleteLinked', { count: linkedPayments }) : null].filter(Boolean).join(' ')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('add.keep')}
        danger
      />
    </>
  )
}
