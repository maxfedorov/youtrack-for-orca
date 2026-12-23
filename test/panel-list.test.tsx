import { assert, mount, mockHost, test } from 'orca/testing'
import * as panel from '../src/panel'
import { canLoadMore, listOf, loadMore, openIssue, rowOf, rowsOf, selectIssue } from './list'
import { pick, shown } from './combo'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const fail = (code: string, message: string) => ({ ok: false as const, error: { code, message } })
const issue = (n: number, over: Record<string, unknown> = {}) => ({
  id: `DEMO-${n}`,
  summary: `Issue ${n}`,
  state: { name: 'Open' },
  priority: { name: 'Major' },
  assignee: { login: 'jane', fullName: 'Jane Doe' },
  created: 1_690_000_000_000 + n,
  updated: 1_700_000_000_000 + n,
  resolved: false,
  url: `https://main.example.com/issue/DEMO-${n}`,
  fields: { 'field:state': 'Open', 'field:priority': 'Major', 'field:assignee': 'Jane Doe' },
  ...over
})
const env = (over: Record<string, unknown> = {}) =>
  ok({
    cli: { found: true },
    orcaCli: { found: true },
    servers: [{ alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' }],
    server: 'main',
    query: 'for: me #Unresolved',
    defaultQuery: 'for: me #Unresolved',
    ...over
  })
const page = (from: number, count: number, hasMore: boolean, total?: number) =>
  ok({ issues: Array.from({ length: count }, (_, i) => issue(from + i)), hasMore, ...(total === undefined ? {} : { total }) })

function requests(over: Record<string, unknown> = {}) {
  return {
    'yt.env': env(),
    'yt.issues.search': page(1, 2, false, 2),
    'yt.savedQueries': ok([]),
    'yt.links': ok({}),
    'yt.setQuery': ok({}),
    'yt.setServer': ok({}),
    'yt.workspace.open': ok({}),
    ...over
  }
}
const calls = (host: any, name: string) => host.callsOf('plugin.request').filter((c: any) => c.name === name)

test('enter runs search and saves query', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  assert.deepEqual(calls(host, 'yt.issues.search')[0].input, { server: 'main', query: 'for: me #Unresolved', offset: 0, limit: 50 })
  await view.type({ label: 'Query' }, 'project: DEMO', { replace: true, submit: true })
  const search = calls(host, 'yt.issues.search')
  assert.deepEqual(search.at(-1).input, { server: 'main', query: 'project: DEMO', offset: 0, limit: 50 })
  assert.deepEqual(calls(host, 'yt.setQuery').at(-1).input, { server: 'main', query: 'project: DEMO' })
  assert.deepEqual(rowsOf(view), ['DEMO-1', 'DEMO-2'])
  assert.ok(view.find({ text: '2 issues' }))
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('count text is singular for one issue', async () => {
  const host = mockHost({ requests: requests({ 'yt.issues.search': page(1, 1, false, 1) }) })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '1 issue' }))
  await view.unmount()
})

test('invalid query is not saved and disables star', async () => {
  const host = mockHost({ requests: requests({ 'yt.issues.search': fail('QUERY_INVALID', "HTTP 400: Can't parse search query") }) })
  const view = await mount(panel, { host })
  assert.equal(calls(host, 'yt.setQuery').length, 0)
  assert.ok(view.find({ type: 'EmptyState', label: 'Query error' }))
  assert.ok(view.find({ text: "HTTP 400: Can't parse search query" }))
  assert.equal(view.find({ role: 'button', text: 'Edit query' }), null)
  assert.ok(view.find({ role: 'button', text: 'Reset to default' }))
  assert.equal(view.find({ type: 'Input', label: 'Query' }).props.invalid, true)
  assert.equal(view.find({ role: 'button', label: 'Save search' }).props.disabled, true)
  assert.equal(listOf(view), null)
  await view.unmount()
})

