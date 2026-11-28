// PROTOTYPE design tokens: "Sálvia e terracota" (direction 4).
// Sage is the main color, terracotta is a sparing accent, cream is the page.
import { createTheme, type MantineColorsTuple } from '@mantine/core'
import type { Status } from './data'

const salvia: MantineColorsTuple = [
  '#f2f5f1', '#e3ebe0', '#c7d6c3', '#a8bfa4', '#8aa787', '#72926f', '#5f7a61', '#4c634e', '#3b4f3c', '#2a392b',
]
const terracota: MantineColorsTuple = [
  '#fdf3ec', '#fbe8d8', '#f5ccad', '#eeac7d', '#e48a50', '#d66a2e', '#c2541c', '#a04316', '#7f3514', '#5f2810',
]

export const SURFACE = {
  page: '#faf7f2', // cream
  card: '#fffdf9',
  border: '#e8e1d6',
  text: '#2d2a26',
  muted: '#7a7268',
}

// Status colors: each one far from sage (main) and terracotta (accent).
export const STATUS: Record<Status, { fg: string; bg: string; solid: string }> = {
  pending: { fg: '#7a5a12', bg: '#f6ecd0', solid: '#c99a2e' }, // ochre
  confirmed: { fg: '#2f5a3a', bg: '#dcebdc', solid: '#3f7a4f' }, // deep green, darker than sage
  'no-show': { fg: '#8a2a2a', bg: '#f6dcdc', solid: '#a63d3d' }, // brick
  cancelled: { fg: '#6b655d', bg: '#ece8e1', solid: '#a8a29e' }, // warm gray
}

export const salviaTheme = createTheme({
  colors: { salvia, terracota },
  primaryColor: 'salvia',
  primaryShade: 6,
  fontFamily: 'Inter, system-ui, sans-serif',
  headings: { fontFamily: 'Fraunces, Georgia, serif', fontWeight: '500' },
  defaultRadius: 'md',
  black: SURFACE.text,
})
