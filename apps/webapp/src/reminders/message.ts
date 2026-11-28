// The example in the rule form. The real text is filled in by the backend when it sends.
export const PLACEHOLDER_HELP = 'Use {nome} para o nome do paciente, {data} para a data e {hora} para o horário.'

const EXAMPLE = { '{nome}': 'Maria Silva', '{data}': '28/11/2026', '{hora}': '14:30' }

export const exampleMessage = (text: string) =>
  Object.entries(EXAMPLE).reduce((result, [placeholder, value]) => result.replaceAll(placeholder, value), text)
