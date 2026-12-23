import { Button, Heading, Row, Separator, Stack, Text, atom, read, set } from 'orca'
import { call } from '../state'
import { closeSettings, templatesBusy } from '../settingsState'
import { TemplatesSection } from './Templates'
import { ServersSection } from './Servers'
import { FieldsSection } from './Fields'
import { loadFields } from '../fieldsState'
import { rerunSearch } from '../listState'
import { SkillSection } from './SkillSection'
import { tr } from '../../worker/i18n/index.mjs'

type ResetState = 'idle' | 'asking' | 'busy' | 'done'
const resetState = atom<ResetState>('idle')
const resetError = atom('')

async function resetSettings(): Promise<void> {
  set(resetState, 'busy')
  const answer = await call('yt.settings.reset', {})
  set(resetError, answer.ok ? '' : answer.message)
  set(resetState, answer.ok ? 'done' : 'idle')
  if (answer.ok) await Promise.all([loadFields(), rerunSearch()])
}

/** Puts the settings of Orca's Settings → Plugins page back to their defaults, after a confirmation. */
function ResetSection() {
  const state = read(resetState)
  return (
    <Stack gap="sm">
      <Heading level={3}>{tr('Plugin settings')}</Heading>
      <Text muted size="sm">
        {tr("The defaults (query, columns, branch name, agent, where to run, prompt options, what the agent does when done, CLI path) are in Orca's Settings → Plugins → YouTrack for Orca, each with its own Reset.")}
      </Text>
      {state === 'asking' || state === 'busy' ? (
        <Stack gap="xs">
          <Text>{tr('Reset every plugin setting to its default? Prompt templates, servers and their status fields stay.')}</Text>
          <Row gap="xs">
            <Button tone="danger" disabled={state === 'busy'} onPress={() => void resetSettings()}>
              {tr('Reset')}
            </Button>
            <Button variant="ghost" disabled={state === 'busy'} onPress={() => set(resetState, 'idle')}>
              {tr('Cancel')}
            </Button>
          </Row>
        </Stack>
      ) : (
        <Row gap="xs" align="center">
          <Button variant="outline" onPress={() => {
              set(resetError, '')
              set(resetState, 'asking')
            }}>
            {tr('Reset all settings to defaults')}
          </Button>
          {state === 'done' ? (
            <Text muted size="sm">
              {tr('Settings reset.')}
            </Text>
          ) : null}
        </Row>
      )}
      {read(resetError) ? (
        <Text tone="danger" size="sm">
          {read(resetError)}
        </Text>
      ) : null}
    </Stack>
  )
}

/** The fields of the list, prompt templates and servers: settings Orca's settings page cannot hold (lists, choices per server). */
export function Settings() {
  return (
    <Stack gap="md">
      <Row gap="xs" align="center">
        <Button variant="ghost" size="sm" disabled={read(templatesBusy)} onPress={closeSettings}>
          {tr('← Back')}
        </Button>
        <Heading level={2}>{tr('Settings')}</Heading>
      </Row>
      <FieldsSection />
      <Separator />
      <TemplatesSection />
      <Separator />
      <ServersSection />
      <Separator />
      <SkillSection />
      <Separator />
      <ResetSection />
    </Stack>
  )
}
