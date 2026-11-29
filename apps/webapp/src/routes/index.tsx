import { createFileRoute } from '@tanstack/react-router'
import { AgendaScreen } from '../agenda/AgendaScreen'

export const Route = createFileRoute('/')({
  component: AgendaScreen,
})
