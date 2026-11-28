// Agenda Odonto design tokens. The ONE place colors, type, spacing and radius are defined.
// Everything else (Mantine theme, CSS variables, FullCalendar colors) is generated from this file.
// Rule: components never use a hex value or pixel size that isn't in here.

// ---- 1. Raw palette (10-step ramps, 0 = lightest). Only the semantic layer below reads these.
export const palette = {
  salvia: ['#f2f5f1', '#e3ebe0', '#c7d6c3', '#a8bfa4', '#8aa787', '#72926f', '#5f7a61', '#4c634e', '#3b4f3c', '#2a392b'],
  terracota: ['#fdf3ec', '#fbe8d8', '#f5ccad', '#eeac7d', '#e48a50', '#d66a2e', '#c2541c', '#a04316', '#7f3514', '#5f2810'],
  areia: ['#fffdf9', '#faf7f2', '#f3eee6', '#e8e1d6', '#d6ccbd', '#a8a29e', '#706960', '#57514a', '#3d3833', '#2d2a26'],
  ocre: { fg: '#7a5a12', bg: '#f6ecd0', solid: '#c99a2e' },
  verde: { fg: '#2f5a3a', bg: '#dcebdc', solid: '#3f7a4f' },
  tijolo: { fg: '#8a2a2a', bg: '#f6dcdc', solid: '#a63d3d' },
  cinza: { fg: '#6b655d', bg: '#ece8e1', solid: '#a8a29e' },
} as const

// ---- 2. Semantic tokens. Screens use these names, never the raw palette.
export const color = {
  page: palette.areia[1],
  surface: palette.areia[0],
  surfaceSunken: palette.areia[2],
  border: palette.areia[3],
  borderStrong: palette.areia[4],
  text: palette.areia[9],
  textMuted: palette.areia[6],
  textFaint: palette.areia[5],
  onPrimary: '#ffffff', // text and icons on a filled primary or accent
  primary: palette.salvia[6], // buttons, selected nav, links. Max one filled primary button per screen.
  primarySoft: palette.salvia[1], // selected backgrounds, avatars, previews
  primaryText: palette.salvia[7], // brand wordmark, primary text on light bg
  accent: palette.terracota[6], // sparing: "Próximo", today marker, now line, the + button. Never for status.
  accentSoft: palette.terracota[0],
  accentBorder: palette.terracota[2],
  focus: palette.salvia[4],
} as const

// Appointment status. Each is far from primary (sage) and accent (terracotta) on purpose.
export const status = {
  pending: palette.ocre,
  confirmed: palette.verde,
  'no-show': palette.tijolo,
  cancelled: palette.cinza,
} as const

// ---- 3. Type
export const font = {
  heading: 'Fraunces, Georgia, serif', // page titles and names only
  body: 'Inter, system-ui, sans-serif', // everything else
}
export const fontSize = { xs: 12, sm: 14, md: 16, lg: 18, xl: 20, h3: 20, h2: 24, h1: 30 } as const
export const fontWeight = { regular: 400, medium: 500, bold: 600 } as const

// ---- 4. Spacing (4px grid) and shape
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const
export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const // pill = buttons, badges, nav items
export const shadow = { float: '0 4px 12px rgba(45,42,38,.18)' } as const // only for floating things (+ button)

// ---- 5. Layout
export const layout = {
  mobileBreakpoint: 768, // below: bottom tab bar, single column, day view
  maxWidth: 1400,
  headerHeight: { desktop: 64, mobile: 52 },
  tabBarHeight: 68,
  touchTarget: 44, // minimum tap size on phone
} as const