test('saved star is disabled while the matching query has an error', async () => {
  const host = mockHost({
    requests: requests({
      'yt.savedQueries': ok([{ id: 's1', name: 'Mine', query: 'for: me #Unresolved' }]),
      'yt.issues.search': fail('QUERY_INVALID', "HTTP 400: Can't parse search query")
    })
  })
  const view = await mount(panel, { host })
  const star = view.find({ role: 'button', label: 'Saved as Mine' })
  assert.equal(star.props.disabled, true)
  assert.equal(star.props.variant, 'solid')
  await view.unmount()
})

test('zero results shows empty state with reset', async () => {
  const host = mockHost({
    requests: requests({ 'yt.env': env({ query: 'project: NOPE' }), 'yt.issues.search': (i: any) => (i.query === 'project: NOPE' ? ok({ issues: [], hasMore: false, total: 0 }) : page(1, 2, false, 2)) })
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ type: 'EmptyState', label: 'No issues match this query' }))
  assert.equal(view.find({ role: 'button', text: 'Edit query' }), null)
  assert.equal(calls(host, 'yt.setQuery').length, 1)
  await view.press({ role: 'button', text: 'Reset to default' })
  assert.equal(calls(host, 'yt.issues.search').at(-1).input.query, 'for: me #Unresolved')
  assert.equal(view.valueOf({ label: 'Query' }), 'for: me #Unresolved')
  assert.equal(view.find({ type: 'EmptyState', label: 'No issues match this query' }), null)
  await view.unmount()
})

test('reset is hidden when the query already is the default', async () => {
  const host = mockHost({ requests: requests({ 'yt.issues.search': ok({ issues: [], hasMore: false, total: 0 }) }) })
  const view = await mount(panel, { host })
  assert.ok(view.find({ type: 'EmptyState', label: 'No issues match this query' }))
  assert.equal(view.find({ role: 'button', text: 'Reset to default' }), null)
  await view.unmount()
})

test('error never looks like zero issues', async () => {
  let n = 0
  const host = mockHost({ requests: requests({ 'yt.issues.search': () => (n++ === 0 ? fail('NETWORK', 'no route to host') : page(1, 2, false, 2)) }) })
  const view = await mount(panel, { host })
  assert.ok(view.find({ type: 'Callout', tone: 'danger' }))
  assert.ok(view.find({ text: 'no route to host' }))
  assert.equal(view.find({ type: 'EmptyState' }), null)
  assert.equal(view.find({ text: '0 issues' }), null)
  assert.equal(calls(host, 'yt.setQuery').length, 0)
  await view.press({ role: 'button', text: 'Retry' })
  assert.equal(view.find({ type: 'Callout', tone: 'danger' }), null)
  assert.deepEqual(rowsOf(view), ['DEMO-1', 'DEMO-2'])
  await view.unmount()
})

