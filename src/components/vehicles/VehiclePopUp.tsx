import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { FuelType, Vehicle } from '@/types'
import { useVehicleStore } from '@/store/vehicleStore'
import { PopUp } from '@/components/ui/PopUp'
import { ConfirmDialog } from '@/components/ui/BottomSheet'
import { Button } from '@/components/ui/Button'
import { toast } from '@/components/ui/Toast'

const FUEL_TYPES: FuelType[] = ['petrol', 'diesel', 'methane', 'propane', 'hybrid', 'electric']

interface VehiclePopUpProps {
  isOpen: boolean
  onClose: () => void
  // Edits this one; without it a new vehicle is added
  vehicle?: Vehicle
  onCreated?: (vehicle: Vehicle) => void
}

// A vehicle: what to call it, make and model, fuel, and the plate if wanted
export const VehiclePopUp: React.FC<VehiclePopUpProps> = ({ isOpen, onClose, vehicle, onCreated }) => {
  const { t } = useTranslation()
  const { refuels, addVehicle, editVehicle, removeVehicle } = useVehicleStore()
  const [name, setName] = useState('')
  const [brand, setBrand] = useState('')
  const [model, setModel] = useState('')
  const [fuelType, setFuelType] = useState<FuelType>('petrol')
  const [registration, setRegistration] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setName(vehicle?.name ?? '')
    setBrand(vehicle?.brand ?? '')
    setModel(vehicle?.model ?? '')
    setFuelType(vehicle?.fuelType ?? 'petrol')
    setRegistration(vehicle?.registration ?? '')
    setDeleting(false)
  }, [isOpen, vehicle])

  const fills = vehicle ? refuels.filter((r) => r.vehicleId === vehicle.id).length : 0

  const save = async () => {
    // Without a name, make and model will do
    const shown = name.trim() || [brand.trim(), model.trim()].filter(Boolean).join(' ')
    if (!shown) return toast.error(t('fuel.nameRequired'))
    setSaving(true)
    try {
      const data = {
        name: shown,
        brand: brand.trim() || null,
        model: model.trim() || null,
        fuelType,
        registration: registration.trim() || null,
      }
      if (vehicle) await editVehicle(vehicle.id, data)
      else onCreated?.(await addVehicle({ ...data, isArchived: false }))
      toast.success(vehicle ? t('settings.saved') : t('fuel.vehicleAdded'))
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
        title={vehicle ? t('fuel.editVehicle') : t('fuel.newVehicle')}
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
          <label className="field">
            <span className="field-label">{t('fuel.vehicleName')}</span>
            <span className="input">
              <input value={name} maxLength={40} placeholder={t('fuel.vehicleNamePlaceholder')} onChange={(e) => setName(e.target.value)} />
            </span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              <span className="field-label">{t('fuel.brand')}</span>
              <span className="input">
                <input value={brand} maxLength={30} placeholder="Chevrolet" onChange={(e) => setBrand(e.target.value)} />
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t('fuel.model')}</span>
              <span className="input">
                <input value={model} maxLength={30} placeholder="Cobalt" onChange={(e) => setModel(e.target.value)} />
              </span>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              <span className="field-label">{t('fuel.fuelType')}</span>
              <span className="input">
                <select value={fuelType} onChange={(e) => setFuelType(e.target.value as FuelType)}>
                  {FUEL_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`fuel.type_${type}`)}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{t('fuel.registration')}</span>
              <span className="input">
                <input value={registration} maxLength={20} placeholder="01 A 123 BC" onChange={(e) => setRegistration(e.target.value)} />
              </span>
            </label>
          </div>
          {vehicle && (
            <button type="button" className="btn ghost text-danger-text self-center" onClick={() => setDeleting(true)}>
              <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
              {t('fuel.deleteVehicle')}
            </button>
          )}
        </form>
      </PopUp>

      <ConfirmDialog
        isOpen={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          if (!vehicle) return
          try {
            await removeVehicle(vehicle.id)
            toast.success(t('fuel.vehicleDeleted'))
            onClose()
          } catch {
            toast.error(t('common.error'))
          }
        }}
        title={t('fuel.deleteVehicleTitle', { name: vehicle?.name ?? '' })}
        description={t('fuel.deleteVehicleText', { count: fills })}
        confirmLabel={t('common.delete')}
        danger
      />
    </>
  )
}
