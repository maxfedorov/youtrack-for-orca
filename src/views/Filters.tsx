import { Box, Button, Checkbox, IconButton, Input, List, ListItem, Row, Stack, Text, read } from 'orca'
import { listStatus } from '../listState'
import { clip, server } from '../state'
import {
  applyFilter, chooseField, closeFilter, currentFilters, draft, filters, filtersError, loadValues, openFilter, removeFilter, setExclude, toggleValue, typeFilter,
  type FilterDraft
} from '../filterState'
import { tr } from '../../worker/i18n/index.mjs'
import type { FilterField, FilterTerm, FilterValue } from '../protocol'

/** A chip stays one short line. */
const MAX_CHIP = 40
/** About eight rows, then the list scrolls. */
const LIST_HEIGHT = 288
/** `me` works for every field of people and in every language, though YouTrack does not offer it. */
const me = (): FilterValue => ({ value: 'me', label: tr('Me') })

/** A range reads as one; an excluded value has its minus, as in the query. */
const textOf = (term: FilterTerm) => term.values.map((value) => (term.exclude ? `-${value}` : value)).join(term.range ? ' … ' : ', ')

/** One field the query filters by: the name and values open its editor, the cross takes it off. */
function Chip({ field, terms, disabled }: { field: FilterField; terms: FilterTerm[]; disabled: boolean }) {
  return (
    <Box direction="row" align="center" border radius="sm" background="muted">
      <Button size="sm" variant="ghost" disabled={disabled || terms.some((term) => term.fixed)} onPress={() => openFilter(field)}>
        {clip(`${field.label}: ${terms.map(textOf).join(', ')}`, MAX_CHIP)}
      </Button>
      <IconButton icon="close" label={tr('Remove the filter {label}', { label: field.label })} variant="ghost" size="xs" disabled={disabled} onPress={() => removeFilter(field.id)} />
    </Box>
  )
}

const matching = <T extends { label: string }>(items: readonly T[], text: string, more: (item: T) => string = () => '') => {
  const needle = text.trim().toLowerCase()
  return needle ? items.filter((item) => `${item.label} ${more(item)}`.toLowerCase().includes(needle)) : items
}

function Fields({ fields, text }: { fields: FilterField[]; text: string }) {
  const shown = matching(fields, text, (field) => field.id)
  if (shown.length === 0) return <Text muted size="sm">{tr('No matches')}</Text>
  return (
    <List label={tr('Fields to filter by')}>
      {shown.map((field) => (
        <ListItem key={`filter:${field.id}`} title={field.label} onPress={() => openFilter(field)} />
      ))}
    </List>
  )
}

function Values({ field, now }: { field: FilterField; now: FilterDraft }) {
  const offered = [...(field.user ? [me()] : []), ...now.values]
  // Values of the query the server words differently or did not list come first, so they can be taken off.
  const kept = now.chosen.filter((value) => !offered.some((item) => item.value === value)).map((value) => ({ value, label: value }))
  const shown = [...kept, ...matching<FilterValue>(offered, now.text, (item) => item.value)]
  return (
    <Stack gap="xs">
      {now.status === 'loading' ? <Text muted size="sm">{tr('Loading values…')}</Text> : null}
      {now.status === 'error' ? (
        <Row gap="xs" align="center">
          <Text tone="danger" size="sm">{now.error}</Text>
          <IconButton icon="refresh" label={tr('Reload the values')} variant="ghost" size="sm" onPress={() => void loadValues()} />
        </Row>
      ) : null}
      {now.status === 'ok' && shown.length === 0 ? <Text muted size="sm">{tr('No matches')}</Text> : null}
      {shown.length > 0 ? (
        <Box maxHeight={LIST_HEIGHT} scroll="y">
          <List label={tr('Values of {label}', { label: field.label })}>
            {shown.map((item) => (
              <ListItem
                key={`value:${item.value}`}
                title={item.label}
                description={item.hint}
                icon={now.chosen.includes(item.value) ? 'check' : undefined}
                current={now.chosen.includes(item.value)}
                onPress={() => toggleValue(item.value)}
              />
            ))}
          </List>
        </Box>
      ) : null}
      {now.cut ? <Text muted size="xs">{tr('Type to find other values.')}</Text> : null}
      <Checkbox label={tr('Exclude these values')} checked={now.exclude} onChange={setExclude} />
      <Row gap="xs">
        <Button size="sm" onPress={applyFilter}>{tr('Apply')}</Button>
        <Button size="sm" variant="ghost" onPress={closeFilter}>{tr('Cancel')}</Button>
      </Row>
    </Stack>
  )
}

/**
 * The filters of the query as chips, and "Filter" to add one: the fields and values are those YouTrack
 * itself filters by. Changing one rewrites its part of the query and searches again.
 */
export function Filters() {
  const known = read(filters)
  const error = read(filtersError)
  const alias = read(server)
  if (error?.server === alias) return <Text muted size="sm">{tr('Filters are not available: {error}', { error: error.message })}</Text>
  if (known?.server !== alias) return null
  const current = currentFilters()
  const disabled = !current?.editable || read(listStatus) === 'loading'
  const now = disabled ? null : read(draft)
  const used = known.fields.filter((field) => known.terms.some((term) => term.field === field.id))
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" wrap>
        {used.map((field) => (
          <Chip key={field.id} field={field} terms={known.terms.filter((term) => term.field === field.id)} disabled={disabled} />
        ))}
        <Button size="sm" variant="ghost" icon="add" disabled={disabled} onPress={chooseField}>
          {tr('Filter')}
        </Button>
      </Row>
      {current && !current.editable ? <Text muted size="sm">{tr('This query joins its terms with brackets or operators: change it in the box above.')}</Text> : null}
      {now ? (
        <Box key="filter-editor" gap="xs" padding="xs" border radius="md">
          <Row gap="xs" align="center" justify="between">
            <Text weight="medium">{now.field ? now.field.label : tr('Filter by')}</Text>
            <IconButton icon="close" label={tr('Close the filter')} variant="ghost" size="sm" onPress={closeFilter} />
          </Row>
          <Input key={now.field?.id ?? 'field'} type="search" label={now.field ? tr('Find a value') : tr('Find a field')} labelHidden placeholder={tr('Type to filter…')} value={now.text} onChange={typeFilter} />
          {now.field ? <Values field={now.field} now={now} /> : <Fields fields={known.fields.filter((field) => !known.terms.some((term) => term.field === field.id && term.fixed))} text={now.text} />}
        </Box>
      ) : null}
    </Stack>
  )
}
