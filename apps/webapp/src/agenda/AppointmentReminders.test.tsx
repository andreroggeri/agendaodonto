import { MantineProvider } from '@mantine/core'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Reminder } from '../api/generated/model'
import { mockScreen } from '../test/render'
import { theme } from '../theme'
import { AppointmentCard } from './AppointmentCard'
import { AppointmentReminders } from './AppointmentReminders'

const reminder = (id: number, status: Reminder['status'], lead_minutes = 1440): Reminder => ({
  id,
  rule: id,
  lead_minutes,
  due_at: new Date(2026, 11, 1, 14, 30).toISOString(),
  status,
})

function shown(reminders: Reminder[]) {
  mockScreen('laptop')
  render(
    <MantineProvider theme={theme} env="test">
      <AppointmentReminders reminders={reminders} />
    </MantineProvider>,
  )
}

describe('AppointmentReminders', () => {
  it('shows each Reminder with its rule, due time and result in Portuguese', () => {
    shown([
      reminder(1, 'planned'),
      reminder(2, 'sent', 60),
      reminder(3, 'no_whatsapp'),
      reminder(4, 'failed'),
      reminder(5, 'skipped'),
      reminder(6, 'cancelled'),
    ])

    const rows = within(screen.getByRole('list', { name: 'Lembretes da consulta' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('1 dia antes01/12, 14:30Planejado')
    expect(rows.map((row) => row.lastChild?.textContent)).toEqual([
      'Planejado',
      'Enviado',
      'Sem WhatsApp',
      'Falhou',
      'Ignorado',
      'Cancelado',
    ])
  })

  it('says when there are none', () => {
    shown([])
    expect(screen.getByText('Nenhum lembrete. Cadastre regras em Lembretes.')).toBeInTheDocument()
  })
})

describe('Reminder count on the Appointment card', () => {
  const card = (reminders: Reminder[], next = false) => {
    mockScreen('laptop')
    render(
      <MantineProvider theme={theme} env="test">
        <AppointmentCard
          appointment={{
            id: 1,
            patient: 1,
            patient_name: 'Paciente Alfa',
            patient_phone: '+5511911110001',
            patient_dental_plan_name: null,
            start: new Date(2026, 11, 2, 9).toISOString(),
            duration: 30,
            status: 'confirmed',
            reminders,
          }}
          next={next}
          onStatus={() => {}}
          onEdit={() => {}}
        />
      </MantineProvider>,
    )
    return screen.getByRole('article')
  }

  it('counts the Reminders in the muted line', () => {
    expect(card([reminder(1, 'sent'), reminder(2, 'planned', 60)])).toHaveTextContent('· 2 lembretes')
    expect(screen.getByText('· 2 lembretes')).not.toHaveAttribute('data-attention')
  })

  it('shows it on the Próximo card too', () => {
    expect(card([reminder(1, 'planned')], true)).toHaveTextContent('· 1 lembrete')
  })

  it('flags failed Reminders', () => {
    card([reminder(1, 'failed'), reminder(2, 'sent', 60)])
    expect(screen.getByText('· 2 lembretes (1 falhou)')).toHaveAttribute('data-attention', 'failed')
  })

  it('flags a Patient without WhatsApp', () => {
    card([reminder(1, 'no_whatsapp'), reminder(2, 'no_whatsapp', 60)])
    expect(screen.getByText('· 2 lembretes (2 sem WhatsApp)')).toHaveAttribute('data-attention', 'no_whatsapp')
  })

  it('leaves cancelled Reminders out, like those of a deleted rule', () => {
    // "1 hora antes" deleted (its Reminder cancelled), "2 horas antes" added.
    card([reminder(1, 'planned'), reminder(2, 'cancelled', 60), reminder(3, 'planned', 120)])
    expect(screen.getByText('· 2 lembretes')).toBeInTheDocument()
  })

  it('shows nothing when every Reminder is cancelled', () => {
    expect(card([reminder(1, 'cancelled')])).not.toHaveTextContent('lembrete')
  })

  it('shows nothing without Reminders', () => {
    expect(card([])).not.toHaveTextContent('lembrete')
  })
})
