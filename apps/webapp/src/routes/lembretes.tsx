import { createFileRoute } from '@tanstack/react-router'
import { RemindersScreen } from '../reminders/RemindersScreen'

export const Route = createFileRoute('/lembretes')({
  component: RemindersScreen,
})
