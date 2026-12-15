// Who paid, whose share it was, and what is still owed. Pure functions with no imports, so the
// tests (sharing.test.ts) run straight under Node.
//
// Three questions are kept apart:
// - Spending: what was consumed by the user, i.e. their share of each bill, whoever paid it.
// - Cash: what left or entered the user's accounts. A bill someone else paid moves nothing; a
//   reimbursement or a loan received moves money in, but it isn't income; paying someone back
//   moves money out, but it isn't spending (the expense was counted when it happened).
// - Debts: what others owe the user for bills the user paid, and what the user owes for bills
//   others paid and asked to be paid back for.

// The kinds of money coming in. Only income, support and other count as income.
export type IncomeKind = 'income' | 'support' | 'reimbursement' | 'loan' | 'other'

// A share of an expense: the user's (personId null) or someone else's
export interface Share {
  personId: string | null
  amount: number
  // That person paid their part themselves at the till: it never went through the user's
  // account, and they owe nothing for it
  paidDirectly?: boolean
  // The user paid it and this person gave it back into this account: the return is recorded
  // there as a reimbursement (returnId), linked to the bill
  returnedTo?: string | null
  returnId?: string | null
}

// The fields of a transaction this module reads
export interface SharedTxn {
  id: string
  type: 'expense' | 'income' | 'transfer'
  status: string
  date: string
  amount: number
  amountInBaseCurrency: number
  // Someone else paid (no account involved): isPhantom, with who in payerId
  isPhantom?: boolean
  payerId?: string | null
  // How the bill splits; none means it's all the user's
  shares?: Share[] | null
  // Someone else paid and the user will pay them back their share
  owedToPayer?: boolean
  incomeKind?: IncomeKind | null
  // Who the money came from (income) or went to (paying back)
  personId?: string | null
  // The expense a reimbursement or a paying-back settles
  settlesId?: string | null
  // Money out that pays someone back; not spending
  isSettlement?: boolean
}

const round2 = (value: number) => Math.round(value * 100) / 100

// The user's share of an expense, in its own currency
export function personalShare(txn: SharedTxn): number {
  if (txn.type !== 'expense' || txn.isSettlement) return 0
  if (!txn.shares || txn.shares.length === 0) return txn.amount
  return round2(txn.shares.filter((s) => s.personId === null).reduce((sum, s) => sum + s.amount, 0))
}

// One person's share of an expense, in its own currency
export function shareOf(txn: SharedTxn, personId: string): number {
  return round2((txn.shares ?? []).filter((s) => s.personId === personId).reduce((sum, s) => sum + s.amount, 0))
}

// What of an expense left the user's own account: the bill, less the shares others paid
// themselves. Nothing when someone else paid the whole bill.
export function paidFromAccount(txn: SharedTxn): number {
  if (txn.isPhantom) return 0
  if (txn.type !== 'expense' || !txn.shares) return txn.amount
  const direct = txn.shares.filter((s) => s.personId !== null && s.paidDirectly).reduce((sum, s) => sum + s.amount, 0)
  return Math.max(0, round2(txn.amount - direct))
}

// A part of the bill in the base currency, at the rate the bill was recorded at
export function inBase(txn: SharedTxn, part: number): number {
  if (txn.amount === 0) return 0
  return round2((txn.amountInBaseCurrency * part) / txn.amount)
}

// What counts toward spending (expenses) or income, in the base currency
export function countedAmount(txn: SharedTxn): number {
  if (txn.type === 'expense') return inBase(txn, personalShare(txn))
  if (txn.type === 'income') return isOrdinaryIncome(txn) ? txn.amountInBaseCurrency : 0
  return 0
}

// Reimbursements and loans move money but aren't earnings
export function isOrdinaryIncome(txn: SharedTxn): boolean {
  return txn.type === 'income' && (txn.incomeKind ?? 'income') !== 'reimbursement' && txn.incomeKind !== 'loan'
}

// The shares add up to the bill (to the tiyin)
export function sharesBalance(amount: number, shares: Share[]): number {
  return round2(amount - shares.reduce((sum, s) => sum + s.amount, 0))
}

// Splits an amount equally among people; the tiyin left over goes to the first
export function splitEqually(amount: number, people: (string | null)[]): Share[] {
  if (people.length === 0) return []
  const minor = Math.round(amount * 100)
  const each = Math.floor(minor / people.length)
  return people.map((personId, index) => ({
    personId,
    amount: (each + (index === 0 ? minor - each * people.length : 0)) / 100,
  }))
}

export type DebtStatus = 'open' | 'partial' | 'settled'

// One person's part of one bill that is owed: to the user, or by the user
export interface Debt {
  expenseId: string
  date: string
  personId: string
  // Owed, settled and left, in the bill's currency
  owed: number
  settled: number
  outstanding: number
  status: DebtStatus
  // In the base currency, for totals
  outstandingBase: number
}

const statusOf = (owed: number, settled: number): DebtStatus =>
  settled <= 0 ? 'open' : settled >= owed ? 'settled' : 'partial'

const confirmed = (txns: SharedTxn[]) => txns.filter((t) => t.status === 'confirmed')

