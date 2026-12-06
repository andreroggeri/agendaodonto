import { ActionIcon, Button, Text, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useApiDentalPlansPartialUpdate } from '../api/generated/endpoints'
import type { DentalPlan } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { iconSize } from '../tokens'
import { FormError } from '../components/FormError'
import classes from './DentalPlans.module.css'
import { NAME_MAX_LENGTH, validateName } from './name'
import { useRefreshDentalPlans } from './queries'

type Props = {
  plan: DentalPlan
  editing: boolean
  onEdit: () => void
  onDoneEditing: () => void
  onDelete: () => void
}

export function DentalPlanRow({ plan, editing, onEdit, onDoneEditing, onDelete }: Props) {
  return (
    <li className={classes.row}>
      {editing ? (
        <RenameForm plan={plan} onDone={onDoneEditing} />
      ) : (
        <>
          <Text fw={500} className={classes.grow}>
            {plan.name}
          </Text>
          <ActionIcon
            variant="subtle"
            color="gray"
            className={classes.icon}
            aria-label={`Renomear ${plan.name}`}
            onClick={onEdit}
          >
            <Pencil size={iconSize.md} aria-hidden />
          </ActionIcon>
          <ActionIcon
            variant="subtle"
            color="gray"
            className={classes.icon}
            aria-label={`Excluir ${plan.name}`}
            onClick={onDelete}
          >
            <Trash2 size={iconSize.md} aria-hidden />
          </ActionIcon>
        </>
      )}
    </li>
  )
}

function RenameForm({ plan, onDone }: { plan: DentalPlan; onDone: () => void }) {
  const refresh = useRefreshDentalPlans()
  const update = useApiDentalPlansPartialUpdate()
  const input = useRef<HTMLInputElement>(null)
  // Focus the name, selected, so typing replaces it.
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const form = useForm({
    mode: 'uncontrolled',
    initialValues: { name: plan.name },
    validate: { name: validateName },
  })

  const { onSubmit, formError } = useApiSubmit(form, async (values) => {
    await update.mutateAsync({ id: plan.id, data: { name: values.name.trim() } })
    await refresh()
    onDone()
  })

  return (
    <form className={classes.renameForm} onSubmit={onSubmit} noValidate>
      <TextInput
        aria-label={`Novo nome para ${plan.name}`}
        className={classes.grow}
        maxLength={NAME_MAX_LENGTH}
        autoComplete="off"
        ref={input}
        onKeyDown={(event) => event.key === 'Escape' && onDone()}
        key={form.key('name')}
        {...form.getInputProps('name')}
      />
      <div className={classes.renameActions}>
        <Button type="submit" variant="light" loading={update.isPending}>
          Salvar
        </Button>
        <Button variant="default" onClick={onDone}>
          Cancelar
        </Button>
      </div>
      {formError && (
        <div className={classes.full}>
          <FormError message={formError} />
        </div>
      )}
    </form>
  )
}
