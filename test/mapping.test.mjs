import { test, assert } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { toIssueRow, toIssueDetail, toSavedQuery, toServer, toServers, toSavedQueries, toListedFields, toArticleNodes, toArticleDetail, toneOf } from '../worker/mapping.mjs'

const load = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const issues = load('yt-issue-list.json')
const view = load('yt-issue-view-custom-fields.json')
const comments = load('yt-issue-comment-list.json')
const searches = load('yt-search-list.json')
const instances = load('yt-instance-list.json')
const BASE = 'https://youtrack.example.com'

test('maps customFields by name', () => {
  const row = toIssueRow(issues[0], BASE)
  assert.equal(row.id, 'DEMO-1')
  assert.equal(row.summary, 'Demo issue 1')
  assert.deepEqual(row.state, { name: 'Done' })
  assert.deepEqual(row.priority, { name: 'Show-stopper' })
  assert.equal(row.resolved, true)
  assert.equal(typeof row.updated, 'number')
  assert.equal(row.created, issues[0].created)
  assert.equal('assignee' in row, false)
  assert.equal('type' in row, false)
})

test('missing created becomes 0', () => {
  assert.equal(toIssueRow({ idReadable: 'DEMO-9' }, BASE).created, 0)
})

test('rows are strict JSON without undefined values', () => {
  for (const raw of issues) {
    const row = toIssueRow(raw, BASE)
    assert.deepEqual(JSON.parse(JSON.stringify(row)), row)
    assert.equal(Object.values(row).includes(undefined), false)
  }
})

test('maps assignee, localized names, tones and unresolved', () => {
  const raw = {
    idReadable: 'DEMO-9',
    summary: 's',
    updated: 5,
    resolved: null,
    customFields: [
      { name: 'Assignee', value: { login: 'demo', fullName: 'Demo User', id: 'x' } },
      { name: 'State', value: { name: 'Open', localizedName: 'Открыта', color: { background: '#fff' } } },
      { name: 'Priority', value: { name: 'Major', localizedName: null, color: { background: '#FED277' } } }
    ]
  }
  const row = toIssueRow(raw, BASE)
  assert.deepEqual(row.assignee, { login: 'demo', fullName: 'Demo User' })
  assert.equal(row.resolved, false)
  assert.deepEqual(row.priority, { name: 'Major', tone: 'warning' })
  assert.deepEqual(row.state, { name: 'Open', label: 'Открыта' })
})

test('missing customFields yields no optional keys', () => {
  const row = toIssueRow({ idReadable: 'DEMO-2', summary: 's', updated: 1, resolved: null }, BASE)
  assert.deepEqual(Object.keys(row).sort(), ['created', 'id', 'resolved', 'summary', 'updated', 'url'])
})

test('builds browser url without double slash', () => {
  assert.equal(toIssueRow(issues[0], BASE + '/').url, BASE + '/issue/DEMO-1')
  assert.equal(toIssueRow(issues[0], BASE).url, BASE + '/issue/DEMO-1')
})

test('issue detail maps description, project, type and comments', () => {
  const d = toIssueDetail(view, comments, BASE)
  assert.equal(d.id, 'DEMO-1')
  assert.deepEqual(d.type, { name: 'Task' })
  assert.deepEqual(d.project, { shortName: 'DEMO', name: 'Demo project' })
  assert.equal(d.descriptionMd, 'Demo description with **Markdown**.\n\nSecond paragraph.')
  assert.equal(d.comments.length, 1)
  assert.deepEqual(d.comments[0], {
    id: '0-3',
    author: { login: 'demo', fullName: 'Demo User' },
    created: 1794215334060,
    textMd: 'Demo comment with **Markdown**.'
  })
})

test('comments sorted ascending by created; null text becomes empty', () => {
  const a = { id: 'a', author: { login: 'demo', fullName: 'Demo User' }, created: 20, text: 'b' }
  const b = { id: 'b', author: { login: 'demo', fullName: 'Demo User' }, created: 10, text: null }
  const d = toIssueDetail(view, [a, b], BASE)
  assert.deepEqual(d.comments.map((c) => c.id), ['b', 'a'])
  assert.equal(d.comments[0].textMd, '')
})