// What others owe the user: their shares of bills the user paid, less what they sent back
export function receivables(transactions: SharedTxn[]): Debt[] {
  const txns = confirmed(transactions)
  const debts: Debt[] = []
  for (const expense of txns) {
    if (expense.type !== 'expense' || expense.isPhantom || expense.isSettlement || !expense.shares) continue
    for (const personId of new Set(expense.shares.map((s) => s.personId))) {
      if (personId === null) continue
      // What they paid themselves isn't owed
      const owed = round2(
        expense.shares.filter((s) => s.personId === personId && !s.paidDirectly).reduce((sum, s) => sum + s.amount, 0)
      )
      if (owed <= 0) continue
      const settled = round2(
        txns
          .filter((t) => t.type === 'income' && t.incomeKind === 'reimbursement' && t.settlesId === expense.id && t.personId === personId)
          .reduce((sum, t) => sum + t.amount, 0)
      )
      const outstanding = Math.max(0, round2(owed - settled))
      debts.push({ expenseId: expense.id, date: expense.date, personId, owed, settled, outstanding, status: statusOf(owed, settled), outstandingBase: inBase(expense, outstanding) })
    }
  }
  return debts
}

// What the user owes: their share of bills others paid and asked back, less what was paid back
export function payables(transactions: SharedTxn[]): Debt[] {
  const txns = confirmed(transactions)
  const debts: Debt[] = []
  for (const expense of txns) {
    if (expense.type !== 'expense' || !expense.isPhantom || !expense.owedToPayer || !expense.payerId) continue
    const owed = personalShare(expense)
    if (owed <= 0) continue
    const settled = round2(
      txns
        .filter((t) => t.isSettlement && t.settlesId === expense.id && t.personId === expense.payerId)
        .reduce((sum, t) => sum + t.amount, 0)
    )
    const outstanding = Math.max(0, round2(owed - settled))
    debts.push({ expenseId: expense.id, date: expense.date, personId: expense.payerId, owed, settled, outstanding, status: statusOf(owed, settled), outstandingBase: inBase(expense, outstanding) })
  }
  return debts
}

export interface SharingReport {
  spending: {
    // Whole bills, the user's shares, and the user's shares split by who paid
    gross: number
    personal: number
    paidByMe: number
    paidByOthers: number
    // Bills split with someone
    shared: number
    sharedCount: number
  }
  // By person id: what they paid for the user, what they sent back, what's between them
  people: Record<string, { paidForMe: number; reimbursed: number; owesMe: number; iOwe: number; support: number; loans: number }>
  totals: { reimbursed: number; owedToMe: number; iOwe: number; support: number; loans: number; ordinaryIncome: number }
}

// The report for a period (and, if given, one person). Debts are as they stand now.
export function sharingReport(
  transactions: SharedTxn[],
  range: { from: string; to: string },
  personId?: string | null
): SharingReport {
  const all = confirmed(transactions)
  const inRange = all.filter((t) => t.date >= range.from && t.date <= range.to)
  const involves = (t: SharedTxn) =>
    !personId || t.payerId === personId || t.personId === personId || (t.shares ?? []).some((s) => s.personId === personId)
  const txns = inRange.filter(involves)

  const spending = { gross: 0, personal: 0, paidByMe: 0, paidByOthers: 0, shared: 0, sharedCount: 0 }
  const people: SharingReport['people'] = {}
  const person = (id: string) => (people[id] ??= { paidForMe: 0, reimbursed: 0, owesMe: 0, iOwe: 0, support: 0, loans: 0 })
  const totals = { reimbursed: 0, owedToMe: 0, iOwe: 0, support: 0, loans: 0, ordinaryIncome: 0 }

  for (const t of txns) {
    if (t.type === 'expense' && !t.isSettlement) {
      const mine = inBase(t, personalShare(t))
      spending.gross = round2(spending.gross + t.amountInBaseCurrency)
      spending.personal = round2(spending.personal + mine)
      if (t.isPhantom) {
        spending.paidByOthers = round2(spending.paidByOthers + mine)
        if (t.payerId) person(t.payerId).paidForMe = round2(person(t.payerId).paidForMe + mine)
      } else spending.paidByMe = round2(spending.paidByMe + mine)
      if ((t.shares ?? []).some((s) => s.personId !== null)) {
        spending.shared = round2(spending.shared + t.amountInBaseCurrency)
        spending.sharedCount += 1
      }
    } else if (t.type === 'income') {
      const amount = t.amountInBaseCurrency
      if (t.incomeKind === 'reimbursement') {
        totals.reimbursed = round2(totals.reimbursed + amount)
        if (t.personId) person(t.personId).reimbursed = round2(person(t.personId).reimbursed + amount)
      } else if (t.incomeKind === 'loan') {
        totals.loans = round2(totals.loans + amount)
        if (t.personId) person(t.personId).loans = round2(person(t.personId).loans + amount)
      } else {
        totals.ordinaryIncome = round2(totals.ordinaryIncome + amount)
        if (t.incomeKind === 'support') {
          totals.support = round2(totals.support + amount)
          if (t.personId) person(t.personId).support = round2(person(t.personId).support + amount)
        }
      }
    }
  }

  // What's owed is as it stands today, whatever the period
  for (const debt of receivables(all)) {
    if (personId && debt.personId !== personId) continue
    totals.owedToMe = round2(totals.owedToMe + debt.outstandingBase)
    person(debt.personId).owesMe = round2(person(debt.personId).owesMe + debt.outstandingBase)
  }
  for (const debt of payables(all)) {
    if (personId && debt.personId !== personId) continue
    totals.iOwe = round2(totals.iOwe + debt.outstandingBase)
    person(debt.personId).iOwe = round2(person(debt.personId).iOwe + debt.outstandingBase)
  }

  return { spending, people, totals }
}
