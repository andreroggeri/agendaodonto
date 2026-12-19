import { durationError } from '../agenda/appointments'
import type {
  ConversationAppointment,
  ConversationPatient,
  ReplyError,
  SchedulingActionRequest,
  SendSuggestionRequest,
  SuggestedReplyAction,
} from '../api/generated/model'
import { ApiError } from '../api/fetcher'

const TIME_ZONE = 'America/Sao_Paulo'
const weekday = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'short',
  timeZone: TIME_ZONE,
})
const dayMonth = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: TIME_ZONE,
})
const clock = new Intl.DateTimeFormat('pt-BR', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TIME_ZONE,
})

// "qui 15/01 15:00", in São Paulo time whatever the device's zone.
export function formatSlot(iso: string | null | undefined, separator = ' ') {
  if (!iso) return 'sem horário'
  const date = new Date(iso)
  return `${weekday.format(date).replace('.', '')} ${dayMonth.format(date)}${separator}${clock.format(date)}`
}

// The one line above the Draft text saying what Enviar will do to the Appointment book.
export function actionLine(action: SuggestedReplyAction) {
  switch (action.type) {
    case 'book':
      return `Agendar ${formatSlot(action.start, ', ')}`
    case 'move':
      return `Remarcar: ${formatSlot(action.appointment?.start)} → ${formatSlot(action.start)}`
    case 'cancel':
      return `Cancelar: ${formatSlot(action.appointment?.start)}`
    case 'offer_times':
      return `Oferecer horários: ${action.offered_times.map((t) => formatSlot(t)).join(', ')}`
  }
}

// Book and move set a time; cancel and offer_times have nothing to edit.
export const isTimed = (a: SuggestedReplyAction) => a.type === 'book' || a.type === 'move'

// Why Enviar can't run the action as it is. Removing the action always lets the text go.
export function actionHold(action: SuggestedReplyAction) {
  if (action.blocked_reason) return action.blocked_reason
  if (action.needs_patient) return 'Paciente não identificado.'
  if (action.type === 'book' && action.patient_id === null && !action.new_patient?.trim())
    return 'Informe o nome do paciente novo.'
  // "Paciente novo" fills in the contact's name, which can be longer than the backend allows.
  if ((action.new_patient?.length ?? 0) > 100) return 'Nome do paciente muito longo (máx. 100).'
  if (!isTimed(action)) return null
  if (!action.start) return 'Informe a data e o horário.'
  return durationError(action.duration)
}

// What the Dentist changed on the card, kept apart from what the model proposed.
export type ActionEdit = Partial<Pick<SchedulingActionRequest, 'start' | 'duration' | 'patient_id' | 'new_patient'>>

const sameTime = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && new Date(a).getTime() === new Date(b).getTime())

const isRetimed = (proposed: SuggestedReplyAction, action: SuggestedReplyAction) =>
  !sameTime(action.start, proposed.start) || action.duration !== proposed.duration

// A new time, duration or Patient: the Draft text may still say the old one, so she reviews it before sending.
export const isChanged = (p: SuggestedReplyAction, a: SuggestedReplyAction) =>
  isRetimed(p, a) || a.patient_id !== p.patient_id || a.new_patient !== p.new_patient

// The action with her edits on top. A new time or duration drops the clash (the server checks again on
// send); picking a Patient settles needs_patient.
export function editedAction(proposed: SuggestedReplyAction, edit: ActionEdit): SuggestedReplyAction {
  const next = { ...proposed, ...edit }
  const retimed = isRetimed(proposed, next)
  const picked = edit.patient_id != null || edit.new_patient != null
  return {
    ...next,
    blocked_reason: retimed ? '' : proposed.blocked_reason,
    needs_patient: proposed.needs_patient && !picked,
  }
}

export const NEW_PATIENT = 'new'

// Who a book can be for: the phone's Patients plus a new one. Null when there is nothing to pick:
// no match (it's a new Patient) or the one match the model already used.
export function patientOptions(proposed: SuggestedReplyAction, patients: readonly ConversationPatient[]) {
  if (proposed.type !== 'book' || patients.length === 0) return null
  if (patients.length === 1 && proposed.patient_id === patients[0].id) return null
  return [
    ...patients.map((p) => ({ value: String(p.id), label: p.name })),
    { value: NEW_PATIENT, label: 'Paciente novo' },
  ]
}

