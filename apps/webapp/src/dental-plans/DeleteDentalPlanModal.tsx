import { Button, Group, Modal, Text } from '@mantine/core'
import { useState } from 'react'
import { parseApiErrors } from '../api/form-errors'
import { useApiDentalPlansDestroy } from '../api/generated/endpoints'
import type { DentalPlan } from '../api/generated/model'
import { FormError } from '../components/FormError'
import classes from './DentalPlans.module.css'
import { useRefreshDentalPlans } from './queries'

export function DeleteDentalPlanModal({ plan, onClose }: { plan: DentalPlan | null; onClose: () => void }) {
  const refresh = useRefreshDentalPlans()
  const destroy = useApiDentalPlansDestroy()
  const [error, setError] = useState<string | null>(null)
  // Keep the name on screen while the modal fades out after `plan` turns null.
  const [shown, setShown] = useState(plan)
  if (plan !== null && plan !== shown) setShown(plan)

  const close = () => {
    setError(null)
    onClose()
  }

  const confirm = async () => {
    if (!plan) return
    setError(null)
    try {
      await destroy.mutateAsync({ id: plan.id })
      await refresh()
      close()
    } catch (e) {
      setError(parseApiErrors(e, []).formError)
    }
  }

  // Not in a portal, so the phone tap-target styles under the shell reach its buttons.
  return (
    <Modal opened={plan !== null} onClose={close} title="Excluir convênio" centered withinPortal={false} withCloseButton={false}>
      <Text>
        Excluir <strong>{shown?.name}</strong>? Isso não pode ser desfeito.
      </Text>
      {error && <FormError message={error} />}
      <Group justify="flex-end" mt="lg" gap="sm">
        <Button variant="default" className={classes.tap} onClick={close}>
          Cancelar
        </Button>
        <Button color="var(--ao-danger)" className={classes.tap} loading={destroy.isPending} onClick={() => void confirm()}>
          Excluir
        </Button>
      </Group>
    </Modal>
  )
}
