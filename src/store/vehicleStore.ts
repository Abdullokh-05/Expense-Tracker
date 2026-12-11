import { create } from 'zustand'
import i18n from '@/lib/i18n'
import type { Category, Refuel, Vehicle } from '@/types'
import { createVehicle, deleteRefuel, deleteVehicle, getRefuels, getVehicles, putRefuel, updateVehicle } from '@/db/operations'
import { getCurrentUserId, useAppStore } from '@/store/appStore'
import { useAccountStore } from '@/store/accountStore'
import { useCategoryStore } from '@/store/categoryStore'
import { useTransactionStore } from '@/store/transactionStore'
import { getConverter } from '@/store/ratesStore'
import { paymentMethodOf } from '@/lib/accounts'
import { formatNumber, generateId, roundMoney } from '@/lib/utils'

// Everything a fill is saved from; the rest (ids, the expense, timestamps) is the store's job
export type RefuelDraft = Omit<Refuel, 'id' | 'userId' | 'transactionId' | 'createdAt' | 'updatedAt' | 'synced'>

// Fuel expenses go to Vehicle › Fuel, made the first time they're needed. Fixed ids, so two
// devices make the same ones.
const VEHICLE_CATEGORY = 'def-vehicle'
const FUEL_SUBCATEGORY = 'def-vehicle-fuel'

async function fuelCategory(): Promise<{ categoryId: string; subcategoryId: string }> {
  const { categories, addCategory } = useCategoryStore.getState()
  const userId = getCurrentUserId()
  let parent: Category | undefined = categories.find((c) => c.id === VEHICLE_CATEGORY)
  if (!parent) {
    parent = await addCategory({
      id: VEHICLE_CATEGORY,
      userId,
      name: i18n.t('fuel.vehicleCategory'),
      icon: '🚗',
      color: '#4A7BC8',
      kind: 'expense',
      isArchived: false,
    })
  }
  if (!useCategoryStore.getState().categories.some((c) => c.id === FUEL_SUBCATEGORY)) {
    await addCategory({
      id: FUEL_SUBCATEGORY,
      userId,
      name: i18n.t('fuel.fuelCategory'),
      icon: '⛽',
      color: parent.color,
      kind: 'expense',
      isArchived: false,
      parentId: parent.id,
    })
  }
  return { categoryId: parent.id, subcategoryId: FUEL_SUBCATEGORY }
}

interface VehicleStore {
  vehicles: Vehicle[]
  refuels: Refuel[]
  load: () => Promise<void>
  addVehicle: (data: Omit<Vehicle, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'synced'>) => Promise<Vehicle>
  editVehicle: (id: string, patch: Partial<Vehicle>) => Promise<void>
  // Removes the vehicle and its fills; the money they cost stays in History as expenses
  removeVehicle: (id: string) => Promise<void>
  // Creates a fill (no id) or changes one, and creates or updates its expense to match
  saveRefuel: (draft: RefuelDraft, id?: string) => Promise<Refuel>
  // Removes a fill and its expense
  removeRefuel: (id: string) => Promise<void>
}

export const useVehicleStore = create<VehicleStore>((set, get) => ({
  vehicles: [],
  refuels: [],

  load: async () => {
    const userId = getCurrentUserId()
    const [vehicles, refuels] = await Promise.all([getVehicles(userId), getRefuels(userId)])
    set({ vehicles, refuels })
  },

  addVehicle: async (data) => {
    const vehicle = await createVehicle({ ...data, userId: getCurrentUserId() })
    set((state) => ({ vehicles: [...state.vehicles, vehicle] }))
    return vehicle
  },

  editVehicle: async (id, patch) => {
    await updateVehicle(id, patch)
    set((state) => ({ vehicles: state.vehicles.map((v) => (v.id === id ? { ...v, ...patch } : v)) }))
  },

  removeVehicle: async (id) => {
    for (const refuel of get().refuels.filter((r) => r.vehicleId === id)) await deleteRefuel(refuel.id)
    await deleteVehicle(id)
    set((state) => ({
      vehicles: state.vehicles.filter((v) => v.id !== id),
      refuels: state.refuels.filter((r) => r.vehicleId !== id),
    }))
  },

  saveRefuel: async (draft, id) => {
    const previous = id ? get().refuels.find((r) => r.id === id) : undefined
    const vehicle = get().vehicles.find((v) => v.id === draft.vehicleId)
    const account = useAccountStore.getState().accounts.find((a) => a.id === draft.accountId)
    if (!vehicle) throw new Error('No such vehicle')
    if (!account) throw new Error('No account')

    // The expense: same money, same day, on Vehicle › Fuel, with what was bought in the note
    const base = useAppStore.getState().settings.baseCurrency
    const rate = account.currency === base ? 1 : getConverter()(1, account.currency, base)
    if (rate === null) throw new Error('No exchange rate')
    const { categoryId, subcategoryId } = await fuelCategory()
    const label = [
      `⛽ ${vehicle.name}`,
      `${formatNumber(draft.liters)} ${i18n.t('fuel.unitL')}`,
      `${formatNumber(draft.odometer)} ${i18n.t('fuel.unitKm')}`,
      draft.isFull ? i18n.t('fuel.fullTank') : null,
      draft.note,
    ]
      .filter(Boolean)
      .join(' · ')
    const expense = {
      type: 'expense' as const,
      amount: draft.amount,
      currency: account.currency,
      amountInBaseCurrency: roundMoney(draft.amount * rate),
      exchangeRate: rate,
      categoryId,
      subcategoryId,
      accountId: account.id,
      toAccountId: null,
      toAmount: null,
      date: draft.date,
      note: label,
      noteOriginal: label,
      paymentMethod: paymentMethodOf(account),
    }

    // One expense per fill: the one it has, if it still exists, else a new one
    const transactions = useTransactionStore.getState()
    let transactionId = previous?.transactionId ?? null
    if (transactionId && transactions.transactions.some((t) => t.id === transactionId)) {
      await transactions.editTransaction(transactionId, expense)
    } else {
      const created = await transactions.addTransaction({
        ...expense,
        userId: getCurrentUserId(),
        status: 'confirmed',
        noteLanguage: null,
        translationConfidence: null,
        recurringTransactionId: null,
      })
      transactionId = created.id
    }

    const now = new Date().toISOString()
    const refuel: Refuel = {
      ...draft,
      id: previous?.id ?? generateId(),
      userId: getCurrentUserId(),
      transactionId,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    }
    await putRefuel(refuel)
    set((state) => ({ refuels: [...state.refuels.filter((r) => r.id !== refuel.id), refuel] }))
    return refuel
  },

  removeRefuel: async (id) => {
    const refuel = get().refuels.find((r) => r.id === id)
    if (!refuel) return
    const transactions = useTransactionStore.getState()
    if (refuel.transactionId && transactions.transactions.some((t) => t.id === refuel.transactionId)) {
      await transactions.removeTransaction(refuel.transactionId)
    }
    await deleteRefuel(id)
    set((state) => ({ refuels: state.refuels.filter((r) => r.id !== id) }))
  },
}))
