import { Button, Modal, NumberInput, Select, Text, Textarea } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useMediaQuery } from '@mantine/hooks'
import { useState } from 'react'
import { useApiReminderRulesCreate, useApiReminderRulesPartialUpdate } from '../api/generated/endpoints'
import type { ReminderRule, ReminderRuleRequest } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { FormError } from '../components/FormError'
import { media } from '../tokens'
import { MAX_LEAD_MINUTES, UNIT_OPTIONS, fromLeadTime, toLeadTime, type LeadUnit } from './lead-time'
import { PLACEHOLDER_HELP, exampleMessage } from './message'
import { useRefreshReminderRules } from './queries'
import classes from './Reminders.module.css'

// The rule being edited, or 'new'; null closes the dialog.
export type RuleFormTarget = ReminderRule | 'new' | null

export function RuleFormModal({ target, onClose }: { target: RuleFormTarget; onClose: () => void }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  // Keep the last rule on screen while the dialog fades out after `target` turns null.
  const [shown, setShown] = useState(target)
  if (target !== null && target !== shown) setShown(target)
  const editing = shown !== null && shown !== 'new'
  return (
    <Modal opened={target !== null} onClose={onClose} title={editing ? 'Editar regra' : 'Nova regra'} fullScreen={phone} centered>
      {shown !== null && <RuleForm key={editing ? shown.id : 'new'} rule={editing ? shown : null} onDone={onClose} />}
    </Modal>
  )
}

type Values = { amount: number | string; unit: LeadUnit; message: string }

const DEFAULT_RULE = { amount: 1, unit: 'days' as const, message: 'Olá {nome}, lembramos da sua consulta em {data} às {hora}.' }

function RuleForm({ rule, onDone }: { rule: ReminderRule | null; onDone: () => void }) {
  const refresh = useRefreshReminderRules()
  const create = useApiReminderRulesCreate()
  const update = useApiReminderRulesPartialUpdate()

  const form = useForm<Values, ReminderRuleRequest>({
    initialValues: rule ? { ...toLeadTime(rule.lead_minutes), message: rule.message } : DEFAULT_RULE,
    validate: {
      amount: (amount, { unit }) =>
        typeof amount === 'number' && Number.isInteger(amount) && amount >= 1 && fromLeadTime({ amount, unit }) <= MAX_LEAD_MINUTES
          ? null
          : 'A antecedência vai de 1 minuto a 30 dias.',
      message: (message) => (message.trim() ? null : 'Escreva a mensagem.'),
    },
    transformValues: ({ amount, unit, message }) => ({
      lead_minutes: fromLeadTime({ amount: Number(amount), unit }),
      message: message.trim(),
    }),
  })

  const { onSubmit, formError } = useApiSubmit(
    form,
    async (data) => {
      if (rule) await update.mutateAsync({ id: rule.id, data })
      else await create.mutateAsync({ data })
      await refresh()
      onDone()
    },
    { lead_minutes: 'amount' },
  )

  return (
    <form className={classes.form} onSubmit={onSubmit} noValidate>
      <div className={classes.formRow}>
        <NumberInput label="Antecedência" min={1} allowDecimal={false} data-autofocus {...form.getInputProps('amount')} />
        <Select label="Unidade" data={UNIT_OPTIONS} allowDeselect={false} {...form.getInputProps('unit')} />
      </div>
      <Textarea label="Mensagem" description={PLACEHOLDER_HELP} minRows={4} {...form.getInputProps('message')} />
      {form.values.message.trim() && (
        <div>
          <Text size="sm" fw={500} mb="xs">
            Exemplo
          </Text>
          <Text size="sm" className={classes.example}>
            {exampleMessage(form.values.message)}
          </Text>
        </div>
      )}
      {formError && <FormError message={formError} />}
      <div className={classes.formActions}>
        <Button variant="default" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          Salvar
        </Button>
      </div>
    </form>
  )
}