test('a row reads like YouTrack: summary, id and fields, then priority, status and the time of the update', async () => {
  const done = issue(2, {
    resolved: true, priority: { name: 'Major', label: 'Серьёзная', tone: 'warning' }, state: { name: 'Done', label: 'Готово' },
    fields: { 'field:stage': 'Готово', 'field:priority': 'Серьёзная', 'field:fix versions': '2.0' }
  })
  const answer = ok({ issues: [issue(1), done], hasMore: false, total: 2, columns: ['Stage', 'Priority', 'Assignee', 'Fix versions', 'Created', 'Updated'], status: ['Stage'], labels: { 'field:fix versions': 'Версии' } })
  const host = mockHost({ requests: requests({ 'yt.issues.search': answer }) })
  const view = await mount(panel, { host })
  const [first, second] = [rowOf(view, 'DEMO-1'), rowOf(view, 'DEMO-2')]
  assert.equal(first.props.title, 'Issue 1')
  assert.match(first.props.description, /^DEMO-1 · Jane Doe · Created .*2023.*$/)
  assert.equal(first.props.icon, undefined)
  assert.match(second.props.description, /^DEMO-2 · Версии: 2\.0 · Created /)
  assert.equal(second.props.icon, 'check')
  const badges = view.findAll({ type: 'Badge' }).map((b: any) => [b.text, b.props.tone])
  assert.deepEqual(badges, [['Major', undefined], ['Open', undefined], ['Серьёзная', 'warning'], ['Готово', undefined]])
  assert.deepEqual(view.findAll({ type: 'RelativeTime' }).map((t: any) => t.props.at), [1_700_000_000_001, 1_700_000_000_002])
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('a field that is not shown stays out of the rows', async () => {
  const answer = ok({ issues: [issue(1)], hasMore: false, total: 1, columns: ['Assignee'], status: [] })
  const view = await mount(panel, { host: mockHost({ requests: requests({ 'yt.issues.search': answer }) }) })
  assert.equal(rowOf(view, 'DEMO-1').props.description, 'DEMO-1 · Jane Doe')
  assert.equal(view.find({ type: 'Badge' }), null)
  assert.equal(view.find({ type: 'RelativeTime' }), null)
  await view.unmount()
})

test('sorting rewrites the query: dates start with the newest, the button turns the order', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  const sort = { type: 'Select', label: 'Sort by' }
  const last = () => calls(host, 'yt.issues.search').at(-1).input.query
  assert.equal(view.find(sort).props.value, '__default__')
  assert.deepEqual(view.find(sort).props.options.map((o: any) => o.label), ['Default order', 'Updated', 'Created', 'ID', 'Summary', 'State', 'Priority', 'Assignee'])
  await view.select(sort, 'updated')
  assert.equal(last(), 'for: me #Unresolved sort by: updated desc')
  assert.equal(view.valueOf({ label: 'Query' }), last())
  await view.press({ role: 'button', text: '↓ Descending' })
  assert.equal(last(), 'for: me #Unresolved sort by: updated asc')
  await view.select(sort, 'field:priority')
  assert.equal(last(), 'for: me #Unresolved sort by: Priority asc')
  await view.select(sort, '__default__')
  assert.equal(last(), 'for: me #Unresolved')
  assert.equal(view.find({ role: 'button', text: '↑ Ascending' }), null)
  // A typed clause can name a field the list does not show.
  await view.type({ label: 'Query' }, 'sort by: votes desc', { replace: true, submit: true })
  assert.equal(view.find(sort).props.value, 'field:votes')
  assert.ok(view.find(sort).props.options.some((o: any) => o.value === 'field:votes' && o.label === 'votes'))
  await view.unmount()
})

test('saved search selection fills query', async () => {
  const host = mockHost({ requests: requests({ 'yt.savedQueries': ok([{ id: 's1', name: 'Mine', query: 'assignee: me' }]) }) })
  const view = await mount(panel, { host })
  await pick(view, 'Saved searches', 's1')
  assert.equal(view.valueOf({ label: 'Query' }), 'assignee: me')
  assert.equal(calls(host, 'yt.issues.search').at(-1).input.query, 'assignee: me')
  assert.deepEqual(calls(host, 'yt.setQuery').at(-1).input, { server: 'main', query: 'assignee: me' })
  await view.unmount()
})

test('star creates saved search', async () => {
  const host = mockHost({
    requests: requests({ 'yt.savedQueries.create': ok({ id: 's9', name: 'My list', query: 'for: me #Unresolved' }) })
  })
  const view = await mount(panel, { host })
  await view.press({ role: 'button', label: 'Save search' })
  assert.equal(view.valueOf({ label: 'Search name' }), 'for: me #Unresolved')
  await view.type({ label: 'Search name' }, 'My list', { replace: true })
  await view.press({ role: 'button', text: 'Save' })
  assert.deepEqual(calls(host, 'yt.savedQueries.create')[0].input, { server: 'main', name: 'My list', query: 'for: me #Unresolved' })
  assert.equal(shown(view, 'Saved searches'), 'My list')
  assert.equal(view.find({ label: 'Search name' }), null)
  assert.equal(view.find({ role: 'button', label: 'Save search' }), null)
  await view.unmount()
})

test('save name defaults to the query cut to 60 characters and errors stay visible', async () => {
  const long = `project: DEMO ${'x'.repeat(100)}`
  const host = mockHost({
    requests: requests({ 'yt.env': env({ query: long }), 'yt.savedQueries.create': fail('UNKNOWN', 'Name is already in use') })
  })
  const view = await mount(panel, { host })
  await view.press({ role: 'button', label: 'Save search' })
  assert.equal(view.valueOf({ label: 'Search name' }).length, 60)
  await view.press({ role: 'button', text: 'Save' })
  assert.ok(view.find({ text: 'Name is already in use' }))
  assert.ok(view.find({ label: 'Search name' }))
  await view.press({ role: 'button', text: 'Cancel' })
  assert.equal(view.find({ label: 'Search name' }), null)
  await view.unmount()
})

test('star filled for existing saved query', async () => {
  const host = mockHost({
    requests: requests({ 'yt.savedQueries': ok([{ id: 's1', name: 'Mine', query: 'for: me #Unresolved' }]) })
  })
  const view = await mount(panel, { host })
  const star = view.find({ role: 'button', label: 'Saved as Mine' })
  assert.ok(star)
  assert.ok(!star.props.disabled)
  assert.equal(star.props.variant, 'solid')
  assert.equal(star.props.tone, 'accent')
  assert.equal(view.find({ role: 'button', label: 'Save search' }), null)
  await view.press({ role: 'button', label: 'Saved as Mine' })
  assert.equal(host.callsOf('plugin.request').filter((c: any) => c.name === 'yt.savedQueries.create').length, 0)
  await view.unmount()
})

test('empty saved searches show the hint', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Save the current query with ☆' }))
  await view.unmount()
})

