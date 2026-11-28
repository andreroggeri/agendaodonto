import { MantineProvider } from '@mantine/core'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Reminder } from '../api/generated/model'
import { mockScreen } from '../test/render'
import { theme } from '../theme'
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
