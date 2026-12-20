---
name: Dra. Luana Elisa Doretto Campos
description: Practice tool for one Dentist. Cream paper, sage ink, one terracotta mark for "now".
colors:
  primary: "#5f7a61"
  primary-text: "#4c634e"
  primary-soft: "#e3ebe0"
  focus: "#8aa787"
  accent: "#c2541c"
  accent-text: "#a04316"
  accent-soft: "#fdf3ec"
  accent-border: "#f5ccad"
  page: "#faf7f2"
  surface: "#fffdf9"
  surface-sunken: "#f3eee6"
  border: "#e8e1d6"
  border-strong: "#d6ccbd"
  text: "#2d2a26"
  text-muted: "#706960"
  text-faint: "#a8a29e"
  on-primary: "#ffffff"
  status-pending: "#c99a2e"
  status-pending-bg: "#f6ecd0"
  status-pending-fg: "#7a5a12"
  status-confirmed: "#3f7a4f"
  status-confirmed-bg: "#dcebdc"
  status-confirmed-fg: "#2f5a3a"
  status-no-show: "#a63d3d"
  status-no-show-bg: "#f6dcdc"
  status-no-show-fg: "#8a2a2a"
  status-cancelled: "#a8a29e"
  status-cancelled-bg: "#ece8e1"
  status-cancelled-fg: "#6b655d"
typography:
  display:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "56px"
    fontWeight: 500
    lineHeight: 1
    fontFeature: "\"tnum\" 1"
  headline:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "30px"
    fontWeight: 500
    lineHeight: 1.3
  title:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: 1.35
  title-sm:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.4
  body-lg:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  body-sm:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "10px"
  lg: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "36px"
    padding: "0 18px"
  button-default:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "36px"
    padding: "0 18px"
  button-light:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-text}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "36px"
    padding: "0 18px"
  button-disabled:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.text-faint}"
    rounded: "{rounded.pill}"
  fab-new-appointment:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
    size: "56px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "12px"
  card-next:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "12px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    height: "36px"
  nav-item:
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  nav-item-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  tab-bar-item-active:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-text}"
    rounded: "{rounded.pill}"
  segmented-control:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
  badge-status-pending:
    backgroundColor: "{colors.status-pending-bg}"
    textColor: "{colors.status-pending-fg}"
    rounded: "{rounded.pill}"
  badge-status-confirmed:
    backgroundColor: "{colors.status-confirmed-bg}"
    textColor: "{colors.status-confirmed-fg}"
    rounded: "{rounded.pill}"
  badge-status-no-show:
    backgroundColor: "{colors.status-no-show-bg}"
    textColor: "{colors.status-no-show-fg}"
    rounded: "{rounded.pill}"
  badge-status-cancelled:
    backgroundColor: "{colors.status-cancelled-bg}"
    textColor: "{colors.status-cancelled-fg}"
    rounded: "{rounded.pill}"
  verdict-better:
    backgroundColor: "{colors.status-confirmed-bg}"
    textColor: "{colors.status-confirmed-fg}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    padding: "5px 12px"
  verdict-worse:
    backgroundColor: "{colors.status-no-show-bg}"
    textColor: "{colors.status-no-show-fg}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    padding: "5px 12px"
  verdict-watch:
    backgroundColor: "{colors.status-pending-bg}"
    textColor: "{colors.status-pending-fg}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    padding: "5px 12px"
  verdict-same:
    backgroundColor: "{colors.status-cancelled-bg}"
    textColor: "{colors.status-cancelled-fg}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    padding: "5px 12px"
  period-note:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-text}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    padding: "2px 10px"
---

# Design System: Dra. Luana Elisa Doretto Campos

## Overview

**Creative North Star: "The Clinic Day Book"**

The app reads like a well-kept paper appointment book on a clinic desk: cream paper, sand hairlines, sage ink for the practice's own marks, and a single terracotta pencil mark for whatever is happening now. It is a working tool for one Dentist, used mostly on a laptop at the desk and for quick checks on a phone. It is calm and dense enough to run a day from, never decorative.