test('null comments -> []', () => {
  assert.deepEqual(toIssueDetail(view, null, BASE).comments, [])
})

test('null description -> empty string', () => {
  assert.equal(toIssueDetail({ ...view, description: null }, [], BASE).descriptionMd, '')
})

test('saved searches keep name and query', () => {
  assert.deepEqual(toSavedQuery(searches[0]), {
    id: '0-4',
    name: 'Demo search 0',
    query: 'for: me #Unresolved'
  })
})

test('instances map status', () => {
  assert.deepEqual(toServer(instances[0]), {
    alias: 'example',
    url: 'https://youtrack.example.com',
    active: true,
    status: 'authenticated'
  })
})

const strict = (v) => assert.deepEqual(JSON.parse(JSON.stringify(v)), v)
const noUndefined = (v) => assert.equal(JSON.stringify(v).includes('undefined'), false)

test('an empty raw issue maps to defaults, never undefined', () => {
  const row = toIssueRow({}, BASE)
  assert.deepEqual(row, { id: '', summary: '', created: 0, updated: 0, resolved: false, url: BASE + '/issue/' })
  strict(row)
  const partial = toIssueRow({ idReadable: 'DEMO-2' }, BASE)
  assert.equal(partial.summary, '')
  assert.equal(partial.updated, 0)
  strict(toIssueRow({ idReadable: 'DEMO-2', summary: null, updated: null }, BASE))
})

test('a partial detail and partial comments map to defaults', () => {
  const d = toIssueDetail({ idReadable: 'DEMO-3' }, [{ created: 5 }, {}], BASE)
  assert.equal(d.descriptionMd, '')
  assert.deepEqual(d.project, { shortName: '', name: '' })
  assert.deepEqual(d.comments.map((c) => [c.id, c.created, c.textMd]), [['', 0, ''], ['', 5, '']])
  strict(d)
  noUndefined(d)
})

test('a user without a full name falls back to the login', () => {
  const d = toIssueDetail({ idReadable: 'DEMO-3', customFields: [{ name: 'Assignee', value: { login: 'jo' } }] }, [], BASE)
  assert.deepEqual(d.assignee, { login: 'jo', fullName: 'jo' })
})

test('deleted comments are left out', () => {
  const live = { id: 'a', author: { login: 'demo' }, created: 1, text: 'keep', deleted: false }
  const gone = { id: 'b', author: { login: 'demo' }, created: 2, text: 'gone', deleted: true }
  assert.deepEqual(toIssueDetail(view, [live, gone], BASE).comments.map((c) => c.id), ['a'])
})

test('an instance with missing fields gets defaults', () => {
  assert.deepEqual(toServer({ alias: 'x' }), { alias: 'x', url: '', active: false, status: 'unknown' })
  strict(toServer({}))
})

test('instances without an alias are dropped', () => {
  assert.deepEqual(toServers([{ alias: 'a' }, { url: 'u' }, null, { alias: '' }]).map((s) => s.alias), ['a'])
  assert.deepEqual(toServers(null), [])
})

test('saved searches without a query are skipped', () => {
  assert.equal(toSavedQuery({ id: '1', name: 'n' }), null)
  assert.deepEqual(toSavedQuery({ query: 'q' }), { id: '', name: '', query: 'q' })
  assert.deepEqual(toSavedQueries([{ id: '1', name: 'n' }, { id: '2', query: 'q' }, null, { id: '3', name: 'ok', query: 'q' }]), [{ id: '3', name: 'ok', query: 'q' }])
})

const types = load('yt-issue-view-field-types.json')
const fieldsOf = (raw) => toIssueDetail(raw, [], BASE).fields
const fieldMap = () => Object.fromEntries(fieldsOf(types).map((f) => [f.name, f.value]))

test('detail fields keep YouTrack order and include every custom field', () => {
  assert.deepEqual(
    fieldsOf(types).map((f) => f.name),
    ['Priority', 'State', 'Assignee', 'Reviewers', 'Fix versions', 'Affected versions', 'Subsystem', 'Notes', 'Empty note', 'Due date', 'Checked at', 'Estimation', 'Points', 'Label']
  )
})

