import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DICTIONARIES, languageOf, locale, setLocale, tr, trn } from '../worker/i18n/index.mjs'

const ROOT = new URL('../', import.meta.url)
const QUOTED = String.raw`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"`
const textOf = (quoted) => quoted.slice(1, -1).replace(/\\(.)/g, '$1')

/** Every text the sources translate: a literal, or a constant of the same file holding one. Counted ones by their `many`. */
function used() {
  const texts = new Set()
  const counted = new Set()
  for (const dir of ['src', 'worker']) {
    for (const name of readdirSync(fileURLToPath(new URL(dir, ROOT)), { recursive: true }).map(String)) {
      if (!/\.(mjs|tsx?)$/.test(name) || name.startsWith('i18n')) continue
      const source = readFileSync(new URL(`${dir}/${name.replaceAll('\\', '/')}`, ROOT), 'utf8')
      for (const [call, quoted, constant] of source.matchAll(new RegExp(String.raw`\btr\(\s*(?:(${QUOTED})|([A-Z_]+)\)|[^)]*)`, 'g'))) {
        const held = quoted ?? new RegExp(String.raw`const ${constant} =\s*(${QUOTED})`).exec(source)?.[1]
        assert.ok(held, `${dir}/${name}: ${call} is not a text`)
        texts.add(textOf(held))
      }
      for (const [call, , many] of source.matchAll(new RegExp(String.raw`\btrn\([^'"]*,\s*(${QUOTED})\s*,\s*(${QUOTED})|\btrn\(`, 'g'))) {
        assert.ok(many, `${dir}/${name}: ${call} is not two texts`)
        counted.add(textOf(many))
      }
    }
  }
  return { texts, counted }
}
const { texts, counted } = used()
const holes = (text) => [...text.matchAll(/\{+\w+\}+/g)].map(String).sort()
test.afterEach(() => setLocale('en'))

test('the sources translate their texts', () => {
  assert.ok(texts.size > 250 && counted.size > 1, `${texts.size} texts, ${counted.size} counted`)
})

for (const [language, dictionary] of Object.entries(DICTIONARIES)) {
  test(`${language} has every text, with the same values in it`, () => {
    assert.deepEqual([...texts, ...counted].filter((text) => !(text in dictionary)), [], 'not translated')
    assert.deepEqual(Object.keys(dictionary).filter((text) => !texts.has(text) && !counted.has(text)), [], 'no longer used')
    for (const text of texts) {
      assert.ok(typeof dictionary[text] === 'string' && dictionary[text].trim(), text)
      assert.deepEqual(holes(dictionary[text]), holes(text), text)
    }
    const plural = new Intl.PluralRules(language)
    const categories = new Set(Array.from({ length: 201 }, (_, n) => plural.select(n)))
    for (const text of counted) {
      for (const category of categories) assert.ok(dictionary[text][category], `${text}: ${category}`)
      for (const form of Object.values(dictionary[text])) assert.deepEqual(holes(form), holes(text), text)
    }
  })
}

test('fields of one screen keep different names: an open list is known by its name', () => {
  for (const [language, dictionary] of Object.entries(DICTIONARIES)) {
    const names = ['Run in', 'Project', 'Workspace', 'Agent', 'Create from', 'Template', 'Field to set when done'].map((text) => dictionary[text])
    assert.equal(new Set(names).size, names.length, `${language}: ${names}`)
  }
})

test("Orca's language picks the dictionary; others and Traditional Chinese read English", () => {
  const picked = ['ru', 'ru-RU', 'pt-BR', 'zh', 'zh-CN', 'zh-Hans', 'de-AT', 'zh-TW', 'zh-Hant', 'tr', 'en-GB', '', 'not a tag', undefined, 5]
  assert.deepEqual(picked.map(languageOf), ['ru', 'ru', 'pt', 'zh', 'zh', 'zh', 'de', 'en', 'en', 'en', 'en', 'en', 'en', 'en', 'en'])
  setLocale('ru-RU')
  assert.equal(locale(), 'ru-RU')
  setLocale('not a tag')
  assert.equal(locale(), 'en')
})

test('values are put in as they are, and a text without a translation stays in English', () => {
  assert.equal(tr('Remove tag {tag}', { tag: '{tag} $& {x}' }), 'Remove tag {tag} $& {x}')
  assert.equal(tr('Use {{id}} here', { other: 1 }), 'Use {{id}} here')
  setLocale('ru')
  assert.equal(tr('A text nobody translated: {name}', { name: 'x' }), 'A text nobody translated: x')
  assert.deepEqual([1, 21].map((n) => trn(n, '{n} thing', '{n} things')), ['1 thing', '21 things'])
})
