import { createFileRoute } from '@tanstack/react-router'
import { ClinicSettingsScreen } from '../settings/ClinicSettingsScreen'

export const Route = createFileRoute('/configuracoes')({
  component: ClinicSettingsScreen,
})