test('open shown for linked issue', async () => {
  const host = mockHost({ requests: requests({ 'yt.links': ok({ 'DEMO-1': 'ws-1' }) }) })
  const view = await mount(panel, { host })
  await selectIssue(view, 'DEMO-1')
  assert.equal(view.find({ role: 'button', text: 'Open →' }).props.variant, 'solid')
  assert.equal(view.find({ role: 'button', text: 'Open →' }).props.tone, 'accent')
  assert.equal(view.find({ role: 'button', text: 'Start →' }), null)
  await view.press({ role: 'button', text: 'Open →' })
  assert.deepEqual(calls(host, 'yt.workspace.open')[0].input, { workspaceId: 'ws-1' })
  await selectIssue(view, 'DEMO-2')
  assert.equal(view.find({ role: 'button', text: 'Start →' }).props.variant, 'outline')
  assert.equal(view.find({ role: 'button', text: 'Open →' }), null)
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('start action opens the start view', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  await selectIssue(view, 'DEMO-2')
  await view.press({ role: 'button', text: 'Start →' })
  assert.equal(listOf(view), null)
  await view.unmount()
})

test('row actions are one row: open in browser, and a new workspace only when linked', async () => {
  const host = mockHost({ requests: requests({ 'yt.links': ok({ 'DEMO-1': 'ws-1' }) }) })
  const view = await mount(panel, { host })
  await selectIssue(view, 'DEMO-2')
  assert.equal(view.find({ role: 'button', label: 'More actions' }), null)
  assert.equal(view.find({ role: 'button', text: 'Start new workspace' }), null)
  const browser = view.find({ role: 'button', label: 'Open in browser' })
  assert.equal(browser.props.icon, 'open-external')
  await view.press({ role: 'button', label: 'Open in browser' })
  assert.deepEqual(host.callsOf('shell.openExternal').at(-1), { url: 'https://main.example.com/issue/DEMO-2' })
  await selectIssue(view, 'DEMO-1')
  assert.equal(view.find({ role: 'button', label: 'More actions' }), null)
  assert.ok(view.find({ role: 'button', text: 'Open →' }))
  assert.ok(view.find({ role: 'button', label: 'Open in browser' }))
  await view.press({ role: 'button', text: 'Start new workspace' })
  assert.equal(listOf(view), null)
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('row activation opens the detail view', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  await openIssue(view, 'DEMO-1')
  assert.equal(listOf(view), null)
  await view.unmount()
})

test('the row action Open issue details opens the detail view of the selected issue', async () => {
  const host = mockHost({
    requests: requests({ 'yt.issue.get': (i: any) => ok({ ...issue(Number(i.id.split('-')[1])), description: { text: 'Body', truncated: false }, comments: [] }) })
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ role: 'button', label: 'Open issue details' }), null)
  await selectIssue(view, 'DEMO-2')
  assert.equal(view.find({ role: 'button', label: 'Open issue details' }).props.icon, 'file-text')
  await view.press({ role: 'button', label: 'Open issue details' })
  assert.equal(listOf(view), null)
  assert.deepEqual(calls(host, 'yt.issue.get')[0].input, { server: 'main', id: 'DEMO-2' })
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('load more stops at 500', async () => {
  const host = mockHost({
    requests: requests({ 'yt.issues.search': (i: any) => page(i.offset + 1, 50, true, i.offset === 0 ? 900 : undefined) })
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '900 issues' }))
  for (let n = 0; n < 12; n++) if (canLoadMore(view)) await loadMore(view)
  assert.equal(rowsOf(view).length, 500)
  assert.equal(canLoadMore(view), false)
  assert.ok(view.find({ text: 'Showing the first 500 issues. Refine the query.' }))
  const offsets = calls(host, 'yt.issues.search').map((c: any) => c.input.offset)
  assert.deepEqual(offsets, [0, 50, 100, 150, 200, 250, 300, 350, 400, 450])
  await view.unmount()
})

test('refresh reruns the search and the links', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  const searches = calls(host, 'yt.issues.search').length
  const links = calls(host, 'yt.links').length
  await view.press({ role: 'button', label: 'Refresh' })
  assert.equal(calls(host, 'yt.issues.search').length, searches + 1)
  assert.equal(calls(host, 'yt.links').length, links + 1)
  await view.unmount()
})

test('agent finished refreshes links', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  const links = calls(host, 'yt.links').length
  await view.post('yt.agentFinished', { server: 'main', issueId: 'DEMO-1', workspaceId: 'ws-1' })
  assert.equal(calls(host, 'yt.links').length, links + 1)
  await view.unmount()
})

