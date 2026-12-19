import { describe, expect, it } from 'vitest'
import type { SuggestedReplyAction } from '../api/generated/model'
import { actionHold, actionLine, actionSendBody, formatSlot } from './schedulingAction'

const THU = '2027-01-14T15:00:00-03:00'
const FRI = '2027-01-15T10:00:00-03:00'

const action = (extra: Partial<SuggestedReplyAction> = {}): SuggestedReplyAction => ({
  type: 'book',
  duration: 30,
  patient_id: 7,
  new_patient: null,
  appointment_id: null,
  start: THU,
  offered_times: [],
  needs_patient: false,
  blocked_reason: '',
  times_unverified: false,
  outcome: '',
  appointment: null,
  ...extra,
})

const current = { id: 3, start: THU, duration: 30, status: 'pending' } as const

describe('formatSlot', () => {
  it('shows weekday, day/month and time in São Paulo time', () => {
    expect(formatSlot('2027-01-14T18:00:00Z')).toBe('qui 14/01 15:00')
    expect(formatSlot(null)).toBe('sem horário')
  })
})

describe('actionLine', () => {
  it('says what Enviar will do for each action type', () => {
    expect(actionLine(action())).toBe('Agendar qui 14/01, 15:00')
    expect(
      actionLine(
        action({
          type: 'move',
          appointment_id: 3,
          appointment: current,
          start: FRI,
        }),
      ),
    ).toBe('Remarcar: qui 14/01 15:00 → sex 15/01 10:00')
    expect(
      actionLine(
        action({
          type: 'cancel',
          appointment_id: 3,
          appointment: current,
          start: null,
        }),
      ),
    ).toBe('Cancelar: qui 14/01 15:00')
    expect(actionLine(action({ type: 'offer_times', start: null, offered_times: [THU, FRI] }))).toBe(
      'Oferecer horários: qui 14/01 15:00, sex 15/01 10:00',
    )
  })
})

describe('actionHold', () => {
  it('holds Enviar while the time is blocked or no Patient is picked', () => {
    expect(actionHold(action())).toBeNull()
    expect(actionHold(action({ blocked_reason: 'Fora do horário de atendimento.' }))).toBe(
      'Fora do horário de atendimento.',
    )
    expect(actionHold(action({ patient_id: null, needs_patient: true }))).toBe('Paciente não identificado.')
  })
})

describe('actionSendBody', () => {
  it('sends the 7 proposed keys, null when removed, nothing when off or absent', () => {
    expect(actionSendBody(true, action(), false)).toEqual({
      action: {
        type: 'book',
        duration: 30,
        patient_id: 7,
        new_patient: null,
        appointment_id: null,
        start: THU,
        offered_times: [],
      },
    })
    expect(actionSendBody(true, action(), true)).toEqual({ action: null })
    expect(actionSendBody(false, action(), false)).toEqual({})
    expect(actionSendBody(true, null, false)).toEqual({})
  })
})