test('field values: enum, state and version use the name', () => {
  const m = fieldMap()
  assert.equal(m.Priority, 'Major')
  assert.equal(m.State, 'In Progress')
  assert.equal(m['Fix versions'], '1.0, 1.1')
})

test('field values: users use the full name, multi users are comma separated', () => {
  const m = fieldMap()
  assert.equal(m.Assignee, 'Demo User')
  assert.equal(m.Reviewers, 'Ann Demo, Bob Demo')
})

test('field values: text, period and simple values are readable strings', () => {
  const m = fieldMap()
  assert.equal(m.Notes, 'Demo note text')
  assert.equal(m.Estimation, '2h 30m')
  assert.equal(m.Points, '5')
  assert.equal(m.Label, 'demo-label')
})

test('field values: dates are formatted as YYYY-MM-DD (UTC)', () => {
  assert.equal(fieldMap()['Due date'], '2026-11-09')
})

test('empty field values use the empty text of the project field, else a dash', () => {
  const m = fieldMap()
  assert.equal(m.Subsystem, 'No Subsystem')
  assert.equal(m['Affected versions'], 'Unknown')
  assert.equal(m['Checked at'], '\u2014')
  assert.equal(m['Empty note'], '\u2014')
})

test('missing customFields gives no fields', () => {
  assert.deepEqual(fieldsOf({ idReadable: 'DEMO-3' }), [])
})

test('fields without a name are skipped and values are always strings', () => {
  const f = fieldsOf({ idReadable: 'DEMO-3', customFields: [{ value: 'x' }, { name: 'N', value: { weird: true } }, null] })
  assert.deepEqual(f, [{ name: 'N', value: 'n/a', kind: 'other', multi: false, required: false }])
})

test('a field value that cannot be formatted is n/a and the other fields stay', () => {
  const f = fieldsOf({
    idReadable: 'DEMO-3',
    customFields: [
      { name: 'State', value: { name: 'Open' } },
      { name: 'Odd', value: { weird: true } },
      { name: 'Odd list', value: [{ weird: 1 }, { weird: 2 }] },
      { name: 'Bad date', $type: 'DateIssueCustomField', value: 1e20 },
      { name: 'Mixed', value: [{ name: 'A' }, { weird: 1 }] },
      { name: 'Empty', value: null },
      { name: 'Points', value: 5 }
    ]
  })
  assert.deepEqual(f.map((x) => [x.name, x.value]), [
    ['State', 'Open'], ['Odd', 'n/a'], ['Odd list', 'n/a'], ['Bad date', 'n/a'], ['Mixed', 'A'], ['Empty', '\u2014'], ['Points', '5']
  ])
})

test('a field whose value throws while it is read is n/a', () => {
  const odd = { name: 'Odd' }
  Object.defineProperty(odd, 'value', { get: () => { throw new Error('boom') }, enumerable: true })
  const f = fieldsOf({ idReadable: 'DEMO-3', customFields: [odd, { name: 'Points', value: 5 }] })
  assert.deepEqual(f, [{ name: 'Odd', value: 'n/a', kind: 'other', multi: false, required: false }, { name: 'Points', value: '5', kind: 'other', multi: false, required: false }])
})

test('toIssueDetail maps the reporter and tag names', async () => {
  const { toIssueDetail } = await import('../worker/mapping.mjs')
  const raw = { idReadable: 'DEMO-1', summary: 'S', project: {}, customFields: [], reporter: { login: 'jo', fullName: 'Jo Demo' }, tags: [{ name: 'ui' }, null, { name: '' }, { name: 'bug' }] }
  const d = toIssueDetail(raw, [], 'https://youtrack.example.com')
  assert.deepEqual(d.reporter, { login: 'jo', fullName: 'Jo Demo' })
  assert.deepEqual(d.tags, ['ui', 'bug'])
  const bare = toIssueDetail({ idReadable: 'DEMO-2', summary: 'S', project: {}, customFields: [] }, [], 'https://youtrack.example.com')
  assert.equal('reporter' in bare, false)
  assert.deepEqual(bare.tags, [])
})

