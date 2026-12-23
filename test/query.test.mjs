import { test, assert } from 'orca/testing'
import { SORT_FIELDS, parseSort, applySort, parseColumns, columnKey, columnOf, customFields, effectiveQuery, showsStatus, withStatus } from '../worker/query.mjs'

test('applySort appends a clause and toggles direction on the same column', () => {
  const a = applySort('for: me', 'updated')
  assert.equal(a, 'for: me sort by: updated asc')
  const b = applySort(a, 'updated')
  assert.equal(b, 'for: me sort by: updated desc')
  assert.equal(applySort(b, 'updated'), 'for: me sort by: updated asc')
})

test('applySort replaces the previous clause when the column changes', () => {
  assert.equal(
    applySort('for: me sort by: updated desc', 'field:state', 'State'),
    'for: me sort by: State asc'
  )
})

test('created is a sortable column', () => {
  assert.equal(SORT_FIELDS.created, 'created')
  assert.equal(applySort('for: me', 'created'), 'for: me sort by: created asc')
  assert.deepEqual(parseSort('for: me sort by: created desc'), { column: 'created', direction: 'desc' })
})

test('applySort wraps the field with a space in braces', () => {
  assert.equal(SORT_FIELDS.id, '{issue id}')
  assert.equal(applySort('', 'id'), 'sort by: {issue id} asc')
})

test('parseSort reads column and direction', () => {
  assert.deepEqual(parseSort('#Unresolved sort by: {issue id} desc'), { column: 'id', direction: 'desc' })
  assert.deepEqual(parseSort('x sort by: issue id'), { column: 'id', direction: 'asc' })
  assert.deepEqual(parseSort('x  Sort   By:   Priority   DESC '), { column: 'field:priority', direction: 'desc' })
  assert.deepEqual(parseSort('x sort by: {Fix versions} asc'), { column: 'field:fix versions', direction: 'asc' })
})

test('parseSort reads any other field as a custom column, and null without a sort', () => {
  assert.deepEqual(parseSort('sort by: votes'), { column: 'field:votes', direction: 'asc' })
  assert.equal(parseSort('sort by:'), null)
  assert.equal(parseSort('for: me'), null)
})

test('applySort removes every existing clause', () => {
  assert.equal(
    applySort('a sort by: summary asc sort by: State desc', 'field:priority', 'Priority'),
    'a sort by: Priority asc'
  )
})

test('a custom column sorts by its field, in braces when the name has a space', () => {
  assert.equal(applySort('for: me', 'field:fix versions', 'Fix versions'), 'for: me sort by: {Fix versions} asc')
  assert.equal(applySort('for: me sort by: {Fix versions} asc', 'field:fix versions', 'Fix versions'), 'for: me sort by: {Fix versions} desc')
  assert.equal(applySort('', 'field:state'), 'sort by: state asc')
})

test('parseColumns keeps each named column once, in order, without ID and Summary, at most 10', () => {
  assert.deepEqual(parseColumns('State, , priority,Fix  versions,state,Created,{x},Summary,Assignee'), ['State', 'priority', 'Fix versions', 'Created', 'Assignee'])
  assert.deepEqual(parseColumns(undefined), ['State', 'Priority', 'Assignee', 'Created', 'Updated'])
  assert.deepEqual(parseColumns(''), [])
  assert.equal(parseColumns(Array.from({ length: 12 }, (_, i) => `F${i}`).join(',')).length, 10)
  assert.equal(parseColumns('x'.repeat(61)).length, 0)
  assert.equal(columnKey('Fix  Versions'), 'field:fix versions')
})

test('Created and Updated are date columns, the other names custom fields', () => {
  assert.equal(columnOf('created'), 'created')
  assert.equal(columnOf(' Updated '), 'updated')
  assert.equal(columnOf('Fix versions'), 'field:fix versions')
  assert.deepEqual(customFields(['State', 'Created', 'Fix versions', 'updated']), ['State', 'Fix versions'])
})

