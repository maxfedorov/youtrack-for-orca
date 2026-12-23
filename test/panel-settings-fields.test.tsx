import { assert, mount, mockHost, test } from 'orca/testing'
import * as panel from '../src/panel'
import { optionsOf, pick, shown } from './combo'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const fail = (code: string, message: string) => ({ ok: false as const, error: { code, message } })
const servers = [{ alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' }]
const FIELDS = [{ name: 'Priority', label: 'Приоритет', status: true }, { name: 'Stage', status: true }, { name: 'Fix versions' }]

function setup(over: Record<string, unknown> = {}) {
  let columns = ['State', 'Updated']
  let statusField: string | null = null
  return mockHost({
    requests: {
      'yt.env': ok({ cli: { found: true }, orcaCli: { found: true }, servers, server: 'main', query: 'q', defaultQuery: 'q' }),
      'yt.issues.search': ok({ issues: [], hasMore: false, total: 0 }),
      'yt.savedQueries': ok([]),
      'yt.links': ok({}),
      'yt.setQuery': ok({}),
      'yt.templates': ok({ templates: [{ id: 'a', name: 'Alpha', body: 'A' }], defaultId: 'a' }),
      'yt.servers.defaults': ok({ repos: [], defaults: {} }),
      'yt.fields': () => ok({ columns, fields: FIELDS, status: ['Stage'], statusField }),
      'yt.fields.show': (i: any) => ok({ columns: (columns = i.columns) }),
      'yt.fields.status': (i: any) => ((statusField = i.field), ok({})),
      ...over
    }
  })
}
const calls = (host: any, name: string) => host.callsOf('plugin.request').filter((c: any) => c.name === name)
const openSettings = async (host: any) => {
  const view = await mount(panel, { host })
  await view.press({ role: 'button', label: 'Settings' })
  return view
}
const chips = (view: any) => view.findAll({ type: 'IconButton' }).map((b: any) => b.props.label).filter((l: string) => l.startsWith('Hide ')).map((l: string) => l.slice(5))
const clean = (view: any) => {
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
}

test('the shown fields can be hidden and others added; the list is read again each time', async () => {
  const host = setup()
  const view = await openSettings(host)
  assert.deepEqual(chips(view), ['Status', 'Updated'])
  // The status field is offered as Status only, and a shown field is not offered again.
  assert.deepEqual((await optionsOf(view, 'Add a field')).map((o) => o.label), ['Created', 'Приоритет', 'Fix versions'])
  const before = calls(host, 'yt.issues.search').length
  await pick(view, 'Add a field', 'Priority')
  assert.deepEqual(calls(host, 'yt.fields.show')[0].input, { columns: ['State', 'Updated', 'Priority'] })
  assert.deepEqual(chips(view), ['Status', 'Updated', 'Приоритет'])
  await view.press({ role: 'button', label: 'Hide Status' })
  assert.deepEqual(calls(host, 'yt.fields.show')[1].input, { columns: ['Updated', 'Priority'] })
  assert.deepEqual((await optionsOf(view, 'Add a field')).map((o) => o.label), ['Status', 'Created', 'Stage', 'Fix versions'])
  assert.equal(calls(host, 'yt.issues.search').length, before + 2)
  clean(view)
  await view.unmount()
})

test('the status field is automatic until one is chosen for the server', async () => {
  const host = setup()
  const view = await openSettings(host)
  const label = 'Status field on main'
  assert.equal(shown(view, label), 'Automatic (Stage)')
  assert.deepEqual((await optionsOf(view, label)).map((o) => o.label), ['Automatic (Stage)', 'Приоритет', 'Stage'])
  const before = calls(host, 'yt.issues.search').length
  await pick(view, label, 'Priority')
  assert.deepEqual(calls(host, 'yt.fields.status')[0].input, { server: 'main', field: 'Priority' })
  assert.equal(shown(view, label), 'Приоритет')
  assert.equal(calls(host, 'yt.issues.search').length, before + 1)
  await pick(view, label, '__auto__')
  assert.deepEqual(calls(host, 'yt.fields.status')[1].input, { server: 'main', field: null })
  clean(view)
  await view.unmount()
})

test('a choice that cannot be saved goes back, with the reason', async () => {
  const host = setup({ 'yt.fields.show': fail('UNKNOWN', 'settings are locked'), 'yt.fields.status': fail('UNKNOWN', 'storage is full') })
  const view = await openSettings(host)
  const before = calls(host, 'yt.issues.search').length
  await view.press({ role: 'button', label: 'Hide Updated' })
  assert.deepEqual(chips(view), ['Status', 'Updated'])
  assert.ok(view.find({ text: 'settings are locked' }))
  await pick(view, 'Status field on main', 'Stage')
  assert.equal(shown(view, 'Status field on main'), 'Automatic (Stage)')
  assert.ok(view.find({ text: 'storage is full' }))
  assert.equal(calls(host, 'yt.issues.search').length, before)
  clean(view)
  await view.unmount()
})

test('fields that cannot be listed leave the shown ones in place, with Retry', async () => {
  let fails = true
  const host = setup({ 'yt.fields': () => ok(fails ? { columns: ['State', 'Gone'], fields: [], status: [], statusField: 'Gone', fieldsError: 'no route' } : { columns: ['State', 'Gone'], fields: FIELDS, status: ['Stage'], statusField: 'Gone' }) })
  const view = await openSettings(host)
  assert.ok(view.find({ text: 'The fields of main could not be loaded: no route' }))
  assert.deepEqual(chips(view), ['Status', 'Gone'])
  assert.equal(shown(view, 'Status field on main'), 'Gone')
  fails = false
  await view.press({ role: 'button', text: 'Retry' })
  assert.deepEqual((await optionsOf(view, 'Status field on main')).map((o) => o.label), ['Automatic (Stage)', 'Приоритет', 'Stage', 'Gone'])
  clean(view)
  await view.unmount()
})

test('ten fields are the most the list shows', async () => {
  const many = Array.from({ length: 10 }, (_, i) => `F${i}`)
  const view = await openSettings(setup({ 'yt.fields': ok({ columns: many, fields: FIELDS, status: ['Stage'], statusField: null }) }))
  assert.ok(view.find({ text: 'The list shows at most 10 fields. Hide one to add another.' }))
  assert.equal(view.findAll({ type: 'IconButton', label: 'Open Add a field' }).length, 0)
  clean(view)
  await view.unmount()
})

test('the error of one server is gone while the fields of another load', async () => {
  let answer: (v: unknown) => void = () => {}
  let chosen = 'main'
  const both = [...servers, { alias: 'other', url: 'https://other.example.com', active: false, status: 'authenticated' }]
  const host = setup({
    'yt.env': () => ok({ cli: { found: true }, orcaCli: { found: true }, servers: both, server: chosen, query: 'q', defaultQuery: 'q' }),
    'yt.setServer': (i: any) => ((chosen = i.server), ok({})),
    'yt.fields': (i: any) => (i.server === 'main' ? fail('UNKNOWN', 'main broke') : new Promise((resolve) => (answer = resolve)))
  })
  const view = await openSettings(host)
  assert.ok(view.find({ text: 'The fields of main could not be loaded: main broke' }))
  await view.press({ role: 'button', text: '← Back' })
  await view.select({ type: 'Select', label: 'Server' }, 'other')
  const opened = view.press({ role: 'button', label: 'Settings' })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(calls(host, 'yt.fields').at(-1).input.server, 'other')
  assert.equal(view.findAll({ type: 'Callout' }).some((c: any) => String(c.text).includes('main broke')), false)
  answer(ok({ columns: ['State'], fields: FIELDS, status: ['Stage'], statusField: null }))
  await opened
  assert.deepEqual(chips(view), ['Status'])
  await view.unmount()
})
