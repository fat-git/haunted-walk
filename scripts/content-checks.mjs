/**
 * Tour-level content checks (FAT-245): text a schema can't see is wrong.
 *
 * - The same sentence in several stops is filler, not history. All nine Salem
 *   and Charleston stops once said "The documented history here is clear and
 *   well sourced"; that now fails the build.
 * - Two stops with the same street address are one place listed twice, or one
 *   stop borrowing another's address (Savannah's Sorrel-Weed House carried the
 *   Andrew Low House's).
 */

/**
 * Sentences shorter than this are left alone: a short line such as "We stay on
 * the public sidewalk." can fairly recur. Filler is longer.
 */
export const MIN_REPEATED_SENTENCE_WORDS = 8

/** Every visitor-facing text field of a stop, with its JSON path. */
function stopTexts(stop) {
  const texts = []
  const add = (path, value) => {
    if (typeof value === 'string' && value.trim() !== '') texts.push([path, value])
  }
  add('narration', stop.narration)
  add('extraStory.text', stop.extraStory?.text)
  add('lookFor', stop.lookFor)
  add('discuss', stop.discuss)
  add('challenge', stop.challenge)
  add('funFact.text', stop.funFact?.text)
  if (Array.isArray(stop.funFacts)) {
    stop.funFacts.forEach((fact, index) => add(`funFacts[${index}].text`, fact?.text))
  }
  add('quiz.explanation', stop.quiz?.explanation)
  if (Array.isArray(stop.quizzes)) {
    stop.quizzes.forEach((quiz, index) =>
      add(`quizzes[${index}].explanation`, quiz?.explanation),
    )
  }
  return texts
}

/** Lower-case, straight quotes, single spaces, no surrounding punctuation. */
export function normalizeSentence(sentence) {
  return sentence
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'([-]+|[\s"')\].,;:!?-]+$/g, '')
}

export function splitSentences(text) {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?]["'\u201D\u2019)]?)\s+(?=["'\u201C\u2018(]?[A-Z0-9])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

/**
 * Fails when one sentence (normalised) appears in two or more different stops.
 * Repeats inside a single stop are left to the content reviewer.
 */
export function findRepeatedSentences(tour) {
  const errors = []
  const stops = Array.isArray(tour?.stops) ? tour.stops : []
  const seen = new Map()

  stops.forEach((stop, index) => {
    if (!stop || typeof stop !== 'object') return
    for (const [field, text] of stopTexts(stop)) {
      for (const sentence of splitSentences(text)) {
        const key = normalizeSentence(sentence)
        if (key.split(' ').length < MIN_REPEATED_SENTENCE_WORDS) continue
        const where = seen.get(key) ?? { sentence, stops: new Map() }
        if (!where.stops.has(index))
          where.stops.set(index, `tour.stops[${index}].${field}`)
        seen.set(key, where)
      }
    }
  })

  for (const { sentence, stops: places } of seen.values()) {
    if (places.size < 2) continue
    const ids = [...places.keys()].map((index) => stops[index]?.id ?? `#${index}`)
    errors.push(
      `${[...places.values()][0]}: the sentence "${sentence}" is repeated in ${places.size} stops (${ids.join(', ')}). Each stop needs its own sourced text, not shared filler`,
    )
  }
  return errors
}

const ADDRESS_WORDS = new Map([
  ['st', 'street'],
  ['ave', 'avenue'],
  ['av', 'avenue'],
  ['rd', 'road'],
  ['blvd', 'boulevard'],
  ['dr', 'drive'],
  ['pl', 'place'],
  ['sq', 'square'],
  ['ln', 'lane'],
  ['ct', 'court'],
  ['n', 'north'],
  ['s', 'south'],
  ['e', 'east'],
  ['w', 'west'],
])

/** Case, punctuation and common abbreviations don't make two addresses different. */
export function normalizeAddress(address) {
  return address
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[.,#]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ADDRESS_WORDS.get(word) ?? word)
    .join(' ')
}

export function findDuplicateAddresses(tour) {
  const errors = []
  const stops = Array.isArray(tour?.stops) ? tour.stops : []
  const first = new Map()
  stops.forEach((stop, index) => {
    if (typeof stop?.address !== 'string' || stop.address.trim() === '') return
    const key = normalizeAddress(stop.address)
    if (first.has(key)) {
      const earlier = first.get(key)
      errors.push(
        `tour.stops[${index}].address: "${stop.address}" is also the address of "${stops[earlier].id}" (tour.stops[${earlier}]). One place listed twice, or a copied address? Confirm each address against its source`,
      )
    } else {
      first.set(key, index)
    }
  })
  return errors
}

export function validateTourContent(tour) {
  return [...findRepeatedSentences(tour), ...findDuplicateAddresses(tour)]
}