Depth comes from tone and hairlines, not shadows. Surfaces are a slightly lighter cream than the page, separated by 1px sand borders. Shape is soft: pills for everything you press or that labels a state, 16px corners for cards. Type pairs a warm optical-size serif (Fraunces) for titles, Patient names and big numerals with Inter for everything else, always with tabular figures where numbers line up.

The system is built in code from one token file. In the real app, `tokens.ts` stays the single source: Mantine theme, `--ao-*` CSS variables and FullCalendar's theme variables are all generated from it. Light theme only in Phase 1. UI copy is Brazilian Portuguese.

**Key Characteristics:**
- Cream page, lighter cream cards, sand hairlines; flat.
- Sage is the one action color; terracotta marks "now" only.
- Four fixed status colors, the same on every screen and in the calendar.
- Fraunces for titles, Patient names and large numerals; Inter for the rest.
- Pills for buttons, badges, chips, nav items and segmented controls.
- One motion moment, and it respects reduced motion.

## Colors

A warm, low-chroma palette: three 10-step ramps (sálvia, terracota, areia) plus four fixed status sets. Screens use semantic names only, never raw ramp steps.

### Primary
- **Sálvia** (primary, salvia.6): filled primary button, active top-nav pill, selected week-strip day, current-period bars and Breakdown bars in charts, links, caret.
- **Deep Sálvia** (primary-text, salvia.7): the wordmark in the header, active tab-bar label, primary-colored text on light backgrounds.
- **Sálvia Wash** (primary-soft, salvia.1): selected backgrounds (active tab-bar pill, WhatsApp header item when selected), Patient avatars, text selection, FullCalendar highlight.
- **Sálvia Focus** (focus, salvia.4): the 2px focus ring.

### Secondary
- **Terracota** (accent, terracota.6): the "now" mark. FullCalendar now line, today's date number in the week strip, the floating + (new Appointment) button on phone.
- **Terracota Ink** (accent-text, terracota.7): text inside accent-soft surfaces (the period note "até dia 28", the Próximo card label).
- **Terracota Wash** (accent-soft, terracota.0) with **Terracota Edge** (accent-border, terracota.2): the Próximo (next Patient) card, the period note chip, today's column in FullCalendar.

### Tertiary: Appointment status
Each status has a solid (calendar events, chart series, dots), a tint background and a dark foreground (badges, verdict chips). The hues sit far from sage and terracotta on purpose.
- **Ocre** (status-pending): pending. Also the "watch" verdict tone.
- **Verde** (status-confirmed): confirmed / attended. Also the "better" verdict tone and the WhatsApp-connected dot.
- **Tijolo** (status-no-show): no-show. Also the "worse" verdict tone and failed Reminders.
- **Cinza** (status-cancelled): cancelled. Also the "same" verdict tone.

### Neutral (areia)
- **Cream Page** (page, areia.1): app background, sticky header background.
- **Paper** (surface, areia.0): cards, bottom tab bar, inputs, default buttons, chart tooltips.
- **Sunken Sand** (surface-sunken, areia.2): segmented-control track, empty bar tracks, disabled controls, FullCalendar grid lines, chart grid lines, Breakdown row rules.
- **Sand Hairline** (border, areia.3): card borders, header and tab-bar borders, question-band dividers.
- **Strong Sand** (border-strong, areia.4): scrollbar thumb; previous-period bars in charts.
- **Ink** (text, areia.9): body and heading text.
- **Muted Ink** (text-muted, areia.6): captions, secondary lines, axis labels, inactive tab-bar items.
- **Faint Ink** (text-faint, areia.5): disabled text, "skipped" bars, footnotes.

### Named Rules
**The One Mark of Now Rule.** Terracotta means "now" or "next": the now line, today, the Próximo card, the period still in progress, the + button. At most one terracotta moment per region. Never use it for status, success, errors or decoration.

**The Fixed Status Rule.** Pending, confirmed, no-show and cancelled always use ocre, verde, tijolo and cinza, in badges, calendar events and charts alike. No screen invents a fifth status color or recolors one.

**The Semantic Names Rule.** Components read `color.*` and `status.*`, never `palette.*` ramps or hex literals. A value missing from `tokens.ts` gets added there first.

## Typography

**Display Font:** Fraunces (with Georgia, serif), optical size axis 9–144, weights 400 and 500.
**Body Font:** Inter (with system-ui, sans-serif), weights 400, 500, 600.

