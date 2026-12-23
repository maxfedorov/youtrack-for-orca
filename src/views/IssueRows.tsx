import { Badge, Box, Button, List, ListItem, RelativeTime, Row, Select, Text, read, set } from 'orca'
import { columns, fieldLabels, links, listStatus, runSearch, selectedIssue, statusColumns } from '../listState'
import { clip, query } from '../state'
import { applySort, columnOf, parseSort, withoutSort } from '../../worker/query.mjs'
import { IssueRowActions, openDetail } from './IssueRowActions'
import { day } from './IssueDetail'
import { tr, trn } from '../../worker/i18n/index.mjs'
import type { IssueRow, Value } from '../protocol'

/** Option value of "no sort clause" (an option cannot have an empty value). */
const NO_SORT = '__default__'
const PRIORITY = 'field:priority'
/** Orca ignores a line over 1024 characters and refuses a panel over 512 KB: 500 rows with two such lines still fit. */
const MAX_LINE = 300
const ASSIGNEE = 'field:assignee'

const labelOf = (name: string) => read(fieldLabels)[columnOf(name)] ?? name
const ValueBadge = ({ value }: { value: Value }) => <Badge tone={value.tone}>{value.label ?? value.name}</Badge>

/**
 * One issue the way YouTrack lists it: the summary, a line with the ID and the chosen fields, then the
 * priority, the status and when it was updated. A field the issue does not have is left out.
 * At most 6 elements, so 500 rows stay well under Orca's 5000 for a panel.
 */
function IssueItem({ row }: { row: IssueRow }) {
  const names = read(columns)
  const keys = names.map(columnOf)
  const status = read(statusColumns).map(columnOf)
  const priority = keys.includes(PRIORITY) ? row.priority : undefined
  const state = keys.some((key) => status.includes(key)) ? row.state : undefined
  const details = names.flatMap((name) => {
    const key = columnOf(name)
    const text = row.fields?.[key]
    // The status in the badge is not repeated; another status field the row has is shown.
    const inBadge = state && status.includes(key) && text === (state.label ?? state.name)
    if (key === 'updated' || (key === PRIORITY && priority) || inBadge) return []
    if (key === 'created') return row.created > 0 ? [tr('Created {date}', { date: day(row.created) })] : []
    return text ? [key === ASSIGNEE ? text : `${labelOf(name)}: ${text}`] : []
  })
  const selected = read(selectedIssue) === row.id
  const updated = keys.includes('updated') && row.updated > 0
  return (
    <ListItem
      title={clip(row.summary, MAX_LINE)}
      description={clip([row.id, ...details].join(' · '), MAX_LINE)}
      icon={row.resolved ? 'check' : undefined}
      current={selected}
      onPress={() => (selected ? openDetail(row.id) : set(selectedIssue, row.id))}
    >
      {priority || state || updated ? (
        <Box direction="row" gap="xs" align="center">
          {priority ? <ValueBadge value={priority} /> : null}
          {state ? <ValueBadge value={state} /> : null}
          {updated ? <RelativeTime at={row.updated} format="long" muted /> : null}
        </Box>
      ) : null}
    </ListItem>
  )
}

/** The issues; the selected one is followed by its actions, and pressing it again opens its details. */
export function IssueRows({ rows }: { rows: IssueRow[] }) {
  return (
    <List label={tr('Issues')}>
      {rows.flatMap((row) => [
        <IssueItem key={`issue:${row.id}`} row={row} />,
        read(selectedIssue) === row.id ? (
          <ListItem key="actions">
            <IssueRowActions issue={row} workspaceId={read(links)[row.id]} />
          </ListItem>
        ) : null
      ])}
    </List>
  )
}

/** What the list is sorted by and in which direction, as the sort clause of the query. */
export function SortControl() {
  const text = read(query)
  const sort = parseSort(text)
  const names = read(columns)
  const busy = read(listStatus) === 'loading'
  const options = [
    { value: NO_SORT, label: tr('Default order') },
    { value: 'updated', label: tr('Updated') },
    { value: 'created', label: tr('Created') },
    { value: 'id', label: 'ID' },
    { value: 'summary', label: tr('Summary') },
    ...names.filter((name) => columnOf(name).startsWith('field:')).map((name) => ({ value: columnOf(name), label: labelOf(name) }))
  ]
  // A typed clause can name a field the list does not show.
  if (sort && !options.some((option) => option.value === sort.column)) options.push({ value: sort.column, label: sort.column.replace(/^field:/, '') })
  const by = (column: string, direction?: 'asc' | 'desc') =>
    void runSearch(applySort(text, column, names.find((name) => columnOf(name) === column), direction))
  return (
    <Row gap="xs" align="center">
      <Select
        label={tr('Sort by')}
        labelHidden
        value={sort?.column ?? NO_SORT}
        disabled={busy}
        options={options}
        onChange={(column) => (column === NO_SORT ? void runSearch(withoutSort(text)) : by(column, column === 'updated' || column === 'created' ? 'desc' : 'asc'))}
      />
      {sort ? (
        <Button size="sm" variant="ghost" disabled={busy} tooltip={tr('Turn the order')} onPress={() => by(sort.column)}>
          {sort.direction === 'asc' ? tr('↑ Ascending') : tr('↓ Descending')}
        </Button>
      ) : null}
    </Row>
  )
}

/** How many issues the query matches. */
export const CountText = ({ count, more }: { count: number; more: boolean }) => (
  <Text muted size="sm">
    {trn(more ? Math.max(count, 2) : count, '{count} issue', '{count} issues', { count: `${count}${more ? '+' : ''}` })}
  </Text>
)
