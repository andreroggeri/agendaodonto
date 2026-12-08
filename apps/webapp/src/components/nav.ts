import { BellRing, Calendar, MessageCircle, ShieldPlus, Users, type LucideIcon } from 'lucide-react'

export type NavItem = {
  to: '/' | '/pacientes' | '/convenios' | '/lembretes' | '/mensagens'
  label: string
  icon: LucideIcon
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Agenda', icon: Calendar },
  { to: '/pacientes', label: 'Pacientes', icon: Users },
  { to: '/convenios', label: 'Convênios', icon: ShieldPlus },
  { to: '/lembretes', label: 'Lembretes', icon: BellRing },
  { to: '/mensagens', label: 'Mensagens', icon: MessageCircle },
]