test('sorting keeps what was typed after the sort clause', () => {
  assert.equal(applySort('Stage: Develop sort by: created asc Priority: Major', 'created'), 'Stage: Develop Priority: Major sort by: created desc')
  assert.deepEqual(parseSort('sort by: created asc Priority: Major'), { column: 'created', direction: 'asc' })
  assert.equal(applySort('sort by: updated Fix versions: 1', 'updated'), 'Fix versions: 1 sort by: updated desc')
  assert.equal(applySort('sort by: updated #Unresolved', 'created'), '#Unresolved sort by: created asc')
  assert.equal(applySort('sort by: updated some text', 'created'), 'some text sort by: created asc')
  assert.equal(applySort('a  "b  c" sort by: {Fix versions} desc x', 'created'), 'a  "b  c" x sort by: created asc')
})

test('a clause with several fields is one clause, read by its first field', () => {
  const query = '#Unresolved sort by: updated desc, {Fix versions} asc Stage: Develop'
  assert.deepEqual(parseSort(query), { column: 'updated', direction: 'desc' })
  assert.equal(applySort(query, 'updated'), '#Unresolved Stage: Develop sort by: updated asc')
})

test('the first of several clauses is the one YouTrack sorts by', () => {
  assert.deepEqual(parseSort('sort by: created desc sort by: updated asc'), { column: 'created', direction: 'desc' })
})

test('other spellings of the clause are read and replaced', () => {
  assert.deepEqual(parseSort('order by: updated desc'), { column: 'updated', direction: 'desc' })
  assert.equal(applySort('для: я сортировать: updated по убыв. Stage: Develop', 'updated'), 'для: я Stage: Develop sort by: updated asc')
  assert.deepEqual(parseSort('для: я сортировать: updated по возр.'), { column: 'updated', direction: 'asc' })
})

test('an unfinished clause takes nothing with it, and a word ending like one is not a clause', () => {
  assert.equal(parseSort('sort by: Stage: Develop'), null)
  assert.equal(applySort('sort by: Stage: Develop', 'created'), 'Stage: Develop sort by: created asc')
  assert.equal(parseSort('resort by: updated'), null)
  assert.equal(applySort('"sort by: updated"', 'created'), '"sort by: updated" sort by: created asc')
})

test('the shipped default query is read as one that works in every language', () => {
  assert.equal(effectiveQuery('for: me #Unresolved'), 'Assignee: me #Unresolved')
  assert.equal(effectiveQuery('for: me #Unresolved sort by: updated desc'), 'Assignee: me #Unresolved sort by: updated desc')
  for (const query of ['', 'for: me', 'for: me sort by: updated', 'for: me #Unresolved State: Open', 'для: я']) assert.equal(effectiveQuery(query), query)
})

test('State in the columns stands for the status fields of the server', () => {
  assert.equal(showsStatus(['Priority', 'state']), true)
  assert.equal(showsStatus(['Priority', 'Status']), false)
  assert.deepEqual(withStatus(['State', 'Priority', 'Updated'], ['Stage']), ['Stage', 'Priority', 'Updated'])
  assert.deepEqual(withStatus(['Priority', 'State', 'stage'], ['State', 'Stage']), ['Priority', 'State', 'Stage'])
  assert.deepEqual(withStatus(['Priority'], ['Stage']), ['Priority'])
})

test('a field name the clause could not hold bare is braced, so its column still toggles', () => {
  for (const name of ['Build#', 'Type:', 'Story"s', 'Desc', 'asc', 'Fix versions']) {
    const key = columnKey(name)
    const once = applySort('#Unresolved', key, name)
    assert.equal(once, `#Unresolved sort by: {${name}} asc`)
    assert.deepEqual(parseSort(once), { column: key, direction: 'asc' })
    assert.equal(applySort(once, key, name), `#Unresolved sort by: {${name}} desc`)
  }
})

test('a clause right after a bracket or comma is replaced, one inside braces is a name', () => {
  assert.equal(applySort('(for: me)sort by: created', 'updated'), '(for: me) sort by: updated asc')
  assert.equal(applySort('tag: {need to sort by: date}', 'updated'), 'tag: {need to sort by: date} sort by: updated asc')
})
