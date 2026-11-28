// Mantine theme + CSS variables, generated from tokens.ts. No values are invented here.
import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core'
import { color, font, fontSize, layout, palette, radius, space, status } from './tokens'

const px = (n: number) => `${n}px`
const tuple = (r: readonly string[]) => [...r] as unknown as MantineColorsTuple

export const salviaTheme = createTheme({
  colors: { salvia: tuple(palette.salvia), terracota: tuple(palette.terracota), areia: tuple(palette.areia) },
  primaryColor: 'salvia',
  primaryShade: 6,
  black: color.text,
  fontFamily: font.body,
  headings: {
    fontFamily: font.heading,
    fontWeight: '500',
    sizes: { h1: { fontSize: px(fontSize.h1) }, h2: { fontSize: px(fontSize.h2) }, h3: { fontSize: px(fontSize.h3) } },
  },
  fontSizes: { xs: px(fontSize.xs), sm: px(fontSize.sm), md: px(fontSize.md), lg: px(fontSize.lg), xl: px(fontSize.xl) },
  spacing: { xs: px(space.xs), sm: px(space.sm), md: px(space.md), lg: px(space.lg), xl: px(space.xl) },
  radius: { sm: px(radius.sm), md: px(radius.md), lg: px(radius.lg), xl: px(radius.pill) },
  defaultRadius: 'md',
  breakpoints: { sm: `${layout.mobileBreakpoint / 16}em` },
  components: {
    Button: { defaultProps: { radius: 'xl' } },
    Badge: { defaultProps: { radius: 'xl' }, styles: { root: { textTransform: 'none', fontWeight: 500 } } },
    Paper: { defaultProps: { radius: 'lg' }, styles: { root: { background: color.surface, border: `1px solid ${color.border}` } } },
    TextInput: { defaultProps: { radius: 'md' } },
  },
})

// Semantic tokens as CSS variables (--ao-*), plus FullCalendar's theme variables mapped onto them.
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {
    ...Object.fromEntries(Object.entries(color).map(([k, v]) => [`--ao-${k}`, v])),
    ...Object.fromEntries(Object.entries(status).flatMap(([k, v]) => [[`--ao-status-${k}`, v.solid], [`--ao-status-${k}-bg`, v.bg], [`--ao-status-${k}-fg`, v.fg]])),
    '--fc-classic-button': color.surface,
    '--fc-classic-button-border': color.border,
    '--fc-classic-button-strong': color.primary,
    '--fc-classic-button-strong-border': color.primary,
    '--fc-classic-button-foreground': color.text,
    '--fc-classic-button-outline': color.focus,
    '--fc-classic-primary': color.primary,
    '--fc-classic-background': color.surface,
    '--fc-classic-foreground': color.text,
    '--fc-classic-muted-foreground': color.textMuted,
    '--fc-classic-faint-foreground': color.textFaint,
    '--fc-classic-border': palette.areia[2],
    '--fc-classic-today': color.accentSoft,
    '--fc-classic-now': color.accent,
    '--fc-classic-highlight': color.primarySoft,
  },
  light: {},
  dark: {},
})

// Compatibility exports used by the variants.
export const SURFACE = { page: color.page, card: color.surface, border: color.border, text: color.text, muted: color.textMuted }
export const STATUS = status