const inputParts = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: TIME_ZONE,
})

// The date and time inputs' values (YYYY-MM-DD, HH:MM) for a time, in São Paulo time.
export function slotInputs(iso: string | null) {
  if (!iso) return { date: '', time: '' }
  const part = Object.fromEntries(inputParts.formatToParts(new Date(iso)).map((p) => [p.type, p.value]))
  return { date: `${part.year}-${part.month}-${part.day}`, time: `${part.hour}:${part.minute}` }
}

// Back from the inputs to a time. Brazil dropped daylight saving in 2019, so São Paulo is always UTC−3.
export function slotStart(date: string, time: string) {
  return date && time ? `${date}T${time}:00-03:00` : null
}

const toActionRequest = (a: SuggestedReplyAction): SchedulingActionRequest => ({
  type: a.type,
  duration: a.duration,
  patient_id: a.patient_id,
  new_patient: a.new_patient,
  appointment_id: a.appointment_id,
  start: a.start,
  offered_times: a.offered_times,
})

// With AI scheduling on, a Draft's action must be confirmed on send (with her edits, or null when removed).
export function actionSendBody(
  enabled: boolean,
  proposed: SuggestedReplyAction | null | undefined,
  removed: boolean,
  edit: ActionEdit = {},
): SendSuggestionRequest {
  if (!enabled || !proposed) return {}
  // The backend takes the same values again without booking twice.
  if (actionRan(proposed)) return { action: toActionRequest(proposed) }
  return { action: removed ? null : toActionRequest(editedAction(proposed, edit)) }
}

// Booked, moved or cancelled by a send whose message then failed: shown as done, resent as is.
export const actionRan = (a: SuggestedReplyAction) => a.outcome === 'accepted' || a.outcome === 'edited'

// The line once the action ran: "Agendado: qui 15/01, 15:00".
export function doneLine(action: SuggestedReplyAction) {
  switch (action.type) {
    case 'book':
      return `Agendado: ${formatSlot(action.start, ', ')}`
    case 'move':
      return `Remarcado para ${formatSlot(action.start, ', ')}`
    case 'cancel':
      return `Cancelado: ${formatSlot(action.appointment?.start, ', ')}`
    case 'offer_times':
      return actionLine(action)
  }
}

// What a failed send tells about the action: why it couldn't run (nothing was booked or sent), or the
// Appointment it booked, moved or cancelled before the message failed.
export function sendFailure(error: unknown) {
  const data = error instanceof ApiError ? (error.data as Partial<ReplyError> | undefined) : undefined
  return {
    actionError: data?.code === 'action_failed' && data.detail ? data.detail : null,
    appointment: data?.appointment ?? null,
  }
}

// How sure a failed send is that its message didn't go. The backend turns a send away with a 4xx before
// Messaging gets it; a 504 may have been delivered; any other failure can't tell (a 503 can follow a send that
// went out but whose answer was lost).
export type Delivery = 'unsent' | 'unconfirmed' | 'maybe'

export function deliveryOf(error: unknown): Delivery {
  const status = error instanceof ApiError ? error.status : 0
  if (status === 504) return 'maybe'
  return status >= 400 && status < 500 ? 'unsent' : 'unconfirmed'
}

const SURENESS: Delivery[] = ['unsent', 'unconfirmed', 'maybe']

// The least sure of two: a later definite failure doesn't undo an earlier send that may have gone.
export const lessSure = (a: Delivery, b: Delivery) => (SURENESS.indexOf(a) >= SURENESS.indexOf(b) ? a : b)

const DELIVERY_NOTE: Record<Delivery, string> = {
  unsent: ' A mensagem não foi enviada.',
  unconfirmed: ' Não foi possível confirmar se a mensagem foi enviada; confira no WhatsApp.',
  maybe: '', // the composer's timeout warning says it
}

// Said after a send that ran the action but whose message failed or may not have gone.
export function appointmentNotice(
  type: SuggestedReplyAction['type'] | undefined,
  appointment: ConversationAppointment,
  delivery: Delivery,
) {
  const slot = formatSlot(appointment.start, ', ')
  const done =
    appointment.status === 'cancelled'
      ? `Consulta de ${slot} cancelada.`
      : type === 'move'
        ? `Consulta remarcada para ${slot}.`
        : `Consulta agendada para ${slot}.`
  return done + DELIVERY_NOTE[delivery]
}
