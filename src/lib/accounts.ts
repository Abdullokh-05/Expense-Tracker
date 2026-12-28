import type { Account, AccountType, PaymentMethod, Transaction } from '@/types'
import type { TFunction } from 'i18next'
import { sumMoney } from '@/lib/utils'
import { paidFromAccount } from '@/lib/sharing'

// Converts an amount between currencies at today's rates; null when no rate is known
export type Converter = (amount: number, from: string, to: string) => number | null

// How one transaction changes one account's balance, in that account's currency
function accountDelta(
  txn: Transaction,
  account: Account,
  baseCurrency: string,
  convert: Converter
): number {
  if (txn.status !== 'confirmed' || txn.isPhantom) return 0

  // A transaction is normally in its account's currency. Records made before accounts existed
  // may not be; those fall back to the base-currency value they were recorded at.
  // A split bill where others paid their own shares takes only what left the account
  const part = txn.type === 'expense' && txn.amount > 0 ? paidFromAccount(txn) / txn.amount : 1
  const leaving = () => {
    if (txn.currency === account.currency) return part === 1 ? txn.amount : paidFromAccount(txn)
    if (account.currency === baseCurrency) return txn.amountInBaseCurrency * part
    return (convert(txn.amountInBaseCurrency, baseCurrency, account.currency) ?? 0) * part
  }

  if (txn.type === 'transfer') {
    let delta = 0
    if (txn.accountId === account.id) delta -= leaving()
    if (txn.toAccountId === account.id) delta += txn.toAmount ?? txn.amount
    return delta
  }

  if (txn.accountId !== account.id) return 0
  return txn.type === 'income' ? leaving() : -leaving()
}

// Current balance of every account, each in its own currency: starting balance plus everything since
export function getAccountBalances(
  accounts: Account[],
  transactions: Transaction[],
  baseCurrency: string,
  convert: Converter
): Record<string, number> {
  const balances: Record<string, number> = {}
  for (const account of accounts) {
    // Added up in hundredths, so 0,10 + 0,20 is exactly 0,30
    balances[account.id] = sumMoney([
      account.startingBalance,
      ...transactions.map((txn) => accountDelta(txn, account, baseCurrency, convert)),
    ])
  }
  return balances
}

// Sum of account balances in the base currency. `complete` is false when an account in a
// foreign currency had to be left out because its exchange rate is unknown.
export function sumBalances(
  accounts: Account[],
  balances: Record<string, number>,
  baseCurrency: string,
  convert: Converter
): { total: number; complete: boolean } {
  const inBase: number[] = []
  let complete = true
  for (const account of accounts) {
    const amount = convert(balances[account.id] ?? 0, account.currency, baseCurrency)
    if (amount === null) complete = false
    else inBase.push(amount)
  }
  return { total: sumMoney(inBase), complete }
}

// Accounts shown in pickers and lists
export function activeAccounts(accounts: Account[]): Account[] {
  return accounts.filter((account) => !account.isArchived)
}

// How an account card looks: its type, except a wishlist fund made before accounts had their
// own type and colour, which still looks like savings
export function accountLook(account: Account): AccountType {
  if (account.type !== 'savings' && account.isWishlistFund && !account.color) return 'savings'
  return account.type
}

// The colours an account can take, in the order the pickers show them
export const ACCOUNT_COLORS = [
  { color: '#3F7CC4', key: 'blue' },
  { color: '#3E9A62', key: 'green' },
  { color: '#C08A2E', key: 'gold' },
  { color: '#C4553F', key: 'red' },
  { color: '#7B5CC4', key: 'violet' },
  { color: '#7C7C84', key: 'grey' },
] as const

// Each type's colour, for accounts made before they had their own
export const TYPE_COLORS: Record<AccountType, string> = {
  card: '#3F7CC4',
  cash: '#3E9A62',
  savings: '#C08A2E',
}

// The colour that tints an account's card and icon
export function accountColor(account: Account): string {
  return account.color ?? TYPE_COLORS[accountLook(account)]
}

// The older per-entry field that only knows cash and card; savings accounts count as card
export function paymentMethodOf(account: Account): PaymentMethod {
  return account.type === 'cash' ? 'cash' : 'card'
}

// "•• 4821" for a card whose last 4 digits are known; cash has no number
export function cardDigits(account: Account): string {
  return account.last4 && account.type !== 'cash' ? `•• ${account.last4}` : ''
}

// "Visa •• 4821": the name where an account is picked or listed
export function accountFullName(account: Account): string {
  return [account.name, cardDigits(account)].filter(Boolean).join(' ')
}

// What is typed for the last 4 digits: digits only, at most four
export function cleanLast4(text: string): string {
  return text.replace(/\D/g, '').slice(0, 4)
}

// "Card", "Cash" or "Savings" in the UI language
export function accountTypeLabel(type: AccountType, t: TFunction): string {
  return t(type === 'cash' ? 'accounts.typeCash' : type === 'savings' ? 'accounts.typeSavings' : 'accounts.typeCard')
}

// "3 of 4 accounts" under the total, or why some are missing from it
export function totalScope(accounts: Account[], complete: boolean, t: TFunction): string {
  const counted = accounts.filter((a) => a.includeInTotal).length
  if (!complete) return t('home.rateMissingShort')
  return counted === accounts.length
    ? t('home.scopeAll', { count: accounts.length })
    : t('home.scopeSome', { counted, count: accounts.length })
}
