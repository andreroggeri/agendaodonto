import { Button, Paper, Skeleton, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { applyApiErrors } from '../api/form-errors'
import { useApiDentalPlansCreate, useApiDentalPlansList } from '../api/generated/endpoints'
import type { DentalPlan } from '../api/generated/model'
import { FormError } from '../components/FormError'
import { iconSize } from '../tokens'
import { DeleteDentalPlanModal } from './DeleteDentalPlanModal'
import { DentalPlanRow } from './DentalPlanRow'
import classes from './DentalPlans.module.css'
import { NAME_MAX_LENGTH, validateName } from './name'
import { useRefreshDentalPlans } from './queries'

export function DentalPlansScreen() {
  const plans = useApiDentalPlansList()
  const [editingId, setEditingId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<DentalPlan | null>(null)

  return (
    <div className={classes.page}>
      <Title order={1}>Convênios</Title>
      <Text c="dimmed" mt="xs">
        Os convênios aparecem no cadastro de pacientes.
      </Text>

      <AddDentalPlanForm />

      <Paper className={classes.list} aria-busy={plans.isPending}>
        {plans.isPending ? (
          <LoadingRows />
        ) : plans.isError ? (
          <div className={classes.message} role="alert">
            <Text>Não foi possível carregar os convênios.</Text>
            <Button variant="default" className={classes.tap} onClick={() => void plans.refetch()} loading={plans.isFetching}>
              Tentar de novo
            </Button>
          </div>
        ) : plans.data.length === 0 ? (
          <div className={classes.message}>
            <Text fw={500}>Nenhum convênio cadastrado.</Text>
            <Text c="dimmed" size="sm">
              Adicione o primeiro no campo acima.
            </Text>
          </div>
        ) : (
          <ul className={classes.rows} aria-label="Convênios cadastrados">
            {plans.data.map((plan) => (
              <DentalPlanRow
                key={plan.id}
                plan={plan}
                editing={editingId === plan.id}
                onEdit={() => setEditingId(plan.id)}
                onDoneEditing={() => setEditingId(null)}
                onDelete={() => setDeleting(plan)}
              />
            ))}
          </ul>
        )}
      </Paper>

      <DeleteDentalPlanModal plan={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}

function AddDentalPlanForm() {
  const refresh = useRefreshDentalPlans()
  const create = useApiDentalPlansCreate()
  const [formError, setFormError] = useState<string | null>(null)
  const form = useForm({
    mode: 'uncontrolled',
    initialValues: { name: '' },
    validate: { name: validateName },
  })

  const submit = form.onSubmit(async (values) => {
    setFormError(null)
    try {
      await create.mutateAsync({ data: { name: values.name.trim() } })
      form.reset()
      await refresh()
    } catch (error) {
      setFormError(applyApiErrors(form, error))
    }
  })

  return (
    <form className={classes.addForm} onSubmit={submit} noValidate>
      <label htmlFor="new-dental-plan" className={classes.addLabel}>
        Novo convênio
      </label>
      <div className={classes.addRow}>
        <TextInput
          id="new-dental-plan"
          className={classes.grow}
          classNames={{ input: classes.tap }}
          placeholder="Nome do convênio"
          maxLength={NAME_MAX_LENGTH}
          autoComplete="off"
          key={form.key('name')}
          {...form.getInputProps('name')}
        />
        <Button type="submit" className={classes.tap} loading={create.isPending} leftSection={<Plus size={iconSize.md} aria-hidden />}>
          Adicionar
        </Button>
      </div>
      {formError && <FormError message={formError} />}
    </form>
  )
}

function LoadingRows() {
  return (
    <div className={classes.rows} aria-label="Carregando convênios">
      {[0, 1, 2].map((i) => (
        <div key={i} className={classes.row}>
          <Skeleton height="1em" width="40%" radius="sm" />
        </div>
      ))}
    </div>
  )
}