**Character:** Fraunces brings a warm, bookish voice to the few words that carry identity (the practice name, a Patient's name, a question, a headline number). Inter does all the work in between and stays out of the way.

### Hierarchy
- **Display** (Fraunces 500, 56px desktop / 44px phone, line-height 1, tabular): the answer numeral in a stats question band. Only for one big number per block.
- **Headline** (Fraunces 500, 30px; 26px on phone): page title (date on Agenda, period on Estatísticas, "Convênios", "Lembretes").
- **Title** (Fraunces 500, 24px): section headings, stats questions, the Próximo Patient name (20px on phone).
- **Title small** (Fraunces 500, 20px): the header wordmark (19px phone), card titles such as a Reminder rule name, "Conectado".
- **Body large** (Inter 400, 18px): appointment time in a card on desktop.
- **Body** (Inter 400, 16px; 500 for names in lists): default text. Patient names in Appointment cards are Inter 500 at 16–17px.
- **Body small** (Inter 400, 14px): captions, secondary lines, legends, chart labels, Breakdown labels.
- **Label** (Inter 500, 14px): buttons, badges, verdict chips, segmented control.
- **Caption** (Inter 400, 12px): durations, Breakdown notes, helper text.

### Named Rules
**The Fraunces Is for Names Rule.** Fraunces only sets page titles, section/question headings, Patient names in featured places, the practice wordmark and large numerals. Labels, buttons, chips, tables and body copy are Inter.

**The Tabular Figures Rule.** Any number that is compared or aligned (stat numerals, Breakdown values, chart tooltips, times) uses tabular figures (`font-variant-numeric: tabular-nums`, class `.ao-num`).

## Layout

- **Grid:** 4px base. Steps xs 4, sm 8, md 12, lg 16, xl 24, xxl 32. Larger gaps seen in the build: 48px between a stats question column and its chart, 64px page-bottom padding on desktop.
- **Shell width:** content max 1400px, centered. Reading surfaces narrow further: stats page 1180px, Reminder settings 860px, Patient list 760px, Convênios 560px, WhatsApp card 460px.
- **Header:** sticky, page-colored, 1px bottom hairline. 64px tall on desktop with 16px side padding; 52px on phone with 12px side padding.
- **Breakpoint:** one breakpoint at 768px (`layout.mobileBreakpoint`; Mantine `sm` = 769px in em, so 768px is phone). At 768px and below: bottom tab bar, single column, day view instead of week view.
- **Desktop Agenda:** two columns, 420px list of today's Appointments beside the week calendar (FullCalendar timeGridWeek, 07:00–20:00; Sunday shows only when the Clinic opens on Sunday or has an Appointment then), 24px gap.
- **Stats question band:** two columns on desktop (340px text column, chart column 1fr), 32px vertical padding, a 1px sand hairline above each band. Stacks to one column on phone with 16px padding and gaps.
- **Phone:** fixed bottom tab bar 68px; the page gets 80px bottom padding so nothing hides under it. Floating + button sits 16px from the right and 84px from the bottom.
- **Touch:** minimum tap target 44px on phone.

## Elevation & Depth

Flat by default. Depth is tonal: Paper (surface) cards on a Cream (page) background, edged by 1px Sand Hairline borders. Shadows are reserved for things that float above the page.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 4px 12px rgba(45,42,38,.18)`): the floating + button on phone and chart tooltips. Nothing else.

### Named Rules
**The Hairline, Not Shadow Rule.** Cards, panels, lists and the tab bar separate from the page with a 1px border, never a shadow. If something has a shadow it must be floating over content.

## Shapes

Soft and consistent. Everything you press or that names a state is a full pill (999px): buttons, icon buttons, badges, verdict chips, nav items, tab-bar indicator, segmented controls, bar tracks in Breakdown lists. Cards and panels use gently rounded 16px corners (lg). Inputs use 10px (md), large search fields 16px. Small swatches and chart bars use small 3–6px corners. Week-strip day buttons are 12px. Avatars and status dots are circles.

## Components

### Buttons
Quiet pills; only one is ever loud.
- **Shape:** full pill (999px), Mantine `Button` default `radius="xl"`.
- **Primary (filled sage):** Sálvia background, white text, Inter 500. One per screen at most: "Consulta" on Agenda, "Revisar e aplicar" on Lembretes.
- **Default:** Paper background, 1px Sand Hairline border, Ink text. The workhorse: Confirmar / Faltou / Cancelar on Appointment cards (size xs, lucide icon 14px on desktop, text only on phone), "+ Nova regra", "Desconectar", "Ver falhas no WhatsApp".
- **Light:** Sálvia Wash background, sage text. Contact actions on phone cards (Ligar, WhatsApp).
- **Subtle:** text-only sage. Inline add actions ("+ adicionar").
- **Icon button:** default variant, round, 36px, 18px chevrons (period navigation). Subtle gray for week-strip arrows.
- **Disabled:** Sunken Sand background, Faint Ink text, Sand Hairline border (overrides the library's gray).
- **Focus:** 2px Sálvia Focus outline, 2px offset, on every focusable element.

### Floating + button (phone only)
56px terracotta circle, white 26px plus icon, Float shadow, fixed bottom-right above the tab bar. It is the phone's "new Appointment" action and the one place terracotta fills a control.

### Status badges
- **Style:** pill, status tint background, status dark foreground, Inter 500, sentence case (no uppercase transform).
- **States:** Pendente, Confirmada, Faltou, Cancelada map to ocre, verde, tijolo, cinza. The same status uses the solid color for calendar events.

### Verdict chip (signature)
A one-line comparison with the previous period written as a sentence ("1 falta a menos que em outubro").
- **Style:** pill, 5px × 12px padding, Inter 500 14px, 15px lucide icon then text.
- **Tone sets color:** better = verde, worse = tijolo, watch = ocre, same = cinza.
- **Direction sets icon:** up TrendingUp, down TrendingDown, equal Equal, none Check, alert AlertTriangle. Color and icon are independent: fewer no-shows is "better" with a down arrow.
- Every stats question has one, recomputed when the period changes.

### Period note
Small pill on Terracota Wash with Terracota Edge border and Terracota Ink text, beside the page title, marking a period still in progress ("até dia 28").

### Cards / Containers
- **Corner Style:** 16px (lg).
- **Background:** Paper (surface).
- **Shadow Strategy:** none (see Elevation).
- **Border:** 1px Sand Hairline.
- **Internal Padding:** 12px desktop / 8px phone for Appointment cards; 16px desktop / 12px phone for chart panels; 16px for settings cards.
- **Appointment card:** time column (Inter 600, 18px desktop / 16px phone, duration in caption below), Patient name Inter 500 with status badge on the right, a muted line with phone (desktop) or plan (phone) and Reminder count, then the three default pill actions. Cancelled Appointments drop to 55% opacity.
- **Próximo card:** the next Patient today. Terracota Wash background, Terracota Edge border, Patient name in Fraunces (Title), muted time · duration · plan line.
- **Ruled list:** one bordered card holding rows split by 1px hairlines (Patient list: 44px sage-wash initials avatar, name, phone · plan, birth date on its own muted line when set, last visit on desktop).

### Inputs / Fields
- **Style:** Paper background, 1px border, 10px radius (md); large search field 16px radius with a leading lucide icon.
- **Focus:** 2px Sálvia Focus ring.
- **Labels and help:** label above in Inter, description text in Muted Ink.
- **Switch:** Mantine Switch in sage for on/off of Reminder rules.

### Segmented control
Pill track on Sunken Sand, white pill thumb on the selected option, Inter 500. Used for period (Semana / Mês / Ano) and the phone Agenda view (Lista / Horários, size xs).

### Navigation
- **Desktop top nav:** in the sticky header, wordmark (Fraunces, Deep Sálvia) at left, then pill items at 15px Inter. Active item is a filled Sálvia pill with white text; inactive is plain Ink text.
- **WhatsApp status:** right side of the header, an 8px verde dot with "WhatsApp conectado" (phone: "WhatsApp") in Muted Ink. It is the way into the WhatsApp screen; selected state gets a Sálvia Wash pill.
- **Phone tab bar:** fixed at the bottom, 68px, Paper background with top hairline, five equal tabs (Agenda, Pacientes, Convênios, Lembretes, Estatísticas), lucide icon 22px over an 11px label. Active tab: Sálvia Wash pill behind the icon, Deep Sálvia color, label weight 600.
- **Phase 1 phone tabs:** Estatísticas is not in Phase 1, so the tab bar is Agenda, Pacientes, Convênios, Lembretes, WhatsApp; WhatsApp takes the fifth tab instead of the header.

### Week strip (phone Agenda)
Six day buttons (Mon–Sat; a seventh for Sunday when the Clinic opens on Sunday or has an Appointment then) between subtle chevrons. Each shows weekday, date number (Inter 600, 17px) and Appointment count. Unselected: Paper with hairline border. Selected: filled Sálvia with white text. Today, when not selected, has its date number in Terracota.

### Calendar (FullCalendar v7, classic theme)
Theme variables are mapped from tokens: Paper background, Ink text, Sunken Sand grid lines, Sálvia primary and strong buttons, Sálvia Focus outline, Terracota Wash for today's column, Terracota for the now line, Sálvia Wash for selection highlight. Events are colored by status solid. Desktop: week view in a bordered card. Phone: day view without header toolbar, same card.

### Charts (Mantine Charts)
- **Bar chart:** y-axis grid only, solid Sunken Sand grid lines, no tick lines, Muted Ink axis text, 3px bar corners, max bar width 44px stacked / 22px paired (28 / 14 on phone), chart height 220px desktop / 180px phone.
- **Series colors:** attendance uses status solids (verde attended, tijolo no-show, cinza cancelled). Period comparison uses Sálvia for the current period and Strong Sand for the previous one. No other series colors.
- **Tooltip:** Paper, hairline border, 10px radius, Float shadow, tabular figures.
- **Legend:** custom, below the chart: 10px square swatch with 3px corners and a 14px Muted Ink label that includes the count.
- **Breakdown (ruled-bar list):** the system's chart for categorical splits. Rows of label (with optional caption note), a 10px pill bar on a Sunken Sand track scaled to the largest value, and a right-aligned tabular value; rows divided by Sunken Sand rules. Bars are Sálvia, Faint Ink for neutral (skipped), Tijolo for failures.

### Stats question band (signature)
Each question on Estatísticas is a band: the question as a Title in Fraunces, the answer as a Display numeral, a one-line muted caption, the verdict chip, and one chart in a bordered card beside it. Bands are separated by sand hairlines. No KPI tile grids.

### Motion
One moment only: when the stats period changes, the answers settle in (260ms, `cubic-bezier(0.16, 1, 0.3, 1)`, from 0.35 opacity and 4px lower). Disabled under `prefers-reduced-motion`. Everything else changes instantly or uses library defaults.

## Do's and Don'ts

### Do:
- **Do** take every color, size, radius and shadow from `tokens.ts`; add a token before using a new value.
- **Do** keep at most one filled Sálvia button per screen; everything else is default, light or subtle.
- **Do** use the four status colors (ocre, verde, tijolo, cinza) for Appointment status everywhere: badges, calendar events, charts.
- **Do** make buttons, badges, chips, nav items and segmented controls full pills (999px), and cards 16px.
- **Do** separate surfaces with 1px Sand Hairline borders on a cream page; keep the Float shadow for floating elements only.
- **Do** set titles, Patient names in featured places and large numerals in Fraunces 500; everything else in Inter.
- **Do** use tabular figures for any number that is compared or aligned.
- **Do** switch to the bottom tab bar, single column and day view at 768px and below, with 44px minimum tap targets.
- **Do** write every chip, caption and verdict in plain Brazilian Portuguese sentences.

### Don't:
- **Don't** use terracotta for status, success, errors or decoration; it marks "now" and "next" only.
- **Don't** put an eyebrow label (small uppercase tracked text) above a heading or name.
- **Don't** add a dark theme in Phase 1.
- **Don't** use more than one filled primary button on a screen.
- **Don't** add shadows to cards, lists or panels.
- **Don't** build KPI tile walls or chart grids; answer a question with one number, a verdict and one chart.
- **Don't** use Fraunces for buttons, labels, chips or body text.
- **Don't** use the UI library's default grays or reds; use the areia ramp and the status sets.
