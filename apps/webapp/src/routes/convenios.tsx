import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../components/Placeholder'

export const Route = createFileRoute('/convenios')({
  component: () => <Placeholder title="Convênios" />,
})
