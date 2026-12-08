import { Button } from '@mantine/core'
import { Link } from '@tanstack/react-router'
import { Check, MessageCircle, Phone, UserX, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Appointment } from '../api/generated/model'
import { formatPhone } from '../patients/phone'
import { iconSize } from '../tokens'
import { ReminderCount } from './AppointmentReminders'
import { durationOf, formatTime, startOf, statusOf, type Status } from './appointments'
import classes from './Agenda.module.css'
import { StatusBadge } from './StatusBadge'

const ACTIONS: { status: Status; label: string; Icon: typeof Check }[] = [
  { status: 'confirmed', label: 'Confirmar', Icon: Check },
  { status: 'no_show', label: 'Faltou', Icon: UserX },
  { status: 'cancelled', label: 'Cancelar', Icon: X },
]

type Props = {
  appointment: Appointment
  // The Próximo card: the next Patient today.
  next?: boolean
  // The status being saved for this card, if any.
  saving?: Status
  onStatus: (status: Status) => void
  onEdit: () => void
  // A row under the status buttons (the phone's Ligar and WhatsApp).
  contact?: ReactNode
}

export function AppointmentCard({ appointment, next = false, saving, onStatus, onEdit, contact }: Props) {
  const status = statusOf(appointment)
  const time = formatTime(startOf(appointment))
  const duration = `${durationOf(appointment)} min`
  const name = appointment.patient_name

  return (
    <article
      className={classes.card}
      data-next={next || undefined}
      data-status={status}
      aria-label={`${time}, ${name}`}
    >
      <div className={classes.cardTop}>
        {!next && (
          <div className={classes.time}>
            <span className={`${classes.timeValue} ao-num`}>{time}</span>
            <span className={`${classes.caption} ao-num`}>{duration}</span>
          </div>
        )}
        <div className={classes.cardMain}>
          <div className={classes.nameRow}>
            <button type="button" className={classes.name} onClick={onEdit} aria-label={`Editar consulta de ${name}`}>
              {name}
            </button>
            <div className={classes.nameTrailing}>
              {appointment.patient_phone.trim() && (
                <Link
                  to="/mensagens"
                  search={{ patientId: appointment.patient }}
                  className={classes.messageLink}
                  aria-label={`Abrir conversa de ${name}`}
                  title="Abrir conversa"
                >
                  <MessageCircle size={iconSize.md} aria-hidden />
                </Link>
              )}
              <StatusBadge status={status} />
            </div>
          </div>
          {next ? (
            <p className={`${classes.details} ao-num`}>
              {/* Time · duration · plan, as DESIGN.md's Próximo card. */}
              <span className={classes.nextWhen}>Próximo, às {time}</span>
              {[duration, appointment.patient_dental_plan_name].filter(Boolean).map((part) => ` · ${part}`)}
              <ReminderCount reminders={appointment.reminders} />
            </p>
          ) : (
            <p className={`${classes.details} ao-num`}>
              <Phone size={iconSize.sm} aria-hidden /> {formatPhone(appointment.patient_phone)}
              <ReminderCount reminders={appointment.reminders} />
            </p>
          )}
        </div>
      </div>
      <div className={classes.actions} data-next={next || undefined}>
        {ACTIONS.map(({ status: target, label, Icon }) => (
          <Button
            key={target}
            size="xs"
            variant="default"
            leftSection={<Icon size={iconSize.sm} aria-hidden />}
            aria-pressed={status === target}
            disabled={status === target || (saving !== undefined && saving !== target)}
            loading={saving === target}
            onClick={() => onStatus(target)}
          >
            {label}
          </Button>
        ))}
      </div>
      {contact}
    </article>
  )
}
