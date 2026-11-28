// PROTOTYPE: three radically different designs of the Phase 1 app, switchable via ?variant=A|B|C.
import { useState } from 'react'
import { PrototypeSwitcher } from './PrototypeSwitcher'
import VariantA from './variants/VariantA'
import VariantB from './variants/VariantB'
import VariantC from './variants/VariantC'

const VARIANTS = [
  { key: 'A', name: 'Mantine + FullCalendar, menu lateral' },
  { key: 'B', name: 'Tailwind + Schedule-X, foco no dia' },
  { key: 'C', name: 'Mantine + react-big-calendar, compacto' },
]

export default function App() {
  const [v, setV] = useState(() => new URLSearchParams(location.search).get('variant') ?? 'A')
  const change = (k: string) => {
    const u = new URL(location.href)
    u.searchParams.set('variant', k)
    history.replaceState(null, '', u)
    setV(k)
  }
  return (
    <>
      {v === 'A' && <VariantA />}
      {v === 'B' && <VariantB />}
      {v === 'C' && <VariantC />}
      <PrototypeSwitcher variants={VARIANTS} current={v} onChange={change} />
    </>
  )
}
