import { test, assert } from 'orca/testing'
import { inQuery, setFilter, termsOf, toFilterFields, toFilterValues, valuesQuery } from '../worker/filters.mjs'

const custom = (name, type, localizedName = null) => ({ id: `113-${name}`, name: localizedName ?? name, $type: 'CustomFilterField', customField: { name, localizedName, fieldType: { id: type } } })
const RAW = [
  { id: '147-1', name: 'Board X', $type: 'BoardSprintFilterField' },
  { id: 'project', name: 'проект', $type: 'PredefinedFilterField' },
  { id: 'reporter', name: 'заявитель', $type: 'PredefinedFilterField' },
  { id: 'resolved date', name: 'дата завершения', $type: 'PredefinedFilterField' },
  custom('Assignee', 'user[1]', 'Исполнитель'),
  custom('Priority', 'enum[1]', 'Приоритет'),
  custom('Stage', 'state[1]'),
  custom('Fix versions', 'version[*]', 'Версии исправления'),
  custom('Due Date', 'date'),
  custom('Notes', 'text'),
  custom('Points', 'integer'),
  { $type: 'CustomFilterField', customField: null },
  null
]
const FIELDS = toFilterFields(RAW)

/** Ranges the way search/assist answers them, from a query marked up as `<style:text>`. */
function marked(markup) {
  const ranges = []
  let query = ''
  for (const [, style, text, plain] of markup.matchAll(/<([a-z-]+)=([^>]*)>|([^<]+)/g)) {
    if (style) ranges.push({ style, start: query.length, length: text.length })
    query += style ? text : plain
  }
  return { query, ranges }
}
const read = (markup) => {
  const { query, ranges } = marked(markup)
  return { query, ...termsOf(query, ranges, FIELDS) }
}
const brief = ({ terms }) => terms.map(({ start: _s, end: _e, ...term }) => term)

test('the fields to filter by are those with values to pick, named as the query and as the person read them', () => {
  assert.deepEqual(FIELDS.map((f) => [f.id, f.label, f.user === true]), [
    ['Assignee', 'Исполнитель', true], ['Priority', 'Приоритет', false], ['Stage', 'Stage', false], ['Fix versions', 'Версии исправления', false],
    ['Due Date', 'Due Date', false], ['project', 'проект', false], ['reporter', 'заявитель', true], ['resolved date', 'дата завершения', false]
  ])
  assert.deepEqual(toFilterFields(null), [])
})

test('the filters of a query are its terms, whatever the language of the names', () => {
  const r = read('<field-name=для>: <field-value=я> #<field-value=Unresolved> <field-name={Fix versions}>: {<field-value=2.0 beta>}, <field-value=1.0> <text=crash>')
  assert.equal(r.editable, true)
  assert.deepEqual(brief(r), [{ field: 'Assignee', values: ['я'] }, { field: 'Fix versions', values: ['2.0 beta', '1.0'] }])
  assert.deepEqual(r.terms.map((t) => r.query.slice(t.start, t.end)), ['для: я', '{Fix versions}: {2.0 beta}, 1.0'])
})

test('excluded values, ranges and mixed terms are told apart', () => {
  assert.deepEqual(brief(read('<field-name=Stage>: -<field-value=Done>, -{<field-value=On hold>}')), [{ field: 'Stage', values: ['Done', 'On hold'], exclude: true }])
  assert.deepEqual(brief(read('<field-name=Stage>: <field-value=Done>, -<field-value=Open>')), [{ field: 'Stage', values: ['Done', '-Open'], fixed: true }])
  assert.deepEqual(brief(read('<field-name=Stage>: <field-value=Done> <field-name=Priority>: <field-value=Major> <field-name=Stage>: -<field-value=Open>')),
    [{ field: 'Stage', values: ['Done'], fixed: true }, { field: 'Priority', values: ['Major'] }, { field: 'Stage', values: ['Open'], exclude: true, fixed: true }])
  assert.deepEqual(brief(read('<field-name=Due Date>: <field-value=2026-01> .. <field-value=2026-02>')), [{ field: 'Due Date', values: ['2026-01', '2026-02'], range: true, fixed: true }])
})

