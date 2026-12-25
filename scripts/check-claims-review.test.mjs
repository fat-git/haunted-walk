import { describe, expect, it } from 'vitest'
import { checkClaimsTable } from './check-claims-review.mjs'

function body(rows, author = 'Salem Writer') {
  return [
    '## What changed',
    'Rebuilt Salem.',
    '',
    '## Claims check',
    '',
    `Author: ${author}`,
    '',
    '| Stop | Claim | Source | Checked by | Result |',
    '| ---- | ----- | ------ | ---------- | ------ |',
    ...rows,
    '',
    '## Checks',
    '- [x] CI is green',
  ].join('\n')
}

const good =
  '| witch-house | Jonathan Corwin lived here in 1692 | https://example.org/witch-house | Site Critic | supported |'

describe('checkClaimsTable', () => {
  it('passes a complete table checked by someone else', () => {
    expect(checkClaimsTable(body([good, good.replace('supported', 'cut')]))).toEqual([])
  })

  it('fails without the section', () => {
    expect(checkClaimsTable('## What changed\nStuff')[0]).toContain(
      'no "## Claims check"',
    )
  })

  it('fails when the author checked their own claim', () => {
    const errors = checkClaimsTable(body([good.replace('Site Critic', 'salem writer')]))
    expect(errors[0]).toContain('who is the author')
  })

  it('fails when the GitHub PR author checked it', () => {
    const errors = checkClaimsTable(body([good.replace('Site Critic', '@octo')]), {
      prAuthor: 'octo',
    })
    expect(errors[0]).toContain('who is the author')
  })

  it('fails missing reviewer, source, or a pending result', () => {
    const errors = checkClaimsTable(
      body([
        '| a | Claim one | https://example.org | | supported |',
        '| b | Claim two | the city website | Site Critic | supported |',
        '| c | Claim three | https://example.org | Site Critic | pending |',
      ]),
    )
    expect(errors).toHaveLength(3)
    expect(errors[0]).toContain('"Checked by" is empty')
    expect(errors[1]).toContain('source must be the URL')
    expect(errors[2]).toContain('result is "pending"')
  })

  it('fails the untouched template (placeholders and comments)', () => {
    const template = [
      '## Claims check',
      '<!-- fill this in -->',
      'Author: <who wrote it>',
      '| Stop | Claim | Source | Checked by | Result |',
      '| ---- | ----- | ------ | ---------- | ------ |',
      '| <stop-id> | <claim> | <https://...> | <reviewer> | <supported / cut> |',
    ].join('\n')
    const errors = checkClaimsTable(template)
    expect(errors.some((error) => error.includes('"Author:"'))).toBe(true)
    expect(errors.some((error) => error.includes('no claims'))).toBe(true)
  })
})
