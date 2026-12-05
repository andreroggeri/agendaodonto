import { createFileRoute } from '@tanstack/react-router'
import { DentalPlansScreen } from '../dental-plans/DentalPlansScreen'

export const Route = createFileRoute('/convenios')({
  component: DentalPlansScreen,
})
