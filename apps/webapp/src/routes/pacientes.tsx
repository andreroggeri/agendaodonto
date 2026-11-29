import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../components/Placeholder'

export const Route = createFileRoute('/pacientes')({
  component: () => <Placeholder title="Pacientes" />,
})
