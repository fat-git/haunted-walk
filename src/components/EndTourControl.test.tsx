/**
 * FAT-210: the in-tour "End tour" control.
 *
 * The control holds no state, so these tests do not need a DOM: the markup
 * is checked with react-dom/server (as the other component tests do), and
 * the click handlers are taken from the returned element tree and called
 * directly. That covers the two-tap contract: the first tap only asks for
 * confirmation, and only the confirm button ends the tour.
 */
import { describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EndTourControl, END_TOUR_PROMPT, CHANGE_CITY_PROMPT } from './EndTourControl'

type Props = Parameters<typeof EndTourControl>[0]

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    confirming: null,
    onRequestEnd: vi.fn(),
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    ...overrides,
  }
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) {
    return textOf((node.props as { children?: ReactNode }).children)
  }
  return ''
}

/** Find every <button> in the element tree and key it by its label. */
function buttons(node: ReactNode): Map<string, () => void> {
  const found = new Map<string, () => void>()
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (!isValidElement(n)) return
    const el = n as ReactElement<{ children?: ReactNode; onClick?: () => void }>
    if (el.type === 'button') {
      found.set(textOf(el.props.children).trim(), el.props.onClick as () => void)
    }
    walk(el.props.children)
  }
  walk(node)
  return found
}

describe('EndTourControl (FAT-210)', () => {
  it('renders a single "End tour" button before confirmation', () => {
    const html = renderToStaticMarkup(<EndTourControl {...makeProps()} />)
    expect(html).toContain('End tour')
    expect(html).toContain('type="button"')
    expect(html).not.toContain(END_TOUR_PROMPT)
    expect(html).not.toContain('alertdialog')
  })

  it('first tap only asks for confirmation; it does not end the tour', () => {
    const props = makeProps()
    const tree = EndTourControl(props)
    const btns = buttons(tree)
    expect([...btns.keys()]).toEqual(['End tour'])

    btns.get('End tour')!()
    expect(props.onRequestEnd).toHaveBeenCalledTimes(1)
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it('shows an accessible confirmation prompt with cancel and confirm', () => {
    const html = renderToStaticMarkup(
      <EndTourControl {...makeProps({ confirming: 'end' })} />,
    )
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain('aria-labelledby="end-tour-prompt"')
    expect(html).toContain('id="end-tour-prompt"')
    expect(html).toContain('End this tour and go back to the city list?')
    expect(html).toContain('Keep walking')
    expect(html).toContain('Yes, end tour')
  })

  it('confirm (second tap) ends the tour', () => {
    const props = makeProps({ confirming: 'end' })
    const btns = buttons(EndTourControl(props))

    btns.get('Yes, end tour')!()
    expect(props.onConfirm).toHaveBeenCalledTimes(1)
    expect(props.onCancel).not.toHaveBeenCalled()
  })

  it('"Keep walking" cancels without ending the tour', () => {
    const props = makeProps({ confirming: 'end' })
    const btns = buttons(EndTourControl(props))

    btns.get('Keep walking')!()
    expect(props.onCancel).toHaveBeenCalledTimes(1)
    expect(props.onConfirm).not.toHaveBeenCalled()
  })
})

describe('EndTourControl "Change city" (FAT-293)', () => {
  it('shows "Change city" next to "End tour" when the app offers it', () => {
    const props = makeProps({ onRequestChangeCity: vi.fn() })
    const btns = buttons(EndTourControl(props))
    expect([...btns.keys()]).toEqual(['End tour', 'Change city'])

    btns.get('Change city')!()
    expect(props.onRequestChangeCity).toHaveBeenCalledTimes(1)
    expect(props.onRequestEnd).not.toHaveBeenCalled()
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it('asks the same confirmation, worded for changing city', () => {
    const html = renderToStaticMarkup(
      <EndTourControl {...makeProps({ confirming: 'change-city' })} />,
    )
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain(CHANGE_CITY_PROMPT)
    expect(html).not.toContain(END_TOUR_PROMPT)
    expect(html).toContain('Keep walking')
    expect(html).toContain('Yes, change city')
  })

  it('confirm ends the tour; "Keep walking" does not', () => {
    const props = makeProps({ confirming: 'change-city' })
    const btns = buttons(EndTourControl(props))
    btns.get('Keep walking')!()
    expect(props.onConfirm).not.toHaveBeenCalled()
    btns.get('Yes, change city')!()
    expect(props.onConfirm).toHaveBeenCalledTimes(1)
  })
})
