import { db } from '@/db/schema'
import { allFromStored, toStored, type MoneyTable } from '@/db/money'
import type {
  Account,
  Budget,
  Category,
  RecurringTransaction,
  Transaction,
  TransactionTemplate,
  Vehicle,
  Refuel,
  Person,
  WishlistItem,
} from '@/types'
import { todayDate } from '@/lib/utils'
import { personalShare } from '@/lib/sharing'

function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.setAttribute('href', url)
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

// ===================================
// Export CSV / Excel Data
// ===================================
function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value)
  // A note starting with = + - @ would be run as a formula by Excel; make it plain text
  if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = `'${text}`
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function exportTransactionsToCSV(
  transactions: Transaction[],
  getCategoryLabel: (categoryId: string | null) => string,
  getAccountLabel: (accountId: string | null) => string,
  getPersonLabel: (personId: string | null | undefined) => string = () => ''
): void {
  // Subcategory sits next to its category; Paid by is filled only for phantom expenses
  // (paid by someone else, so no account). My share is what of an expense was the user's
  // (the whole of it unless split); Split with lists the others' shares. Kind tells money in
  // apart (support, reimbursement, loan…) and marks paying someone back; Person is who it
  // came from or went to.
  const headers = [
    'Date', 'Type', 'Amount', 'Currency', 'Amount (Base)', 'Category', 'Subcategory', 'Account', 'To Account', 'Note', 'Status', 'Paid by',
    'My share', 'Split with', 'Kind', 'Person',
  ]
  const rows = transactions.map((t) => [
    t.date,
    t.type,
    t.amount,
    t.currency,
    t.amountInBaseCurrency,
    t.type === 'transfer' ? '' : getCategoryLabel(t.categoryId),
    t.type === 'transfer' ? '' : getCategoryLabel(t.subcategoryId ?? null),
    getAccountLabel(t.accountId),
    getAccountLabel(t.toAccountId),
    t.note,
    t.status,
    t.isPhantom ? (getPersonLabel(t.payerId) || t.paidBy || '') : '',
    t.type === 'expense' ? personalShare(t) : '',
    (t.shares ?? [])
      .filter((s) => s.personId !== null)
      .map((s) => `${getPersonLabel(s.personId) || '?'} ${s.amount}`)
      .join('; '),
    t.isSettlement ? 'payback' : t.type === 'income' ? (t.incomeKind ?? 'income') : '',
    getPersonLabel(t.personId),
  ])

  const csvContent = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')

  // BOM so Excel reads the file as UTF-8
  downloadFile(`xarajat_export_${todayDate()}.csv`, '﻿' + csvContent, 'text/csv;charset=utf-8;')
}

// ===================================
// Full backup (JSON) and restore
// ===================================
interface BackupFile {
  app: 'xarajat'
  version: 2
  exportedAt: string
  baseCurrency: string
  transactions: Transaction[]
  categories: Category[]
  budgets: Budget[]
  recurringTransactions: RecurringTransaction[]
  accounts: Account[]
  wishlistItems: WishlistItem[]
  templates: TransactionTemplate[]
  vehicles: Vehicle[]
  refuels: Refuel[]
  people: Person[]
}

export async function exportBackup(userId: string, baseCurrency: string): Promise<void> {
  const backup: BackupFile = {
    app: 'xarajat',
    version: 2,
    exportedAt: new Date().toISOString(),
    baseCurrency,
    transactions: allFromStored('transactions', await db.transactions.where('userId').equals(userId).toArray()),
    categories: await db.categories.where('userId').equals(userId).toArray(),
    budgets: allFromStored('budgets', await db.budgets.where('userId').equals(userId).toArray()),
    recurringTransactions: allFromStored('recurringTransactions', await db.recurringTransactions.where('userId').equals(userId).toArray()),
    accounts: allFromStored('accounts', await db.accounts.where('userId').equals(userId).toArray()),
    wishlistItems: allFromStored('wishlistItems', await db.wishlistItems.where('userId').equals(userId).toArray()),
    templates: allFromStored('templates', await db.templates.where('userId').equals(userId).toArray()),
    vehicles: await db.vehicles.where('userId').equals(userId).toArray(),
    refuels: allFromStored('refuels', await db.refuels.where('userId').equals(userId).toArray()),
    people: await db.people.where('userId').equals(userId).toArray(),
  }
  downloadFile(`xarajat_backup_${todayDate()}.json`, JSON.stringify(backup, null, 2), 'application/json')
}

