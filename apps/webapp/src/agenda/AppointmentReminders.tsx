import { Badge, Text } from '@mantine/core'
import type { Reminder, ReminderStatusEnum } from '../api/generated/model'
import { formatLeadTime } from '../reminders/lead-time'
import classes from './AppointmentReminders.module.css'

export const REMINDER_STATUS_LABEL: Record<ReminderStatusEnum, string> = {
  planned: 'Planejado',
  sent: 'Enviado',
  no_whatsapp: 'Sem WhatsApp',
  failed: 'Falhou',
  skipped: 'Ignorado',
  cancelled: 'Cancelado',
}

// "28/11, 14:30"
const formatDue = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// The Appointment's Reminders, one per Reminder rule, with each one's result.
export function AppointmentReminders({ reminders }: { reminders: readonly Reminder[] }) {
  return (
    <section aria-labelledby="appointment-reminders">
      <Text id="appointment-reminders" size="sm" fw={500} mb="xs">
        Lembretes
      </Text>
      {reminders.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nenhum lembrete. Cadastre regras em Lembretes.
        </Text>
      ) : (
        <ul className={classes.list} aria-label="Lembretes da consulta">
          {reminders.map((reminder) => (
            <li key={reminder.id} className={classes.row}>
              <span>{formatLeadTime(reminder.lead_minutes)}</span>
              <span className={`${classes.due} ao-num`}>{formatDue(reminder.due_at)}</span>
              <Badge className={classes.badge} data-status={reminder.status} variant="light">
                {REMINDER_STATUS_LABEL[reminder.status]}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// "· 2 lembretes" for an Appointment card. Tinted, with the problem spelled out, when a Reminder
// failed or the Patient has no WhatsApp, so the Dentist sees it without opening the Appointment.
// Cancelled Reminders (cancelled Appointment, deleted rule) never go out, so they are not counted.
export function ReminderCount({ reminders: all }: { reminders: readonly Reminder[] }) {
  const reminders = all.filter((r) => r.status !== 'cancelled')
  if (reminders.length === 0) return null
  const failed = reminders.filter((r) => r.status === 'failed').length
  const noWhatsapp = reminders.filter((r) => r.status === 'no_whatsapp').length
  const problems = [
    failed > 0 && `${failed} ${failed === 1 ? 'falhou' : 'falharam'}`,
    noWhatsapp > 0 && `${noWhatsapp} sem WhatsApp`,
  ].filter(Boolean)
  const attention = failed > 0 ? 'failed' : noWhatsapp > 0 ? 'no_whatsapp' : undefined
  return (
    <span className={classes.count} data-attention={attention}>
      {' · '}
      {plural(reminders.length, 'lembrete', 'lembretes')}
      {problems.length > 0 && ` (${problems.join(', ')})`}
    </span>
  )
}
