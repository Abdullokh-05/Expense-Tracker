// Run with: npm test  (node --test, no extra packages)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countedAmount,
  isOrdinaryIncome,
  paidFromAccount,
  payables,
  personalShare,
  receivables,
  sharesBalance,
  sharingReport,
  splitEqually,
  type SharedTxn,
} from './sharing.ts'

const RANGE = { from: '2026-12-01', to: '2026-12-31' }
let next = 0
const txn = (fields: Partial<SharedTxn>): SharedTxn => {
  next += 1
  const amount = fields.amount ?? 0
  return { id: `t${next}`, type: 'expense', status: 'confirmed', date: '2026-12-05', amount, amountInBaseCurrency: amount, ...fields }
}

// How a set of entries moves an account: what the balance code does with them
const cashFlow = (txns: SharedTxn[]) =>
  txns.reduce((sum, t) => {
    if (t.status !== 'confirmed' || t.isPhantom || t.type === 'transfer') return sum
    return t.type === 'income' ? sum + t.amount : sum - t.amount
  }, 0)

test('A: the user pays 300 000, a friend owes 150 000 and pays it back', () => {
  const bill = txn({ amount: 300_000, shares: [{ personId: null, amount: 150_000 }, { personId: 'friend', amount: 150_000 }] })
  const back = txn({ type: 'income', amount: 150_000, incomeKind: 'reimbursement', personId: 'friend', settlesId: bill.id })
  const r = sharingReport([bill, back], RANGE)
  assert.equal(r.spending.personal, 150_000)
  assert.equal(r.spending.gross, 300_000)
  assert.equal(r.totals.reimbursed, 150_000)
  assert.equal(r.totals.ordinaryIncome, 0)
  assert.equal(r.totals.owedToMe, 0)
  // Spending as every total counts it: the share; the reimbursement isn't income
  assert.equal(countedAmount(bill), 150_000)
  assert.equal(countedAmount(back), 0)
  // The account: 300 000 out, 150 000 back
  assert.equal(cashFlow([bill, back]), -150_000)
  assert.equal(receivables([bill, back])[0].status, 'settled')
})

test('B: Mom pays 200 000 for something that is all the user’s', () => {
  const bill = txn({ amount: 200_000, isPhantom: true, payerId: 'mom' })
  const r = sharingReport([bill], RANGE)
  assert.equal(r.spending.personal, 200_000)
  assert.equal(r.spending.paidByOthers, 200_000)
  assert.equal(r.spending.paidByMe, 0)
  assert.equal(r.people.mom.paidForMe, 200_000)
  // Nothing left the user's accounts, and nothing is owed (it wasn't asked back)
  assert.equal(cashFlow([bill]), 0)
  assert.equal(r.totals.iOwe, 0)
  assert.equal(countedAmount(bill), 200_000)
})

test('C: Mom sends 200 000 as support', () => {
  const gift = txn({ type: 'income', amount: 200_000, incomeKind: 'support', personId: 'mom' })
  const r = sharingReport([gift], RANGE)
  assert.equal(r.totals.ordinaryIncome, 200_000)
  assert.equal(r.totals.support, 200_000)
  assert.equal(r.people.mom.support, 200_000)
  assert.equal(countedAmount(gift), 200_000)
  assert.equal(cashFlow([gift]), 200_000)
})

test('D: a friend owes 150 000 and pays back 100 000', () => {
  const bill = txn({ amount: 300_000, shares: [{ personId: null, amount: 150_000 }, { personId: 'friend', amount: 150_000 }] })
  const back = txn({ type: 'income', amount: 100_000, incomeKind: 'reimbursement', personId: 'friend', settlesId: bill.id })
  const [debt] = receivables([bill, back])
  assert.equal(debt.outstanding, 50_000)
  assert.equal(debt.status, 'partial')
  assert.equal(sharingReport([bill, back], RANGE).totals.owedToMe, 50_000)
})

test('E: moving money between the user’s own accounts is neither income nor spending', () => {
  const move = txn({ type: 'transfer', amount: 500_000 })
  const r = sharingReport([move], RANGE)
  assert.equal(countedAmount(move), 0)
  assert.equal(r.spending.gross, 0)
  assert.equal(r.totals.ordinaryIncome, 0)
})

test('F: changing or deleting a bill updates what is owed and what was spent', () => {
  const bill = txn({ amount: 300_000, shares: [{ personId: null, amount: 150_000 }, { personId: 'friend', amount: 150_000 }] })
  const back = txn({ type: 'income', amount: 100_000, incomeKind: 'reimbursement', personId: 'friend', settlesId: bill.id })
  // The friend's share was really 100 000: now settled
  const edited = { ...bill, shares: [{ personId: null, amount: 200_000 }, { personId: 'friend', amount: 100_000 }] }
  assert.equal(receivables([edited, back])[0].status, 'settled')
  assert.equal(sharingReport([edited, back], RANGE).spending.personal, 200_000)
  // The bill deleted: nothing is owed, and the money that came back is still a reimbursement
  assert.deepEqual(receivables([back]), [])
  assert.equal(sharingReport([back], RANGE).totals.ordinaryIncome, 0)
})

