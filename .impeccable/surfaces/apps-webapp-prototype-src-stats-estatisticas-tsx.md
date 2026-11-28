---
version: 1
slug: "apps-webapp-prototype-src-stats-estatisticas-tsx"
primary_target: "apps/webapp-prototype/src/stats/Estatisticas.tsx"
related_targets: ["apps/webapp-prototype/src/variants/VariantD.tsx"]
---

# Estatísticas (stats tab)

Mode: operate. Scope: the Estatísticas tab of the Phase 1 app (design D shell), laptop first, works on phone. It is also the reference surface for the app's design system: tokens, buttons, segmented controls, charts, chips.

Audience and job: the Dentist, at her desk, checking once a week or month whether the practice is healthy. Four questions: are Patients showing up, is the book full, do Reminders work, who are the Patients (plans, new). Default range: this month vs last month, switchable week / month / year. Content is synthetic; never real Patient data.

Constraints: Agenda stays the home screen. Inherit tokens.ts (Sálvia e terracota), Mantine, lucide icons. No eyebrow labels above headings.

## Direction contract

THESIS: The stats tab is four plain questions she would ask out loud, each answered in a sentence-sized verdict and one chart. It refuses the tile wall of KPIs and the chart grid where she has to work out the answer herself.

OWN-WORLD: Cream page, sand hairlines between questions, sage for her practice's own numbers, the four status colors for attendance only, terracotta used once per screen for the period that is "now". Questions in Fraunces at heading size, answers as large Fraunces numerals, everything else Inter with tabular figures. Verdict chips are pill-shaped tints: green when better, brick when worse, ochre when something needs a look.

STORY: She opens Estatísticas, reads four questions top to bottom, sees for each whether the month is better or worse than the last, and drills into a chart only if a verdict surprises her. She can switch the period and the whole page re-answers.

FIRST VIEWPORT: Shell top nav with Estatísticas selected. Under it, a heading row: "Novembro de 2026" in Fraunces with the period switch (Semana / Mês / Ano) and previous/next arrows on the right. Then the first two question bands in full: left column 360px with question, answer numeral, verdict chip; right column the chart in a bordered surface. Band 1: attendance as one stacked bar per week (attended, no-show, cancelled). Band 2: Appointments per week this period vs last as paired bars, current period in sage, previous in sand.

FORM: Quatro perguntas, position 1 of 6 on the grounded list. seed:eee89487455869eb. Signature move: the verdict chip, a one-line comparison with the previous period written as a sentence ("2 faltas a menos que outubro"), present on every question and recomputed when the period changes.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