test('toLinks names each group from this issue side and leaves out empty link types', async () => {
  const { toLinks } = await import('../worker/mapping.mjs')
  const raw = [
    { direction: 'BOTH', linkType: { name: 'Relates', sourceToTarget: 'relates to' } },
    { direction: 'OUTWARD', linkType: { name: 'Depend', sourceToTarget: 'is required for', targetToSource: 'depends on' }, issues: [{ idReadable: 'DEMO-10', summary: 'A', resolved: null }] },
    { direction: 'INWARD', linkType: { name: 'Depend', sourceToTarget: 'is required for', targetToSource: 'depends on' }, issues: [{ idReadable: 'DEMO-8', summary: 'B', resolved: 1700 }, { summary: 'no id' }] },
    null
  ]
  assert.deepEqual(toLinks(raw), [
    { type: 'is required for', issues: [{ id: 'DEMO-10', summary: 'A', resolved: false }] },
    { type: 'depends on', issues: [{ id: 'DEMO-8', summary: 'B', resolved: true }] }
  ])
  assert.deepEqual(toLinks(null), [])
})

test('each field says how it is changed: its kind, one or many values, and whether it is required', () => {
  const f = fieldsOf({ idReadable: 'DEMO-3', customFields: [
    { name: 'Priority', value: { name: 'Major' }, projectCustomField: { canBeEmpty: false, field: { fieldType: { id: 'enum[1]' } } } },
    { name: 'Fix versions', value: [], projectCustomField: { canBeEmpty: true, field: { fieldType: { id: 'version[*]' } } } }
  ] })
  assert.deepEqual(f.map(({ name, kind, multi, required }) => [name, kind, multi, required]), [['Priority', 'enum', false, true], ['Fix versions', 'version', true, false]])
})

test('a saved search the user starred in YouTrack is a favorite', () => {
  assert.deepEqual(toSavedQuery({ id: '1-1', name: 'Mine', query: 'for: me', pinned: true }), { id: '1-1', name: 'Mine', query: 'for: me', favorite: true })
  assert.deepEqual(toSavedQuery({ id: '1-2', name: 'All', query: '', pinned: false }), { id: '1-2', name: 'All', query: '' })
  assert.deepEqual(toSavedQuery({ id: '1-3', name: 'Odd', query: '', pinned: 'yes' }), { id: '1-3', name: 'Odd', query: '' })
})

test('fields of issue field list: value as shown, kind, several values and required, in YouTrack order', () => {
  const listed = [
    { name: 'Priority', valueType: 'enum', multiValue: false, required: true, value: { name: 'Major' } },
    { name: 'Stage', valueType: 'state', multiValue: false, required: true, value: { name: 'Open' } },
    { name: 'Assignee', valueType: 'user', multiValue: false, required: false, emptyText: 'Unassigned', value: null },
    { name: 'Sprints', valueType: 'version', multiValue: true, required: false, value: [{ name: '1' }, { name: '2' }] },
    { name: 'Due', valueType: 'date', multiValue: false, required: false, value: Date.UTC(2026, 10, 9, 15) },
    { name: 'Checked', valueType: 'date and time', multiValue: false, required: false, value: Date.UTC(2026, 10, 9, 15, 30) },
    { name: 'Estimation', valueType: 'period', multiValue: false, required: false, value: { presentation: '2h' } },
    { name: 'Odd', valueType: 'enum', multiValue: false, required: false, value: { weird: true } },
    { valueType: 'enum', value: null }, null
  ]
  assert.deepEqual(toListedFields(listed), [
    { name: 'Priority', value: 'Major', kind: 'enum', multi: false, required: true },
    { name: 'Stage', value: 'Open', kind: 'state', multi: false, required: true },
    { name: 'Assignee', value: 'Unassigned', kind: 'user', multi: false, required: false },
    { name: 'Sprints', value: '1, 2', kind: 'version', multi: true, required: false },
    { name: 'Due', value: '2026-11-09', kind: 'other', multi: false, required: false },
    { name: 'Checked', value: '2026-11-09 15:30', kind: 'other', multi: false, required: false },
    { name: 'Estimation', value: '2h', kind: 'period', multi: false, required: false },
    { name: 'Odd', value: 'n/a', kind: 'enum', multi: false, required: false }
  ])
  assert.deepEqual(toListedFields(null), [])
  // A field typed into says whether it is empty, so the panel does not offer its empty text as the value.
  assert.deepEqual(toListedFields([
    { name: 'bla', valueType: 'string', emptyText: 'No bla', value: null },
    { name: 'n', valueType: 'integer', value: 0 }
  ]), [
    { name: 'bla', value: 'No bla', kind: 'string', multi: false, required: false, empty: true },
    { name: 'n', value: '0', kind: 'integer', multi: false, required: false }
  ])
  assert.deepEqual(toIssueDetail({ idReadable: 'DEMO-3', customFields: [{ name: 'bla', value: null, projectCustomField: { emptyFieldText: 'No bla', field: { fieldType: { id: 'string[1]' } } } }] }, [], BASE).fields,
    [{ name: 'bla', value: 'No bla', kind: 'string', multi: false, required: false, empty: true }])
})

