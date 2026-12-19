import { describe, expect, it } from 'vitest'
import type { ConversationPatient, SuggestedReplyAction } from '../api/generated/model'
import {
  actionHold,
  actionLine,
  actionSendBody,
  editedAction,
  formatSlot,
  patientOptions,
  slotInputs,
  slotStart,
} from './schedulingAction'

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
    expect(actionHold(action({ patient_id: null, new_patient: ' ' }))).toBe('Informe o nome do paciente novo.')
    expect(actionHold(action({ patient_id: null, new_patient: 'A'.repeat(101) }))).toMatch(/muito longo \(máx\. 100\)/)
    expect(actionHold(action({ patient_id: null, new_patient: 'A'.repeat(100) }))).toBeNull()
    expect(actionHold(action({ start: null }))).toBe('Informe a data e o horário.')
    expect(actionHold(action({ duration: 4 }))).toBe('A duração vai de 5 a 480 minutos.')
    expect(actionHold(action({ type: 'cancel', start: null, duration: null }))).toBeNull()
  })
})

describe('editing the action', () => {
  it('clears a clash once the time or duration changes, and brings it back when undone', () => {
    const blocked = action({ blocked_reason: 'Conflito: 15:00 já ocupado.' })
    expect(editedAction(blocked, { start: FRI }).blocked_reason).toBe('')
    expect(editedAction(blocked, { duration: 20 }).blocked_reason).toBe('')
    expect(editedAction(blocked, { start: '2027-01-14T18:00:00Z' }).blocked_reason).toBe('Conflito: 15:00 já ocupado.')
  })

  it('settles needs_patient once a Patient or a new one is picked', () => {
    const unsure = action({ patient_id: null, needs_patient: true })
    expect(editedAction(unsure, {}).needs_patient).toBe(true)
    expect(editedAction(unsure, { patient_id: 8 }).needs_patient).toBe(false)
    expect(actionHold(editedAction(unsure, { new_patient: '' }))).toBe('Informe o nome do paciente novo.')
  })

  it('offers the matches and a new Patient, unless there is nothing to pick', () => {
    const patient = (id: number, name: string) => ({ id, name }) as ConversationPatient
    expect(patientOptions(action(), [patient(7, 'Ana'), patient(8, 'Bia')])).toEqual([
      { value: '7', label: 'Ana' },
      { value: '8', label: 'Bia' },
      { value: 'new', label: 'Paciente novo' },
    ])
    expect(patientOptions(action(), [patient(7, 'Ana')])).toBeNull()
    expect(patientOptions(action({ patient_id: null, needs_patient: true }), [patient(7, 'Ana')])).toHaveLength(2)
    expect(patientOptions(action({ patient_id: null, new_patient: 'Ana' }), [])).toBeNull()
    expect(patientOptions(action({ type: 'move' }), [patient(7, 'Ana'), patient(8, 'Bia')])).toBeNull()
  })

  it('round-trips a time through the inputs in São Paulo time', () => {
    expect(slotInputs('2027-01-14T18:00:00Z')).toEqual({ date: '2027-01-14', time: '15:00' })
    expect(slotInputs(null)).toEqual({ date: '', time: '' })
    expect(slotStart('2027-01-14', '15:00')).toBe(THU)
    expect(slotStart('', '15:00')).toBeNull()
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

  it('sends her edits', () => {
    const { action: sent } = actionSendBody(true, action(), false, { start: FRI, duration: 60 })
    expect(sent).toMatchObject({ start: FRI, duration: 60 })
  })
})