test('switching server reloads the query, saved searches and links', async () => {
  const two = [
    { alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' },
    { alias: 'other', url: 'https://other.example.com', active: false, status: 'authenticated' }
  ]
  let switched = false
  const host = mockHost({
    requests: requests({
      'yt.env': () => env({ servers: two, server: switched ? 'other' : 'main', query: switched ? 'project: OTHER' : 'for: me' }),
      'yt.setServer': () => {
        switched = true
        return ok({})
      }
    })
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'Server' }, 'other')
  assert.equal(view.valueOf({ label: 'Query' }), 'project: OTHER')
  assert.deepEqual(calls(host, 'yt.issues.search').at(-1).input, { server: 'other', query: 'project: OTHER', offset: 0, limit: 50 })
  assert.equal(calls(host, 'yt.savedQueries').at(-1).input.server, 'other')
  assert.equal(calls(host, 'yt.links').at(-1).input.server, 'other')
  await view.unmount()
})

test('save button uses the star icon in both states', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  assert.equal(view.find({ role: 'button', label: 'Save search' }).props.icon, 'star')
  assert.equal(view.find({ role: 'button', label: 'Save search' }).props.variant, 'outline')
  assert.ok(!view.find({ role: 'button', label: 'Save search' }).props.disabled)
  await view.unmount()
  const saved = mockHost({ requests: requests({ 'yt.savedQueries': ok([{ id: 's1', name: 'Mine', query: 'for: me #Unresolved' }]) }) })
  const second = await mount(panel, { host: saved })
  assert.equal(second.find({ role: 'button', label: 'Saved as Mine' }).props.icon, 'star')
  await second.unmount()
})

