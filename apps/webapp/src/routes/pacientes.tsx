import { createFileRoute } from '@tanstack/react-router'
import { PatientsScreen } from '../patients/PatientsScreen'

export const Route = createFileRoute('/pacientes')({
  component: PatientsScreen,
})
