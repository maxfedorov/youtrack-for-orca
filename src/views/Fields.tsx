import { Box, Button, Callout, Heading, IconButton, Row, Skeleton, Stack, Text, read } from 'orca'
import { server } from '../state'
import { AUTO, autoStatus, chooseStatus, fieldsBusy, fieldsError, fieldsSaveError, fieldsStatus, loadFields, serverFields, showFields, shownFields, statusField } from '../fieldsState'
import { MAX_COLUMNS, columnOf, isStatus } from '../../worker/query.mjs'
import { Combobox } from './Combobox'
import { tr } from '../../worker/i18n/index.mjs'

const DATES = ['Created', 'Updated']

/** Which fields the issue list shows, and which field of the server is the status. */
export function FieldsSection() {
  const alias = read(server)
  const status = read(fieldsStatus)
  if (!alias) return null
  const fields = read(serverFields)
  const shown = read(shownFields)
  const error = read(fieldsError)
  const busy = read(fieldsBusy)
  const chosen = read(statusField)
  const auto = read(autoStatus)
  const own: Record<string, string> = { created: tr('Created'), updated: tr('Updated') }
  const nameOf = (name: string) => (isStatus(name) ? tr('Status') : (own[columnOf(name)] ?? fields.find((field) => field.name === name)?.label ?? name))
  // While Status is shown, the fields it stands for would only repeat it.
  const taken = new Set([...shown, ...(shown.some(isStatus) ? (chosen ? [chosen] : auto) : [])].map(columnOf))
  const offered = ['State', ...DATES, ...fields.map((field) => field.name).filter((name) => !isStatus(name))].filter((name) => !taken.has(columnOf(name)))
  const statuses = fields.filter((field) => field.status).map((field) => ({ value: field.name, label: field.label ?? field.name }))
  return (
    <Stack gap="sm">
      <Heading level={3}>{tr('Issue list')}</Heading>
      {status === 'loading' || status === 'idle' ? <Skeleton shape="text" lines={2} label={tr('Loading fields')} /> : null}
      {error ? (
        <Callout tone="warning">
          <Stack gap="xs">
            <Text>{tr('The fields of {alias} could not be loaded: {error}', { alias, error })}</Text>
            <Button variant="ghost" onPress={() => void loadFields()}>
              {tr('Retry')}
            </Button>
          </Stack>
        </Callout>
      ) : null}
      {status === 'ok' ? (
        <Stack gap="sm">
          <Text muted size="sm">
            {tr('Fields shown after the ID and the summary, on every server. A field an issue does not have is left out.')}
          </Text>
          <Row gap="xs" wrap>
            {shown.map((name) => (
              <Box key={name} direction="row" align="center" border radius="sm" background="muted">
                <Box paddingX="xs">
                  <Text size="sm">{nameOf(name)}</Text>
                </Box>
                <IconButton icon="close" label={tr('Hide {name}', { name: nameOf(name) })} variant="ghost" size="xs" disabled={busy} onPress={() => void showFields(shown.filter((other) => other !== name))} />
              </Box>
            ))}
          </Row>
          {shown.length < MAX_COLUMNS ? (
            <Combobox
              label={tr('Add a field')}
              value={null}
              placeholder={tr('Choose a field')}
              disabled={busy || offered.length === 0}
              options={offered.map((name) => ({ value: name, label: nameOf(name) }))}
              onChange={(name) => void showFields([...shown, name])}
            />
          ) : (
            <Text muted size="sm">{tr('The list shows at most {max} fields. Hide one to add another.', { max: MAX_COLUMNS })}</Text>
          )}
          <Combobox
            label={tr('Status field on {alias}', { alias })}
            value={chosen ?? AUTO}
            disabled={busy}
            options={[
              { value: AUTO, label: auto.length > 0 ? tr('Automatic ({names})', { names: auto.join(', ') }) : tr('Automatic') },
              ...statuses,
              ...(chosen && !statuses.some((option) => option.value === chosen) ? [{ value: chosen, label: chosen }] : [])
            ]}
            onChange={(value) => void chooseStatus(value)}
          />
        </Stack>
      ) : null}
      {read(fieldsSaveError) ? (
        <Text tone="danger" size="sm">
          {read(fieldsSaveError)}
        </Text>
      ) : null}
    </Stack>
  )
}
