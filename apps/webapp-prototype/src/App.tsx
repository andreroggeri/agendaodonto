// PROTOTYPE: three radically different designs of the Phase 1 app, switchable via ?variant=D|A|C. B was folded into D.
import { useState } from 'react'
import { PrototypeSwitcher } from './PrototypeSwitcher'
import VariantA from './variants/VariantA'
import VariantC from './variants/VariantC'
import VariantD from './variants/VariantD'
import StyleGuide from './variants/StyleGuide'

const VARIANTS = [
  { key: 'D', name: 'Sálvia, foco no dia' },
  { key: 'T', name: 'Guia de estilo (tokens)' },
  { key: 'A', name: 'Sálvia, menu lateral' },
  { key: 'C', name: 'Escuro compacto (react-big-calendar)' },
]

export default function App() {
  const [v, setV] = useState(() => new URLSearchParams(location.search).get('variant') ?? 'D')
  const change = (k: string) => {
    const u = new URL(location.href)
    u.searchParams.set('variant', k)
    history.replaceState(null, '', u)
    setV(k)
  }
  return (
    <>
      {v === 'A' && <VariantA />}
      {v === 'D' && <VariantD />}
      {v === 'T' && <StyleGuide />}
      {v === 'C' && <VariantC />}
      <PrototypeSwitcher variants={VARIANTS} current={v} onChange={change} />
    </>
  )
}