test('failed env after a server switch clears the old server and retries the switch', async () => {
  const two = [
    { alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' },
    { alias: 'other', url: 'https://other.example.com', active: false, status: 'authenticated' }
  ]
  let phase = 0
  const host = mockHost({
    requests: requests({
      'yt.env': () => {
        if (phase === 0) return env({ servers: two })
        if (phase === 1) return fail('NETWORK', 'env down')
        return env({ servers: two, server: 'other', query: 'project: OTHER' })
      },
      'yt.savedQueries': ok([{ id: 's1', name: 'Mine', query: 'x' }]),
      'yt.links': ok({ 'DEMO-1': 'ws-1' })
    })
  })
  const view = await mount(panel, { host })
  assert.equal(rowsOf(view).length, 2)
  phase = 1
  const searches = calls(host, 'yt.issues.search').length
  await view.select({ label: 'Server' }, 'other')
  assert.ok(view.find({ type: 'Callout', tone: 'danger' }))
  assert.ok(view.find({ text: 'env down' }))
  assert.equal(listOf(view), null)
  assert.equal(view.find({ role: 'option', text: 'Mine' }), null)
  assert.equal(calls(host, 'yt.issues.search').length, searches)
  assert.ok(view.find({ text: 'Save the current query with ☆' }))
  phase = 2
  await view.press({ role: 'button', text: 'Retry' })
  assert.equal(view.valueOf({ label: 'Query' }), 'project: OTHER')
  assert.deepEqual(calls(host, 'yt.issues.search').at(-1).input.server, 'other')
  assert.deepEqual(rowsOf(view), ['DEMO-1', 'DEMO-2'])
  await view.unmount()
})

test('count without a total shows a plus while more pages exist', async () => {
  const host = mockHost({ requests: requests({ 'yt.issues.search': (i: any) => page(i.offset + 1, 50, i.offset < 100) }) })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '50+ issues' }))
  await loadMore(view)
  assert.ok(view.find({ text: '100+ issues' }))
  await loadMore(view)
  assert.ok(view.find({ text: '150 issues' }))
  await view.unmount()
})

test('500 cap note appears from a full last page when the total is unknown, not for exactly 500', async () => {
  const unknown = mockHost({ requests: requests({ 'yt.issues.search': (i: any) => page(i.offset + 1, 50, true) }) })
  const view = await mount(panel, { host: unknown })
  for (let n = 0; n < 12; n++) if (canLoadMore(view)) await loadMore(view)
  assert.ok(view.find({ text: '500+ issues' }) || view.find({ text: '500 issues' }))
  assert.ok(view.find({ text: 'Showing the first 500 issues. Refine the query.' }))
  await view.unmount()
  const exact = mockHost({ requests: requests({ 'yt.issues.search': (i: any) => page(i.offset + 1, 50, i.offset < 450, i.offset === 0 ? 500 : undefined) }) })
  const second = await mount(panel, { host: exact })
  for (let n = 0; n < 12; n++) if (canLoadMore(second)) await loadMore(second)
  assert.equal(rowsOf(second).length, 500)
  assert.equal(second.find({ text: 'Showing the first 500 issues. Refine the query.' }), null)
  await second.unmount()
})

test('500 issues with every field still fit in one panel', async () => {
  const saved = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, name: `Search ${i}`, query: `q${i}` }))
  const host = mockHost({ requests: requests({ 'yt.savedQueries': ok(saved), 'yt.issues.search': (i: any) => page(i.offset + 1, 50, true, i.offset === 0 ? 900 : undefined) }) })
  const view = await mount(panel, { host })
  for (let n = 0; n < 12; n++) if (canLoadMore(view)) await loadMore(view)
  await selectIssue(view, 'DEMO-500')
  await view.press({ testId: 'Saved searches:toggle' })
  assert.equal(rowsOf(view).length, 500)
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('long lines are cut, so the id stays and 500 issues still fit', async () => {
  const names = Array.from({ length: 9 }, (_, i) => `F${i}`)
  const long = (n: number) => issue(n, { summary: 'Щ'.repeat(1500), fields: Object.fromEntries(names.map((name) => [`field:${name.toLowerCase()}`, 'Ж'.repeat(120)])) })
  const answer = (i: any) => ok({ issues: Array.from({ length: 50 }, (_, k) => long(i.offset + k + 1)), hasMore: true, total: 900, columns: names, status: [] })
  const view = await mount(panel, { host: mockHost({ requests: requests({ 'yt.issues.search': answer }) }) })
  for (let n = 0; n < 12; n++) if (canLoadMore(view)) await loadMore(view)
  assert.equal(rowsOf(view).length, 500)
  const { title, description } = rowOf(view, 'DEMO-500').props
  assert.deepEqual([title.length, description.length, description.slice(0, 13)], [300, 300, 'DEMO-500 · F0'])
  assert.deepEqual([view.refusals, view.errors, view.warnings], [[], [], []])
  await view.unmount()
})

