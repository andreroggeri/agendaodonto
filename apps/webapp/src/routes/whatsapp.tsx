import { createFileRoute } from '@tanstack/react-router'
import { WhatsAppScreen } from '../whatsapp/WhatsAppScreen'

export const Route = createFileRoute('/whatsapp')({
  component: WhatsAppScreen,
})