test('a friend paying their own share at the till: only the user’s part leaves the account, nothing is owed', () => {
  const bill = txn({ amount: 30_000, shares: [{ personId: null, amount: 21_000 }, { personId: 'friend', amount: 9_000, paidDirectly: true }] })
  assert.equal(paidFromAccount(bill), 21_000)
  assert.equal(countedAmount(bill), 21_000)
  assert.deepEqual(receivables([bill]), [])
  const r = sharingReport([bill], RANGE)
  assert.equal(r.spending.gross, 30_000)
  assert.equal(r.spending.personal, 21_000)
  assert.equal(r.totals.owedToMe, 0)
  // One friend paid themselves, another owes: only the second is a debt
  const mixed = txn({
    amount: 30_000,
    shares: [
      { personId: null, amount: 10_000 },
      { personId: 'a', amount: 10_000, paidDirectly: true },
      { personId: 'b', amount: 10_000 },
    ],
  })
  assert.equal(paidFromAccount(mixed), 20_000)
  assert.deepEqual(
    receivables([mixed]).map((d) => [d.personId, d.outstanding]),
    [['b', 10_000]]
  )
})

test('a friend giving their part back into another account: the bill is paid in full, the return settles it', () => {
  const bill = txn({ amount: 30_000, shares: [{ personId: null, amount: 21_000 }, { personId: 'friend', amount: 9_000, returnedTo: 'cash', returnId: 'r1' }] })
  const back = txn({ id: 'r1', type: 'income', amount: 9_000, incomeKind: 'reimbursement', personId: 'friend', settlesId: bill.id })
  // The card paid 30 000; the cash account got 9 000 back: 21 000 out overall, none of it income
  assert.equal(paidFromAccount(bill), 30_000)
  assert.equal(cashFlow([bill, back]), -21_000)
  assert.equal(countedAmount(bill), 21_000)
  assert.equal(countedAmount(back), 0)
  assert.equal(receivables([bill, back])[0].status, 'settled')
})

test('the user owes their share of a bill someone else paid and asked back', () => {
  const bill = txn({ amount: 120_000, isPhantom: true, payerId: 'aziz', owedToPayer: true, shares: [{ personId: null, amount: 60_000 }, { personId: 'aziz', amount: 60_000 }] })
  assert.equal(payables([bill])[0].outstanding, 60_000)
  const paid = txn({ amount: 60_000, isSettlement: true, personId: 'aziz', settlesId: bill.id })
  assert.equal(payables([bill, paid])[0].status, 'settled')
  // Paying back isn't spending, though the money does leave the account
  assert.equal(countedAmount(paid), 0)
  assert.equal(personalShare(paid), 0)
  assert.equal(cashFlow([bill, paid]), -60_000)
})

test('a loan received is money in, not income', () => {
  const loan = txn({ type: 'income', amount: 1_000_000, incomeKind: 'loan', personId: 'bro' })
  assert.equal(isOrdinaryIncome(loan), false)
  assert.equal(sharingReport([loan], RANGE).totals.loans, 1_000_000)
  assert.equal(sharingReport([loan], RANGE).totals.ordinaryIncome, 0)
})

test('old entries without any of these fields work as before', () => {
  const plain = txn({ amount: 45_000 })
  const salary = txn({ type: 'income', amount: 5_000_000 })
  assert.equal(countedAmount(plain), 45_000)
  assert.equal(countedAmount(salary), 5_000_000)
  assert.equal(personalShare(plain), 45_000)
})

test('equal splits add up to the tiyin, and the balance shows what is left', () => {
  const shares = splitEqually(100_000, [null, 'a', 'b'])
  assert.deepEqual(
    shares.map((s) => s.amount),
    [33_333.34, 33_333.33, 33_333.33]
  )
  assert.equal(sharesBalance(100_000, shares), 0)
  assert.equal(sharesBalance(100_000, [{ personId: null, amount: 60_000 }]), 40_000)
})

test('a share in a foreign currency counts at the rate the bill was recorded at', () => {
  const bill = txn({ amount: 100, amountInBaseCurrency: 1_260_000, shares: [{ personId: null, amount: 40 }, { personId: 'x', amount: 60 }] })
  assert.equal(countedAmount(bill), 504_000)
  assert.equal(receivables([bill])[0].outstandingBase, 756_000)
})
