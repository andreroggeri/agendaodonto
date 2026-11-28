// PROTOTYPE: floating variant switcher. Never ships.
import { useEffect } from 'react'

export function PrototypeSwitcher({ variants, current, onChange }: {
  variants: { key: string; name: string }[]
  current: string
  onChange: (k: string) => void
}) {
  const i = Math.max(0, variants.findIndex((v) => v.key === current))
  const go = (d: number) => onChange(variants[(i + d + variants.length) % variants.length].key)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })
  if (!import.meta.env.DEV || new URLSearchParams(location.search).has('capture')) return null
  const btn = 'w-8 h-8 rounded-full hover:bg-white/20 text-lg leading-none'
  return (
    <div style={{ zIndex: 10000 }} className="fixed bottom-[84px] md:bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-fuchsia-700 text-white px-3 py-1.5 shadow-2xl ring-4 ring-fuchsia-300/60 font-mono text-sm">
      <button className={btn} onClick={() => go(-1)}>‹</button>
      <span className="px-2 whitespace-nowrap">PROTÓTIPO · {variants[i].key} ({variants[i].name})</span>
      <button className={btn} onClick={() => go(1)}>›</button>
    </div>
  )
}
