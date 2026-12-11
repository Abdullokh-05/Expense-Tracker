import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Users } from 'lucide-react'
import type { Person } from '@/types'
import { useAppStore } from '@/store/appStore'
import { usePeopleStore } from '@/store/peopleStore'
import { useTransactionStore } from '@/store/transactionStore'
import { useUiStore } from '@/store/uiStore'
import { sharingReport } from '@/lib/sharing'
import { formatListAmount, getDateRange, MASK } from '@/lib/utils'
import { PageHeader, GlassIconButton } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { PersonPopUp } from '@/components/people/PersonPopUp'

type Period = 'month' | 'quarter' | 'year' | 'all'

// People & sharing: what the user really spent (their share) against what moved through their
// accounts, who paid for them, what came back, and who owes whom. A period and a person narrow
// it; debts are always as they stand today.
export const PeoplePage: React.FC = () => {
  const { t } = useTranslation()
  const base = useAppStore((s) => s.settings.baseCurrency)
  const masked = useUiStore((s) => s.amountsHidden)
  const people = usePeopleStore((s) => s.people)
  const transactions = useTransactionStore((s) => s.transactions)

  const [period, setPeriod] = useState<Period>('month')
  const [personId, setPersonId] = useState<string | null>(null)
  // undefined = closed, null = a new person
  const [open, setOpen] = useState<Person | null | undefined>(undefined)

  const range = useMemo(() => {
    if (period === 'all') return { from: '0000-01-01', to: '9999-12-31' }
    if (period === 'year') return getDateRange('year')
    if (period === 'quarter') return { from: getDateRange('month', -2).from, to: getDateRange('month').to }
    return getDateRange('month')
  }, [period])

  const report = useMemo(() => sharingReport(transactions, range, personId), [transactions, range, personId])
  const everyone = useMemo(() => sharingReport(transactions, { from: '0000-01-01', to: '9999-12-31' }), [transactions])
  const money = (amount: number) => (masked ? MASK : formatListAmount(amount, base, base))
  const shown = people.filter((p) => !p.isArchived)
  const hidden = people.filter((p) => p.isArchived)

  const row = (label: string, value: number, sub?: string, tone?: 'in' | 'out') => (
    <div className="frow">
      <span className="frow-main">
        <span className="frow-title">{label}</span>
        {sub && <span className="frow-sub">{sub}</span>}
      </span>
      <span className={`amt${tone === 'in' && value > 0 ? ' in' : ''}${masked ? ' masked' : ''}`}>{money(value)}</span>
    </div>
  )

  const personSub = (id: string) => {
    const p = everyone.people[id]
    if (!p) return t('share.nothingYet')
    return [
      p.owesMe > 0 ? t('share.owesYouShort', { amount: money(p.owesMe) }) : null,
      p.iOwe > 0 ? t('share.youOweShort', { amount: money(p.iOwe) }) : null,
      p.paidForMe > 0 ? t('share.paidForYouShort', { amount: money(p.paidForMe) }) : null,
      p.support > 0 ? t('share.supportShort', { amount: money(p.support) }) : null,
    ]
      .filter(Boolean)
      .join(' · ') || t('share.allSquareShort')
  }

  return (
    <div className="flex flex-col gap-5 w-full max-w-[640px] mx-auto">
      <PageHeader
        title={t('share.title')}
        back={{ label: t('common.back') }}
        action={
          <GlassIconButton label={t('share.newPersonTitle')} onClick={() => setOpen(null)}>
            <Plus size={22} strokeWidth={1.75} />
          </GlassIconButton>
        }
      />

      {/* What is owed, as it stands */}
      <div className="tiles">
        <div className="ktile">
          <span className="t-cap">{t('share.owedToYou')}</span>
          <span className={`ktile-val${report.totals.owedToMe > 0 ? ' text-in' : ''}${masked ? ' masked' : ''}`}>{money(report.totals.owedToMe)}</span>
        </div>
        <div className="ktile">
          <span className="t-cap">{t('share.youOweTotal')}</span>
          <span className={`ktile-val${masked ? ' masked' : ''}`}>{money(report.totals.iOwe)}</span>
        </div>
      </div>

      <div className="chips" role="group" aria-label={t('share.period')}>
        {(['month', 'quarter', 'year', 'all'] as Period[]).map((p) => (
          <button key={p} type="button" className={`chip${period === p ? ' on' : ''}`} aria-pressed={period === p} onClick={() => setPeriod(p)}>
            {t(`share.period_${p}`)}
          </button>
        ))}
      </div>
      {shown.length > 0 && (
        <div className="chips" role="group" aria-label={t('share.person')}>
          <button type="button" className={`chip${personId === null ? ' on' : ''}`} aria-pressed={personId === null} onClick={() => setPersonId(null)}>
            {t('share.everyone')}
          </button>
          {shown.map((p) => (
            <button key={p.id} type="button" className={`chip${personId === p.id ? ' on' : ''}`} aria-pressed={personId === p.id} onClick={() => setPersonId(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="t-over px-4">{t('share.spending')}</h2>
        <div className="fgroup">
          {row(t('share.gross'), report.spending.gross, t('share.grossSub'))}
          {row(t('share.personal'), report.spending.personal, t('share.personalSub'))}
          {row(t('share.paidByYou'), report.spending.paidByMe)}
          {row(t('share.paidByOthers'), report.spending.paidByOthers)}
          {row(t('share.sharedBills'), report.spending.shared, t('share.sharedCount', { count: report.spending.sharedCount }))}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="t-over px-4">{t('share.moneyIn')}</h2>
        <div className="fgroup">
          {row(t('share.reimbursed'), report.totals.reimbursed, t('share.reimbursedSub'), 'in')}
          {row(t('share.support'), report.totals.support, t('share.supportSub'), 'in')}
          {row(t('share.loans'), report.totals.loans, t('share.loansSub'))}
          {row(t('share.ordinaryIncome'), report.totals.ordinaryIncome, t('share.ordinaryIncomeSub'), 'in')}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="t-over px-4">{t('share.people')}</h2>
        {shown.length === 0 ? (
          <div className="empty">
            <span className="empty-ico">
              <Users size={24} strokeWidth={1.75} />
            </span>
            <p className="t-sub">{t('share.noPeople')}</p>
            <Button onClick={() => setOpen(null)}>
              <Plus size={18} strokeWidth={2} aria-hidden="true" />
              {t('share.newPersonTitle')}
            </Button>
          </div>
        ) : (
          <div className="fgroup">
            {shown.map((p) => (
              <button key={p.id} type="button" className="frow tall" onClick={() => setOpen(p)}>
                <span className="cico" style={{ '--c': '#5E6AD2' } as React.CSSProperties} aria-hidden="true">
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="frow-main">
                  <span className="frow-title">{p.name}</span>
                  <span className="frow-sub">{personSub(p.id)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        {hidden.length > 0 && (
          <div className="chips px-4">
            {hidden.map((p) => (
              <button key={p.id} type="button" className="chip" onClick={() => setOpen(p)}>
                {p.name}
              </button>
            ))}
          </div>
        )}
        <p className="fsec-cap">{t('share.howItWorks')}</p>
      </section>

      <PersonPopUp isOpen={open !== undefined} onClose={() => setOpen(undefined)} person={open ?? undefined} />
    </div>
  )
}
