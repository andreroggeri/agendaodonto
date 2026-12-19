// Builds the Mantine theme and the CSS variables from tokens.ts. No values are invented here.
import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core'
import {
  borderWidth,
  color,
  font,
  fontSize,
  fontWeight,
  layout,
  lineHeight,
  palette,
  radius,
  shadow,
  space,
  status,
} from './tokens'

const px = (n: number) => `${n}px`
const em = (n: number) => `${n / 16}em`
const tuple = (ramp: readonly string[]) => [...ramp] as unknown as MantineColorsTuple
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
const prefixed = (prefix: string, values: Record<string, string | number>, unit = px) =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [`--ao-${prefix}${kebab(k)}`, typeof v === 'number' ? unit(v) : v]),
  )

export const theme = createTheme({
  colors: {
    salvia: tuple(palette.salvia),
    terracota: tuple(palette.terracota),
    areia: tuple(palette.areia),
    // Mantine's own gray defaults (hover, borders, disabled) become warm sand.
    // gray-0 starts at Cream, not Paper, so hovers on Paper (= white) stay visible.
    gray: tuple([palette.areia[1], ...palette.areia.slice(1)]),
  },
  primaryColor: 'salvia',
  primaryShade: 6,
  black: color.text,
  white: color.surface,
  fontFamily: font.body,
  lineHeights: { md: String(lineHeight.body) },
  headings: {
    fontFamily: font.heading,
    fontWeight: String(fontWeight.medium),
    sizes: {
      h1: { fontSize: px(fontSize.headline), lineHeight: String(lineHeight.tight) },
      h2: { fontSize: px(fontSize.title) },
      h3: { fontSize: px(fontSize.titleSm) },
    },
  },
  fontSizes: {
    xs: px(fontSize.caption),
    sm: px(fontSize.sm),
    md: px(fontSize.md),
    lg: px(fontSize.lg),
    xl: px(fontSize.titleSm),
  },
  spacing: { xs: px(space.xs), sm: px(space.sm), md: px(space.md), lg: px(space.lg), xl: px(space.xl) },
  radius: { sm: px(radius.sm), md: px(radius.md), lg: px(radius.lg), xl: px(radius.pill) },
  defaultRadius: 'md',
  shadows: { md: shadow.float },
  // Mantine's `sm` is a min-width; +1 so the breakpoint width itself is phone, like media.phone.
  breakpoints: { sm: em(layout.mobileBreakpoint + 1) },
  focusRing: 'auto',
  components: {
    Button: { defaultProps: { radius: 'xl' } },
    Badge: { defaultProps: { radius: 'xl' } },
    Paper: { defaultProps: { radius: 'lg', withBorder: true } },
  },
})

// FullCalendar v7 classic theme variables, mapped onto the semantic tokens.
const fullCalendarVariables = {
  '--fc-classic-background': color.surface,
  '--fc-classic-foreground': color.text,
  '--fc-classic-muted-foreground': color.textMuted,
  '--fc-classic-faint-foreground': color.textFaint,
  '--fc-classic-border': color.surfaceSunken,
  // Closed hours (outside business hours).
  '--fc-classic-faint': color.surfaceSunken,
  '--fc-classic-primary': color.primary,
  '--fc-classic-button': color.surface,
  '--fc-classic-button-border': color.border,
  '--fc-classic-button-foreground': color.text,
  '--fc-classic-button-strong': color.primary,
  '--fc-classic-button-strong-border': color.primary,
  '--fc-classic-button-outline': color.focus,
  '--fc-classic-today': color.accentSoft,
  '--fc-classic-now': color.accent,
  '--fc-classic-highlight': color.primarySoft,
}

const aoVariables: Record<string, string> = {
  ...prefixed('', color),
  ...Object.fromEntries(
    Object.entries(status).flatMap(([name, s]) => [
      [`--ao-status-${kebab(name)}`, s.solid],
      [`--ao-status-${kebab(name)}-bg`, s.bg],
      [`--ao-status-${kebab(name)}-fg`, s.fg],
    ]),
  ),
  '--ao-font-heading': font.heading,
  '--ao-font-body': font.body,
  ...prefixed('fs-', fontSize),
  ...prefixed('fw-', fontWeight, String),
  ...prefixed('space-', space),
  ...prefixed('radius-', radius),
  ...prefixed('border-', borderWidth),
  '--ao-shadow-float': shadow.float,
  '--ao-max-width': px(layout.maxWidth),
  '--ao-header-height': px(layout.headerHeight.desktop),
  '--ao-header-height-phone': px(layout.headerHeight.phone),
  '--ao-tab-bar-height': px(layout.tabBarHeight),
  '--ao-tab-indicator-pad-x': px(layout.tabIndicatorPadX),
  '--ao-touch-target': px(layout.touchTarget),
  '--ao-avatar': px(layout.avatar),
  ...prefixed('page-width-', layout.pageWidth),
  '--ao-agenda-list': px(layout.agendaList),
  '--ao-messages-list': px(layout.messagesList),
  '--ao-agenda-time': px(layout.agendaTime),
  '--ao-fab': px(layout.fab),
  '--ao-status-dot': px(layout.statusDot),
}

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: { ...aoVariables, ...fullCalendarVariables },
  // Mantine sets these per color scheme, so they must be overridden in `light`.
  light: {
    '--mantine-color-text': color.text,
    '--mantine-color-dimmed': color.textMuted,
    '--mantine-color-placeholder': color.textFaint,
    '--mantine-color-default-border': color.border,
    '--mantine-color-default-hover': color.surfaceSunken,
    '--mantine-color-error': color.danger,
  },
  dark: {},
})
