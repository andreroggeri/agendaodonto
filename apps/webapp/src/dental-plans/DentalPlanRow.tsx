import { ActionIcon, Button, Text, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { applyApiErrors } from '../api/form-errors'
import { useApiDentalPlansPartialUpdate } from '../api/generated/endpoints'
import type { DentalPlan } from '../api/generated/model'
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
          <ActionIcon variant="subtle" color="gray" className={classes.icon} aria-label={`Renomear ${plan.name}`} onClick={onEdit}>
            <Pencil size={iconSize.md} aria-hidden />
          </ActionIcon>
          <ActionIcon variant="subtle" color="gray" className={classes.icon} aria-label={`Excluir ${plan.name}`} onClick={onDelete}>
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
  const [formError, setFormError] = useState<string | null>(null)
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

  const submit = form.onSubmit(async (values) => {
    setFormError(null)
    try {
      await update.mutateAsync({ id: plan.id, data: { name: values.name.trim() } })
      await refresh()
      onDone()
    } catch (error) {
      setFormError(applyApiErrors(form, error))
    }
  })

  return (
    <form className={classes.renameForm} onSubmit={submit} noValidate>
      <TextInput
        aria-label={`Novo nome para ${plan.name}`}
        className={classes.grow}
        classNames={{ input: classes.tap }}
        maxLength={NAME_MAX_LENGTH}
        autoComplete="off"
        ref={input}
        onKeyDown={(event) => event.key === 'Escape' && onDone()}
        key={form.key('name')}
        {...form.getInputProps('name')}
      />
      <div className={classes.renameActions}>
        <Button type="submit" variant="light" className={classes.tap} loading={update.isPending}>
          Salvar
        </Button>
        <Button variant="default" className={classes.tap} onClick={onDone}>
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