test('toArticleNodes drops entries without an id, keeps the first of each id and sorts by ordinal', () => {
  const nodes = toArticleNodes([
    { idReadable: 'DEMO-A-2', summary: 'Second', ordinal: 2, hasChildren: true, hasStar: true },
    { summary: 'No id' },
    null,
    { idReadable: 'DEMO-A-1', summary: null, ordinal: 1, parentArticle: { idReadable: 'DEMO-A-9', summary: 'Parent' } },
    { idReadable: 'DEMO-A-2', summary: 'Again', ordinal: 0 },
  ])
  assert.deepEqual(nodes, [
    { id: 'DEMO-A-1', summary: '', hasChildren: false, starred: false, ordinal: 1, parent: { id: 'DEMO-A-9', summary: 'Parent' } },
    { id: 'DEMO-A-2', summary: 'Second', hasChildren: true, starred: true, ordinal: 2 },
  ])
  assert.deepEqual(toArticleNodes(null), [])
})

test('toArticleDetail builds the path from the root, the article url and its lists', () => {
  const a = toArticleDetail({
    idReadable: 'DEMO-A-3', summary: 'API', content: 'Body', created: 3, updated: 7, project: { shortName: 'DEMO', name: 'Demo' },
    reporter: { login: 'bob', fullName: 'Bob Roe' },
    updatedBy: { login: 'jane', fullName: 'Jane Doe' },
    parentArticle: { idReadable: 'DEMO-A-2', summary: 'Design', parentArticle: { idReadable: 'DEMO-A-1', summary: 'Root', parentArticle: null } },
    childArticles: [{ idReadable: 'DEMO-A-4', summary: 'Child', ordinal: 0 }],
    mentionedArticles: [{ idReadable: 'DEMO-A-5', summary: 'Other' }, { summary: 'no id' }],
    mentionedIssues: [{ idReadable: 'DEMO-1', summary: 'Fix', resolved: 123 }, { idReadable: 'DEMO-2', summary: 'Open', resolved: null }],
    attachments: [{ name: 'a.png' }, { name: '' }, {}],
    comments: [{ id: '8-1', text: 'Hi', created: 2, author: { login: 'jane', fullName: 'Jane Doe' } }, { id: '8-2', text: 'gone', deleted: true }],
  }, 'https://example.com/')
  assert.equal(a.url, 'https://example.com/articles/DEMO-A-3')
  assert.deepEqual(a.path, [{ id: 'DEMO-A-1', summary: 'Root' }, { id: 'DEMO-A-2', summary: 'Design' }])
  assert.equal(a.contentMd, 'Body')
  assert.deepEqual(a.project, { shortName: 'DEMO', name: 'Demo' })
  assert.deepEqual(a.children.map((c) => c.id), ['DEMO-A-4'])
  assert.deepEqual(a.mentionedArticles, [{ id: 'DEMO-A-5', summary: 'Other' }])
  assert.deepEqual(a.mentionedIssues, [{ id: 'DEMO-1', summary: 'Fix', resolved: true }, { id: 'DEMO-2', summary: 'Open', resolved: false }])
  assert.deepEqual(a.attachments, ['a.png'])
  assert.deepEqual(a.comments.map((c) => c.id), ['8-1'])
  assert.deepEqual(a.updatedBy, { login: 'jane', fullName: 'Jane Doe' })
  assert.equal(a.updated, 7)
  assert.equal(a.created, 3)
  assert.deepEqual(a.reporter, { login: 'bob', fullName: 'Bob Roe' })
})

