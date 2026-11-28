// The rule for a Dental plan's name, shared by the add and rename forms.
export const NAME_MAX_LENGTH = 100

export const validateName = (name: string) => (name.trim() ? null : 'Informe o nome do convênio.')
