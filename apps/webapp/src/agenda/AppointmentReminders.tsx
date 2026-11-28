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
