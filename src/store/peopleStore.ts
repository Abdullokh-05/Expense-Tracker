import { create } from 'zustand'
import type { Person, PersonKind } from '@/types'
import { createPerson, getPeople, updatePerson } from '@/db/operations'
import { getCurrentUserId } from '@/store/appStore'
import { useTransactionStore } from '@/store/transactionStore'

interface PeopleStore {
  people: Person[]
  load: () => Promise<void>
  addPerson: (name: string, kind?: PersonKind) => Promise<Person>
  editPerson: (id: string, patch: Partial<Person>) => Promise<void>
  // The person with this name (any case), made if there isn't one
  personNamed: (name: string) => Promise<Person>
  // Expenses from before people existed name who paid as text: each name becomes a person,
  // linked to its expenses. Safe to run on every start; it only touches what isn't linked.
  adoptPayerNames: () => Promise<void>
}

export const usePeopleStore = create<PeopleStore>((set, get) => ({
  people: [],

  load: async () => {
    set({ people: await getPeople(getCurrentUserId()) })
  },

  addPerson: async (name, kind = 'other') => {
    const person = await createPerson({ userId: getCurrentUserId(), name: name.trim(), kind, isArchived: false })
    set((state) => ({ people: [...state.people, person] }))
    return person
  },

  editPerson: async (id, patch) => {
    await updatePerson(id, patch)
    set((state) => ({ people: state.people.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
  },

  personNamed: async (name) => {
    const clean = name.trim()
    const existing = get().people.find((p) => p.name.trim().toLowerCase() === clean.toLowerCase())
    if (existing) {
      if (existing.isArchived) await get().editPerson(existing.id, { isArchived: false })
      return existing
    }
    return get().addPerson(clean)
  },

  adoptPayerNames: async () => {
    const { transactions, editTransaction } = useTransactionStore.getState()
    const unlinked = transactions.filter((txn) => txn.isPhantom && txn.paidBy?.trim() && !txn.payerId)
    for (const txn of unlinked) {
      const person = await get().personNamed(txn.paidBy!)
      await editTransaction(txn.id, { payerId: person.id })
    }
  },
}))
