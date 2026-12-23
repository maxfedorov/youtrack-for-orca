import { Button, Callout, EmptyState, IconButton, Row, Skeleton, Spinner, Stack, Text, read } from 'orca'
import {
  MAX_ISSUES, appliedQuery, defaultQuery, hasMore, issues, lastPageFull, linksFailed, listError, loadLinks, listStatus, loadMore, loadingMore, moreError, refreshList,
  runSearch, syncList, total, totalKnown
} from '../listState'
import { CountText, IssueRows, SortControl } from './IssueRows'
import { SearchBar } from './SearchBar'
import { QuickViews } from './QuickViews'
import { CurrentIssue } from './CurrentIssue'
import { openCreate } from './CreateIssue'
import { tr } from '../../worker/i18n/index.mjs'

function QueryButtons({ showReset }: { showReset: boolean }) {
  return showReset ? (
    <Button variant="outline" onPress={() => void runSearch(defaultQuery())}>
      {tr('Reset to default')}
    </Button>
  ) : null
}

function Results() {
  const rows = read(issues)
  const status = read(listStatus)
  const current = read(appliedQuery)
  if (status === 'error') {
    return (
      <Callout tone="danger">
        <Stack gap="xs">
          <Text>{read(listError)}</Text>
          <Button variant="ghost" onPress={() => void refreshList()}>
            {tr('Retry')}
          </Button>
        </Stack>
      </Callout>
    )
  }
  if (status === 'invalid') {
    return (
      <EmptyState title={tr('Query error')} description={tr('YouTrack could not parse this query.')}>
        <QueryButtons showReset />
      </EmptyState>
    )
  }
  if (status === 'idle' || (status === 'loading' && rows.length === 0)) return <Skeleton shape="text" lines={6} label={tr('Loading issues')} />
  if (status === 'ok' && rows.length === 0) {
    return (
      <EmptyState title={tr('No issues match this query')} description={current}>
        <QueryButtons showReset={current !== defaultQuery()} />
      </EmptyState>
    )
  }
  const known = read(totalKnown)
  const more = read(hasMore) && rows.length < MAX_ISSUES
  const capped = rows.length >= MAX_ISSUES && (known ? read(total) > MAX_ISSUES : read(lastPageFull))
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" justify="between" wrap>
        <Row gap="xs" align="center">
          <CountText count={known ? read(total) : rows.length} more={!known && read(hasMore)} />
          {status === 'loading' ? <Spinner label={tr('Loading issues')} labelHidden /> : null}
        </Row>
        <SortControl />
      </Row>
      <IssueRows rows={rows} />
      {more ? (
        <Button variant="outline" disabled={read(loadingMore) || status === 'loading'} onPress={() => void loadMore()}>
          {tr('Load more')}
        </Button>
      ) : null}
      {capped ? (
        <Text muted size="sm">
          {tr('Showing the first 500 issues. Refine the query.')}
        </Text>
      ) : null}
      {read(linksFailed) ? (
        <Row gap="xs" align="center">
          <Text muted size="sm">
            {tr('Workspace links could not be loaded.')}
          </Text>
          <IconButton icon="refresh" label={tr('Reload workspace links')} variant="ghost" onPress={() => void loadLinks()} />
        </Row>
      ) : null}
      {read(moreError) ? (
        <Text tone="danger" size="sm">
          {read(moreError)}
        </Text>
      ) : null}
    </Stack>
  )
}

export function IssueList() {
  syncList()
  return (
    <Stack gap="sm">
      <CurrentIssue />
      <Row gap="xs" align="start" justify="between">
        <QuickViews />
        <Button variant="outline" size="sm" onPress={openCreate}>
          {tr('New issue')}
        </Button>
      </Row>
      <SearchBar />
      <Results />
    </Stack>
  )
}
