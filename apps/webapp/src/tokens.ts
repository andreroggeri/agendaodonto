// The one place colors, type, sizes, spacing, radius, shadow and breakpoints are defined.
// theme.ts turns these into the Mantine theme and the --ao-* / --fc-* CSS variables.
// Components never use a hex value or pixel size that is not in here (see tokens.test.ts).

// Raw ramps (0 = lightest). Only the semantic layer below reads these.
export const palette = {
  salvia: [
    '#f2f5f1',
    '#e3ebe0',
    '#c7d6c3',
    '#a8bfa4',
    '#8aa787',
    '#72926f',
    '#5f7a61',
    '#4c634e',
    '#3b4f3c',
    '#2a392b',
  ],
  terracota: [
    '#fdf3ec',
    '#fbe8d8',
    '#f5ccad',
    '#eeac7d',
    '#e48a50',
    '#d66a2e',
    '#c2541c',
    '#a04316',
    '#7f3514',
    '#5f2810',
  ],
  areia: ['#fffdf9', '#faf7f2', '#f3eee6', '#e8e1d6', '#d6ccbd', '#a8a29e', '#706960', '#57514a', '#3d3833', '#2d2a26'],
} as const

// Appointment status. Fixed across badges, calendar events and charts.
// `onSolid` is the text on a solid fill (calendar events): white where it reads, Ink on the light ones.
export const status = {
  pending: { solid: '#c99a2e', bg: '#f6ecd0', fg: '#7a5a12', onSolid: palette.areia[9] },
  confirmed: { solid: '#3f7a4f', bg: '#dcebdc', fg: '#2f5a3a', onSolid: '#ffffff' },
  noShow: { solid: '#a63d3d', bg: '#f6dcdc', fg: '#8a2a2a', onSolid: '#ffffff' },
  cancelled: { solid: '#a8a29e', bg: '#ece8e1', fg: '#6b655d', onSolid: palette.areia[9] },
} as const

export const color = {
  page: palette.areia[1],
  surface: palette.areia[0],
  surfaceSunken: palette.areia[2],
  border: palette.areia[3],
  borderStrong: palette.areia[4],
  text: palette.areia[9],
  textMuted: palette.areia[6],
  textFaint: palette.areia[5],
  onPrimary: '#ffffff',
  primary: palette.salvia[6],
  primaryText: palette.salvia[7],
  primarySoft: palette.salvia[1],
  focus: palette.salvia[4],
  // Terracotta marks "now" and "next" only. Never status, success, errors or decoration.
  accent: palette.terracota[6],
  accentText: palette.terracota[7],
  accentSoft: palette.terracota[0],
  accentBorder: palette.terracota[2],
  // Errors (form fields, failed requests). Same ink as no-show / failed Reminders.
  danger: status.noShow.fg,
} as const

// Fonts are self-hosted through @fontsource-variable (see main.tsx).
export const font = {
  heading: "'Fraunces Variable', Fraunces, Georgia, serif",
  body: "'Inter Variable', Inter, system-ui, sans-serif",
} as const

export const fontSize = {
  caption: 12,
  tabLabel: 11,
  sm: 14,
  nav: 15,
  md: 16,
  lg: 18,
  titleSm: 20,
  wordmarkPhone: 19,
  title: 24,
  headlinePhone: 26,
  headline: 30,
  display: 56,
} as const

export const fontWeight = { regular: 400, medium: 500, bold: 600 } as const

export const lineHeight = { tight: 1.3, body: 1.55 } as const

// 4px grid.
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const

export const borderWidth = { hairline: 1, focus: 2 } as const

export const iconSize = { sm: 14, md: 18, tab: 22, fab: 26 } as const

// Only for things that float over content (the phone + button, chart tooltips).
export const shadow = { float: '0 4px 12px rgba(45, 42, 38, 0.18)' } as const

export const layout = {
  mobileBreakpoint: 768, // at or below: bottom tab bar, single column
  maxWidth: 1400,
  headerHeight: { desktop: 64, phone: 52 },
  tabBarHeight: 68,
  tabIndicatorPadX: 14,
  touchTarget: 44,
  avatar: 44, // Patient initials in the Patient list
  // Reading width of narrow screens (see DESIGN.md, Layout).
  pageWidth: { dentalPlans: 560, patients: 760, reminders: 860, whatsapp: 460, settings: 760 },
  agendaList: 420, // today's Appointments beside the week calendar
  messagesList: 340, // conversation list beside the active thread
  agendaTime: 56, // time column of an Appointment card
  fab: 56, // the phone's floating + (new Appointment) button
  statusDot: 8, // WhatsApp connection dot
} as const

export const media = {
  phone: `(max-width: ${layout.mobileBreakpoint}px)`,
} as const
