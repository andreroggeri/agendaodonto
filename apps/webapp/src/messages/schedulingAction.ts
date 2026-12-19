import type { SchedulingActionRequest, SendSuggestionRequest, SuggestedReplyAction } from '../api/generated/model'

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

// Why Enviar can't run the action as it is. Removing the action always lets the text go.
export function actionHold(action: SuggestedReplyAction) {
  if (action.blocked_reason) return action.blocked_reason
  if (action.needs_patient) return 'Paciente não identificado.'
  return null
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

// With AI scheduling on, a Draft's action must be confirmed on send (as proposed, or null when removed).
export function actionSendBody(
  enabled: boolean,
  proposed: SuggestedReplyAction | null | undefined,
  removed: boolean,
): SendSuggestionRequest {
  if (!enabled || !proposed) return {}
  return { action: removed ? null : toActionRequest(proposed) }
}
