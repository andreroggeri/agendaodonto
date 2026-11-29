import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../components/Placeholder'

export const Route = createFileRoute('/whatsapp')({
  component: () => <Placeholder title="WhatsApp" />,
})
