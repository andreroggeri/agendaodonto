import { useApiDentalPlansDestroy } from '../api/generated/endpoints'
import type { DentalPlan } from '../api/generated/model'
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal'
import { useRefreshDentalPlans } from './queries'

export function DeleteDentalPlanModal({ plan, onClose }: { plan: DentalPlan | null; onClose: () => void }) {
  const refresh = useRefreshDentalPlans()
  const destroy = useApiDentalPlansDestroy()

  return (
    <ConfirmDeleteModal
      title="Excluir convênio"
      name={plan?.name ?? null}
      deleting={destroy.isPending}
      onConfirm={async () => {
        if (!plan) return
        await destroy.mutateAsync({ id: plan.id })
        await refresh()
      }}
      onClose={onClose}
    />
  )
}
