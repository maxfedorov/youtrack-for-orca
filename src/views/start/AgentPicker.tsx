import { Field, Input, Stack, Text, read, set } from 'orca'
import { agentChoice, NONE, OTHER, otherAgent, prep } from '../../startState'
import { Combobox } from '../Combobox'
import { tr } from '../../../worker/i18n/index.mjs'

const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1)

export function AgentPicker() {
  const p = read(prep)
  if (!p) return null
  const choice = read(agentChoice)
  const known = [...p.agents.installed, ...p.agents.other]
  const extra = choice !== NONE && choice !== OTHER && !known.includes(choice) ? [choice] : []
  const options = [
    ...p.agents.installed.map((id) => ({ value: id, label: title(id), group: tr('Installed') })),
    ...[...p.agents.other, ...extra].map((id) => ({ value: id, label: title(id), group: tr('Other agents') })),
    { value: OTHER, label: tr('Other…'), description: tr('Type an agent id') },
    { value: NONE, label: tr('None (terminal only)') }
  ]
  return (
    <Stack gap="xs">
      <Combobox label={tr('Agent')} value={choice} options={options} onChange={(value) => set(agentChoice, value)} />
      {p.agentsError ? (
        <Text muted size="sm">
          {tr('Installed agents could not be detected. Every agent is listed under Other agents.')}
        </Text>
      ) : null}
      {choice === OTHER ? (
        <Field label={tr('Agent id')}>
          <Input label={tr('Agent id')} labelHidden value={read(otherAgent)} placeholder={tr('e.g. {name}', { name: 'claude' })} onChange={(value) => set(otherAgent, value)} />
        </Field>
      ) : null}
    </Stack>
  )
}
