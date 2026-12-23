// The texts of the plugin in the language of Orca. The English text is the key, so a text without a
// translation shows in English. The panel and the worker each set the language when they start.
import de from './de.mjs'
import es from './es.mjs'
import fr from './fr.mjs'
import ja from './ja.mjs'
import ko from './ko.mjs'
import pt from './pt.mjs'
import ru from './ru.mjs'
import zh from './zh.mjs'

/** Language → English text → its translation; one that depends on a number has a form for each plural category. */
export const DICTIONARIES = { de, es, fr, ja, ko, pt, ru, zh }

/** Orca's language tag as it is, for dates, and the language the texts are in. */
let tag = 'en'
let language = 'en'

/** The language the texts are shown in for a BCP-47 tag; `zh` is Simplified Chinese only. */
export function languageOf(value) {
  try {
    const { language: found, script } = new Intl.Locale(value).maximize()
    return found in DICTIONARIES && script !== 'Hant' ? found : 'en'
  } catch {
    return 'en'
  }
}

/** Sets Orca's language, such as `ru-RU`; one that is not a language tag means English. */
export function setLocale(value) {
  try {
    tag = new Intl.Locale(value).toString()
  } catch {
    tag = 'en'
  }
  language = languageOf(tag)
}

export const locale = () => tag

/** Puts the values in place of `{name}` in one pass, so a value with braces stays as it is. */
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(values, name) ? String(values[name]) : whole))

/**
 * A text in Orca's language.
 * @param {string} text in English, with `{name}` for each value
 * @param {Record<string, string | number>} [values]
 * @returns {string}
 */
export const tr = (text, values = {}) => fill(DICTIONARIES[language]?.[text] ?? text, values)

/**
 * A text that depends on the number `n`; `many` is the key of its translations.
 * @param {number} n
 * @param {string} one the English text for 1
 * @param {string} many the English text for the other numbers
 * @param {Record<string, string | number>} [values]
 * @returns {string}
 */
export function trn(n, one, many, values = {}) {
  const forms = DICTIONARIES[language]?.[many]
  const text = forms ? (forms[new Intl.PluralRules(language).select(n)] ?? forms.other) : n === 1 ? one : many
  return fill(text, { n, ...values })
}