test('toArticleDetail treats null content, lists and parents as empty', () => {
  const a = toArticleDetail({ idReadable: 'DEMO-A-1', summary: 'S', content: null, childArticles: null, comments: null, mentionedArticles: null, mentionedIssues: null, attachments: null, parentArticle: null }, 'https://example.com')
  assert.equal(a.contentMd, '')
  assert.deepEqual([a.path, a.children, a.comments, a.mentionedArticles, a.mentionedIssues, a.attachments], [[], [], [], [], [], []])
  assert.deepEqual(a.project, { shortName: '', name: '' })
})

test('toIssueDetail lists the articles the issue mentions, at most 100, without broken ones', () => {
  const mentioned = [{ idReadable: 'DEMO-A-1', summary: 'Guide' }, { summary: 'no id' }, { idReadable: 'DEMO-A-2', summary: null }]
  const d = toIssueDetail({ ...view, mentionedArticles: mentioned }, [], BASE)
  assert.deepEqual(d.articles, [{ id: 'DEMO-A-1', summary: 'Guide' }, { id: 'DEMO-A-2', summary: '' }])
  const many = Array.from({ length: 150 }, (_, i) => ({ idReadable: `DEMO-A-${i + 1}`, summary: 'x' }))
  assert.equal(toIssueDetail({ ...view, mentionedArticles: many }, [], BASE).articles.length, 100)
  assert.deepEqual(toIssueDetail({ ...view, mentionedArticles: null }, [], BASE).articles, [])
})

test('the state of an issue is its State field, else a field of the state type', () => {
  const field = (name, type, value) => ({ name, $type: `${type}IssueCustomField`, value: value && { name: value } })
  const stateOf = (...customFields) => toIssueRow({ idReadable: 'A-1', customFields }, 'https://x').state?.name
  assert.equal(stateOf(field('Kanban State', 'SingleEnum', 'Blocked'), field('Stage', 'State', 'Develop')), 'Develop')
  assert.equal(stateOf(field('Stage', 'StateMachine', 'Review')), 'Review')
  assert.equal(stateOf(field('Stage', 'State', 'Develop'), field('State', 'SingleEnum', 'Open')), 'Open')
  assert.equal(stateOf(field('State', 'State', null), field('Stage', 'State', 'Develop')), 'Develop')
  assert.equal(stateOf(field('Kanban State', 'SingleEnum', 'Blocked')), undefined)
})

test('a color picks the nearest tone; pale, gray, blue and unreadable ones none', () => {
  const tones = { '#e30000': 'danger', '#F9D0DC': 'danger', '#ff7123': 'warning', '#FED277': 'warning', '#ffee9c': 'warning', '#C0E3C8': 'success', '#0b8a3a': 'success', '#f00': 'danger' }
  for (const [color, tone] of Object.entries(tones)) assert.equal(toneOf(color), tone, color)
  for (const color of ['#fff', '#ffffff', '#808080', '#409cff', '#7b61ff', 'red', '', '#12', null, undefined, 7, { background: '#f00' }]) assert.equal(toneOf(color), undefined, String(color))
})

test('fields and their values are shown in the language of the account; the plain name stays for state', () => {
  const raw = {
    idReadable: 'DEMO-1',
    customFields: [
      { name: 'Stage', $type: 'StateIssueCustomField', value: { name: 'Done', localizedName: 'Готово' }, projectCustomField: { field: { localizedName: 'Стадия', fieldType: { id: 'state[1]' } } } },
      { name: 'Fix versions', $type: 'MultiVersionIssueCustomField', value: [{ name: '1.0', localizedName: null }, { name: '2.0' }], projectCustomField: { field: { localizedName: 'Fix versions', fieldType: { id: 'version[*]' } } } }
    ]
  }
  const detail = toIssueDetail(raw, [], BASE)
  assert.deepEqual(detail.state, { name: 'Done', label: 'Готово' })
  assert.deepEqual(detail.fields.map((f) => [f.name, f.label, f.value]), [['Stage', 'Стадия', 'Готово'], ['Fix versions', undefined, '1.0, 2.0']])
  assert.deepEqual(toIssueRow(raw, BASE, ['stage']).fields, { 'field:stage': 'Готово' })
})
