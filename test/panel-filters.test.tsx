import { assert, mount, mockHost, test } from 'orca/testing'
import * as panel from '../src/panel'
import { rowsOf } from './list'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const fail = (code: string, message: string) => ({ ok: false as const, error: { code, message } })
const servers = [{ alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' }]
const row = { id: 'DEMO-1', summary: 'Issue 1', created: 1, updated: 2, resolved: false, url: 'https://main.example.com/issue/DEMO-1' }
const FIELDS = [{ id: 'Assignee', label: 'Исполнитель', user: true }, { id: 'Stage', label: 'Stage' }, { id: 'Fix versions', label: 'Версии' }]
const QUERY = 'Assignee: me Stage: -Done #Unresolved'
const TERMS = [{ field: 'Assignee', values: ['me'], start: 0, end: 12 }, { field: 'Stage', values: ['Done'], exclude: true, start: 13, end: 25 }]
const VALUES: Record<string, any> = {
  Assignee: { values: [{ value: 'jane', label: 'Jane Doe', hint: 'jane' }], cut: false },
  Stage: { values: [{ value: 'Done', label: 'Done' }, { value: 'On hold', label: 'On hold' }, { value: 'Open', label: 'Open' }], cut: false }
}

function setup(over: Record<string, unknown> = {}) {
  return mockHost({
    requests: {
      'yt.env': ok({ cli: { found: true }, orcaCli: { found: true }, servers, server: 'main', query: QUERY, defaultQuery: QUERY }),
      'yt.issues.search': ok({ issues: [row], hasMore: false, total: 1 }),
      'yt.savedQueries': ok([]),
      'yt.links': ok({}),
      'yt.setQuery': ok({}),
      'yt.filters': (i: any) => ok({ fields: FIELDS, terms: i.query === QUERY ? TERMS : [], editable: true }),
      'yt.filters.values': (i: any) => ok(VALUES[i.field] ?? { values: [], cut: false }),
      ...over
    }
  })
}
const calls = (host: any, name: string) => host.callsOf('plugin.request').filter((c: any) => c.name === name)
const lastQuery = (host: any) => calls(host, 'yt.issues.search').at(-1).input.query
const items = (view: any, prefix: string) => view.findAll({ type: 'ListItem' }).filter((n: any) => String(n.key).startsWith(prefix)).map((n: any) => n.props.title)
const checked = (view: any) => view.findAll({ type: 'ListItem' }).filter((n: any) => String(n.key).startsWith('value:') && n.props.icon === 'check').map((n: any) => n.props.title)
const button = (text: string) => ({ role: 'button', text })
const clean = (view: any) => {
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
}

test('the filters of the query show as chips; the cross takes one off and searches again', async () => {
  const host = setup()
  const view = await mount(panel, { host })
  assert.deepEqual(calls(host, 'yt.filters')[0].input, { server: 'main', query: QUERY })
  assert.ok(view.find(button('Исполнитель: me')))
  assert.ok(view.find(button('Stage: -Done')))
  await view.press({ role: 'button', label: 'Remove the filter Stage' })
  assert.equal(lastQuery(host), 'Assignee: me #Unresolved')
  assert.equal(view.valueOf({ label: 'Query' }), 'Assignee: me #Unresolved')
  assert.equal(calls(host, 'yt.filters').at(-1).input.query, 'Assignee: me #Unresolved')
  clean(view)
  await view.unmount()
})

test('a filter is added by its field and values, and nothing runs before Apply', async () => {
  const host = setup({ 'yt.env': ok({ cli: { found: true }, orcaCli: { found: true }, servers, server: 'main', query: '#Unresolved', defaultQuery: '' }) })
  const view = await mount(panel, { host })
  const before = calls(host, 'yt.issues.search').length
  await view.press(button('Filter'))
  assert.deepEqual(items(view, 'filter:'), ['Исполнитель', 'Stage', 'Версии'])
  await view.type({ label: 'Find a field' }, 'fix', { replace: true })
  assert.deepEqual(items(view, 'filter:'), ['Версии'])
  await view.type({ label: 'Find a field' }, 'sta', { replace: true })
  await view.press({ type: 'ListItem', testId: 'filter:Stage' })
  assert.deepEqual(calls(host, 'yt.filters.values').at(-1).input, { server: 'main', field: 'Stage', text: '' })
  assert.deepEqual(items(view, 'value:'), ['Done', 'On hold', 'Open'])
  await view.press({ type: 'ListItem', testId: 'value:On hold' })
  await view.type({ label: 'Find a value' }, 'op', { replace: true })
  assert.deepEqual(items(view, 'value:'), ['Open'])
  await view.press({ type: 'ListItem', testId: 'value:Open' })
  assert.equal(calls(host, 'yt.issues.search').length, before)
  await view.press(button('Apply'))
  assert.equal(lastQuery(host), 'Stage: {On hold}, Open #Unresolved')
  assert.equal(view.find({ label: 'Find a value' }), null)
  assert.deepEqual(rowsOf(view), ['DEMO-1'])
  clean(view)
  await view.unmount()
})

test('a chip opens its values with the chosen ones checked; people offer Me first', async () => {
  const host = setup()
  const view = await mount(panel, { host })
  await view.press(button('Исполнитель: me'))
  assert.deepEqual(items(view, 'value:'), ['Me', 'Jane Doe'])
  assert.deepEqual(checked(view), ['Me'])
  await view.press({ type: 'ListItem', testId: 'value:jane' })
  await view.press(button('Apply'))
  assert.equal(lastQuery(host), 'Assignee: me, jane Stage: -Done #Unresolved')
  await view.type({ label: 'Query' }, QUERY, { replace: true, submit: true })
  await view.press(button('Stage: -Done'))
  assert.equal(view.find({ type: 'Checkbox', label: 'Exclude these values' }).props.checked, true)
  await view.toggle({ type: 'Checkbox', label: 'Exclude these values' })
  await view.press(button('Cancel'))
  assert.equal(view.find({ label: 'Find a value' }), null)
  assert.equal(lastQuery(host), QUERY)
  clean(view)
  await view.unmount()
})

test('a value the server words differently stays on top, checked, whatever the text', async () => {
  const host = setup({ 'yt.filters.values': ok({ values: [{ value: 'Готово', label: 'Готово' }], cut: false }) })
  const view = await mount(panel, { host })
  await view.press(button('Stage: -Done'))
  await view.type({ label: 'Find a value' }, 'zzz', { replace: true })
  assert.deepEqual(items(view, 'value:'), ['Done'])
  await view.press({ type: 'ListItem', testId: 'value:Done' })
  await view.press(button('Apply'))
  assert.equal(lastQuery(host), 'Assignee: me #Unresolved')
  await view.unmount()
})

test('with more values than the server answers, typing asks it for matching ones', async () => {
  const many = Array.from({ length: 14 }, (_, n) => ({ value: `v${n}`, label: `v${n}` }))
  const host = setup({ 'yt.filters.values': (i: any) => ok(i.text ? { values: [{ value: 'rare', label: 'rare' }], cut: false } : { values: many, cut: true }) })
  const view = await mount(panel, { host })
  await view.press(button('Stage: -Done'))
  assert.ok(view.find({ text: 'Type to find other values.' }))
  await view.type({ label: 'Find a value' }, 'rare', { replace: true })
  await new Promise((r) => setTimeout(r, 350))
  await view.settled()
  assert.deepEqual(calls(host, 'yt.filters.values').map((c: any) => c.input.text), ['', 'rare'])
  assert.deepEqual(items(view, 'value:'), ['Done', 'rare'])
  await view.unmount()
})

test('a query being typed is never rewritten, and one with operators is changed by hand', async () => {
  const host = setup({ 'yt.filters': (i: any) => ok({ fields: FIELDS, terms: TERMS, editable: i.query === QUERY }) })
  const view = await mount(panel, { host })
  assert.equal(view.find(button('Filter')).props.disabled, false)
  await view.type({ label: 'Query' }, `${QUERY} draft`, { replace: true })
  assert.equal(view.find(button('Filter')).props.disabled, true)
  assert.equal(view.find({ role: 'button', label: 'Remove the filter Stage' }).props.disabled, true)
  await view.type({ label: 'Query' }, 'Stage: Done or Stage: Open', { replace: true, submit: true })
  assert.equal(view.find(button('Filter')).props.disabled, true)
  assert.ok(view.find({ text: 'This query joins its terms with brackets or operators: change it in the box above.' }))
  await view.unmount()
})

test('a range and a field with values taken and excluded can only be taken off', async () => {
  const fields = [{ id: 'updated', label: 'updated' }, { id: 'Stage', label: 'Stage' }, { id: 'Type', label: 'Type' }]
  const terms = [
    { field: 'updated', values: ['2026-01', '2026-02'], range: true, fixed: true, start: 0, end: 12 },
    { field: 'Stage', values: ['Open', '-Done'], fixed: true, start: 13, end: 20 }
  ]
  const view = await mount(panel, { host: setup({ 'yt.filters': ok({ fields, terms, editable: true }) }) })
  assert.equal(view.find(button('updated: 2026-01 … 2026-02')).props.disabled, true)
  assert.equal(view.find(button('Stage: Open, -Done')).props.disabled, true)
  assert.equal(view.find({ role: 'button', label: 'Remove the filter updated' }).props.disabled, false)
  await view.press(button('Filter'))
  assert.deepEqual(items(view, 'filter:'), ['Type'])
  await view.unmount()
})

test('text typed before the values came is asked for once more are known to exist', async () => {
  let release: (v: unknown) => void = () => {}
  const host = setup({ 'yt.filters.values': (i: any) => (i.text ? ok({ values: [{ value: 'rare', label: 'rare' }], cut: false }) : new Promise((resolve) => (release = resolve))) })
  const view = await mount(panel, { host })
  const opened = view.press(button('Stage: -Done'))
  await new Promise((r) => setTimeout(r, 20))
  const typed = view.type({ label: 'Find a value' }, 'rare', { replace: true })
  await new Promise((r) => setTimeout(r, 50))
  release(ok({ values: [{ value: 'v1', label: 'v1' }], cut: true }))
  await Promise.all([opened, typed])
  await new Promise((r) => setTimeout(r, 350))
  await view.settled()
  assert.deepEqual(calls(host, 'yt.filters.values').map((c: any) => c.input.text), ['', 'rare'])
  assert.deepEqual(items(view, 'value:'), ['Done', 'rare'])
  await view.unmount()
})

test('the filters of one server are gone when another one cannot search', async () => {
  let chosen = 'main'
  const both = [...servers, { alias: 'other', url: 'https://other.example.com', active: false, status: 'authenticated' }]
  const host = setup({
    'yt.env': () => ok({ cli: { found: true }, orcaCli: { found: true }, servers: both, server: chosen, query: QUERY, defaultQuery: QUERY }),
    'yt.setServer': (i: any) => ((chosen = i.server), ok({})),
    'yt.issues.search': (i: any) => (i.server === 'main' ? ok({ issues: [row], hasMore: false, total: 1 }) : fail('NETWORK', 'no route'))
  })
  const view = await mount(panel, { host })
  assert.ok(view.find(button('Stage: -Done')))
  await view.select({ label: 'Server' }, 'other')
  assert.equal(view.find(button('Stage: -Done')), null)
  assert.equal(view.find(button('Filter')), null)
  await view.unmount()
})

test('without filters the list still works; values that fail offer to load again', async () => {
  const view = await mount(panel, { host: setup({ 'yt.filters': fail('NOT_FOUND', 'HTTP 404') }) })
  assert.ok(view.find({ text: 'Filters are not available: HTTP 404' }))
  assert.deepEqual(rowsOf(view), ['DEMO-1'])
  clean(view)
  await view.unmount()
  let fails = true
  const second = await mount(panel, { host: setup({ 'yt.filters.values': () => (fails ? fail('NETWORK', 'no route') : ok(VALUES.Stage)) }) })
  await second.press(button('Stage: -Done'))
  assert.ok(second.find({ text: 'no route' }))
  fails = false
  await second.press({ role: 'button', label: 'Reload the values' })
  assert.deepEqual(items(second, 'value:'), ['Done', 'On hold', 'Open'])
  await second.unmount()
  // Loading again reads the whole list, whatever is typed, so clearing the text shows all of it.
  fails = true
  const third = await mount(panel, { host: setup({ 'yt.filters.values': (i: any) => (fails ? fail('NETWORK', 'no route') : ok(i.text ? { values: [], cut: false } : VALUES.Stage)) }) })
  await third.press(button('Stage: -Done'))
  await third.type({ label: 'Find a value' }, 'op', { replace: true })
  fails = false
  await third.press({ role: 'button', label: 'Reload the values' })
  await third.type({ label: 'Find a value' }, '', { replace: true })
  assert.deepEqual(items(third, 'value:'), ['Done', 'On hold', 'Open'])
  await third.unmount()
})