test('a second status field that was asked for shows beside the badge', async () => {
  const row = issue(1, { fields: { 'field:state': 'Open', 'field:stage': 'Review' } })
  const answer = ok({ issues: [row], hasMore: false, total: 1, columns: ['State', 'Stage'], status: ['State', 'Stage'] })
  const view = await mount(panel, { host: mockHost({ requests: requests({ 'yt.issues.search': answer }) }) })
  assert.equal(rowOf(view, 'DEMO-1').props.description, 'DEMO-1 · Stage: Review')
  assert.deepEqual(view.findAll({ type: 'Badge' }).map((b: any) => b.text), ['Open'])
  await view.unmount()
})

test('a query left empty runs by itself; emptied and typed anew it does not', async () => {
  const host = mockHost({ requests: requests() })
  const view = await mount(panel, { host })
  const before = calls(host, 'yt.issues.search').length
  await view.type({ label: 'Query' }, 'state: Open', { replace: true })
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(calls(host, 'yt.issues.search').length, before)
  await view.type({ label: 'Query' }, '', { replace: true })
  await new Promise((resolve) => setTimeout(resolve, 500))
  await view.settled()
  assert.equal(calls(host, 'yt.issues.search').length, before + 1)
  assert.equal(calls(host, 'yt.issues.search').at(-1).input.query, '')
  await view.unmount()
})

test('a later page adds the status field its issues need', async () => {
  const answer = (n: number, name: string) =>
    ok({ issues: [issue(n, { state: { name }, fields: { [`field:${name.toLowerCase()}`]: name } })], hasMore: n < 3, total: 3, columns: [name, 'Updated'], status: [name] })
  const host = mockHost({ requests: requests({ 'yt.issues.search': (i: any) => [answer(1, 'State'), answer(2, 'Stage'), answer(3, 'State')][i.offset] }) })
  const view = await mount(panel, { host })
  await loadMore(view)
  await loadMore(view)
  assert.deepEqual(view.findAll({ type: 'Badge' }).map((b: any) => b.text), ['State', 'Stage', 'State'])
  assert.deepEqual(rowsOf(view).map((id) => rowOf(view, id).props.description), ['DEMO-1', 'DEMO-2', 'DEMO-3'])
  assert.deepEqual(view.find({ type: 'Select', label: 'Sort by' }).props.options.map((o: any) => o.label).slice(5), ['Stage', 'State'])
  await view.unmount()
})

test('the fields follow the answer, in its order, and sort by their name', async () => {
  const rows = [issue(1, { fields: { 'field:fix versions': '2.0', 'field:type': 'Bug' } })]
  const host = mockHost({ requests: requests({ 'yt.issues.search': ok({ issues: rows, hasMore: false, total: 1, columns: ['Type', 'Fix versions'], status: [] }) }) })
  const view = await mount(panel, { host })
  assert.equal(rowOf(view, 'DEMO-1').props.description, 'DEMO-1 · Type: Bug · Fix versions: 2.0')
  await view.select({ type: 'Select', label: 'Sort by' }, 'field:fix versions')
  assert.match(calls(host, 'yt.issues.search').at(-1).input.query, /sort by: \{Fix versions\} asc$/)
  await view.unmount()
})