const hasId = (record: unknown): boolean =>
  typeof record === 'object' && record !== null && typeof (record as { id?: unknown }).id === 'string'

function parseBackup(text: string): BackupFile {
  const data = JSON.parse(text)
  // Backups made before accounts, the wishlist or templates existed simply lack those lists;
  // ensureDefaults() gives their transactions an account after the restore.
  if (data && typeof data === 'object') {
    data.accounts ??= []
    data.wishlistItems ??= []
    data.templates ??= []
    // …and backups from before vehicles, their cars and refuels
    data.vehicles ??= []
    data.refuels ??= []
    data.people ??= []
  }
  const tables = ['transactions', 'categories', 'budgets', 'recurringTransactions', 'accounts', 'wishlistItems', 'templates', 'vehicles', 'refuels', 'people'] as const

  const valid =
    data?.app === 'xarajat' &&
    typeof data.baseCurrency === 'string' &&
    tables.every((table) => Array.isArray(data[table]) && data[table].every(hasId)) &&
    data.transactions.every(
      (t: Partial<Transaction>) =>
        typeof t.amount === 'number' &&
        typeof t.amountInBaseCurrency === 'number' &&
        typeof t.date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(t.date)
    )
  if (!valid) throw new Error('Not a Xarajat backup file')

  return data as BackupFile
}

// Replaces the user's current data with the contents of a backup file. Throws (changing
// nothing) if the file isn't a valid backup. Returns the base currency its amounts are in.
export async function restoreBackup(
  file: File,
  userId: string
): Promise<{ baseCurrency: string; transactionCount: number }> {
  const backup = parseBackup(await file.text())
  // Backup files hold ordinary amounts; the database keeps hundredths
  const own = <T extends { userId: string }>(records: T[], table?: MoneyTable): T[] =>
    records.map((record) => {
      const mine = { ...record, userId, synced: false }
      return table ? toStored(table, mine) : mine
    })

  await db.transaction(
    'rw',
    [db.transactions, db.categories, db.budgets, db.recurringTransactions, db.accounts, db.wishlistItems, db.templates, db.vehicles, db.refuels, db.people],
    async () => {
      await db.transactions.where('userId').equals(userId).delete()
      await db.categories.where('userId').equals(userId).delete()
      await db.budgets.where('userId').equals(userId).delete()
      await db.recurringTransactions.where('userId').equals(userId).delete()
      await db.accounts.where('userId').equals(userId).delete()
      await db.wishlistItems.where('userId').equals(userId).delete()
      await db.templates.where('userId').equals(userId).delete()
      await db.vehicles.where('userId').equals(userId).delete()
      await db.refuels.where('userId').equals(userId).delete()
      await db.people.where('userId').equals(userId).delete()

      await db.transactions.bulkPut(own(backup.transactions, 'transactions'))
      await db.categories.bulkPut(own(backup.categories))
      await db.budgets.bulkPut(own(backup.budgets, 'budgets'))
      await db.recurringTransactions.bulkPut(own(backup.recurringTransactions, 'recurringTransactions'))
      await db.accounts.bulkPut(own(backup.accounts, 'accounts'))
      await db.wishlistItems.bulkPut(own(backup.wishlistItems, 'wishlistItems'))
      await db.templates.bulkPut(own(backup.templates, 'templates'))
      await db.vehicles.bulkPut(own(backup.vehicles))
      await db.refuels.bulkPut(own(backup.refuels, 'refuels'))
      await db.people.bulkPut(own(backup.people))
    }
  )

  return { baseCurrency: backup.baseCurrency, transactionCount: backup.transactions.length }
}