test('a value after the term, a sort clause and an unknown name are not filters', () => {
  assert.deepEqual(brief(read('<field-name=Stage>: <field-value=Done> #<field-value=Major> <field-name=has>: <field-value=Priority> <field-name=sort by>: <field-value=Priority> <field-name=desc>')), [{ field: 'Stage', values: ['Done'] }])
  assert.deepEqual(brief(read('<field-name=Stage>:')), [])
  assert.deepEqual(termsOf('x', null, FIELDS), { terms: [], editable: true })
  assert.deepEqual(termsOf('Stage: Done', [{ style: 'field-name' }, null, { start: 'a', length: 1 }], FIELDS).terms, [])
})

test('operators and brackets make a query not editable, quoted and braced ones do not', () => {
  assert.equal(read('<field-name=Stage>: <field-value=Done> <operator=or> <field-name=Priority>: <field-value=Major>').editable, false)
  assert.equal(read('(<field-name=Stage>: <field-value=Done>)').editable, false)
  assert.equal(read('"a (b)" <field-name=Stage>: {<field-value=Done (old)>}').editable, true)
})

test('setting a filter rewrites its terms in place and keeps the rest', () => {
  const r = read('#<field-value=Unresolved> <field-name=Stage>: <field-value=Done> <text="a  b"> <field-name=Stage>: <field-value=Open> <field-name=sort by>: <field-value=updated> <field-name=desc>')
  const set = (...a) => setFilter(r.query, r.terms, ...a)
  assert.equal(set('Stage', ['Review', 'On hold']), '#Unresolved Stage: Review, {On hold} "a  b" sort by: updated desc')
  assert.equal(set('Stage', ['Done'], true), '#Unresolved Stage: -Done "a  b" sort by: updated desc')
  assert.equal(set('Stage', []), '#Unresolved "a  b" sort by: updated desc')
  assert.equal(set('Fix versions', ['1.0']), `{Fix versions}: 1.0 ${r.query}`)
  assert.equal(setFilter('', [], 'Stage', ['Done']), 'Stage: Done')
  const only = read('<field-name=Stage>: <field-value=Done>')
  assert.equal(setFilter(only.query, only.terms, 'Stage', []), '')
})

test('names and values that are not one plain word are braced', () => {
  for (const plain of ['Done', '2026-12', 'jane.doe', 'Готово', '1.0']) assert.equal(inQuery(plain), plain)
  for (const odd of ['On hold', 'No: value', 'a,b', 'C#', '-x', '*', 'or', 'f(x)']) assert.equal(inQuery(odd), `{${odd}}`)
})

test('values are asked by field and typed text, which cannot add terms of its own', () => {
  assert.equal(valuesQuery('Stage'), 'Stage: ')
  assert.equal(valuesQuery('Fix versions', '2.0'), '{Fix versions}: 2.0')
  assert.equal(valuesQuery('Stage', ' On h'), 'Stage: {On h')
  assert.equal(valuesQuery('Stage', '-} #me, State: "x'), 'Stage: {me State x')
})

test('offered values leave out the syntax hints; people show by name', () => {
  const raw = [
    { option: '-', description: 'exclude' }, { option: '*', suffix: ' ' }, { option: 'No: value', suffix: '} ' }, { option: 'Done', suffix: ' ' }, { option: 'Done' },
    { option: 'other field', suffix: ': ' }, { option: 'a}b' }, { option: '' }, null, { option: 7 }
  ]
  assert.deepEqual(toFilterValues(raw), { values: [{ value: 'No: value', label: 'No: value' }, { value: 'Done', label: 'Done' }], cut: false })
  assert.deepEqual(toFilterValues([{ option: 'jane', description: 'Jane Doe' }, { option: 'No assignee', description: 'empty' }], true).values, [
    { value: 'jane', label: 'Jane Doe', hint: 'jane' }, { value: 'No assignee', label: 'No assignee' }
  ])
  assert.equal(toFilterValues(Array.from({ length: 15 }, (_, i) => ({ option: `v${i}` }))).cut, true)
  assert.deepEqual(toFilterValues(null), { values: [], cut: false })
})
