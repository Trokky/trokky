/**
 * The collapsed header of an object item in an array: what ArrayItemRow passes as
 * `_arrayItemPreview` and how ObjectField turns it into a title and a thumbnail.
 */
import { describe, it, expect } from 'vitest'
import { render, fireEvent } from '@testing-library/react'

import { ObjectFieldComponent } from '../fields/definitions/ObjectField/component'

const studioContext = {
  mediaUrlGenerator: { getMediaUrl: (ref: string, variant?: string) => `/media/${ref}/variants/${variant}` },
}

function header(definition: Record<string, unknown>, preview: Record<string, unknown>, value: Record<string, unknown> = {}) {
  return render(
    <ObjectFieldComponent
      fieldId="slides.0"
      onChange={() => {}}
      hasError={false}
      isDisabled={false}
      value={value}
      studioContext={studioContext as any}
      documentContext={{ nestingLevel: 1 } as any}
      isArrayItem
      definition={{ type: 'object', fields: { alt: { type: 'string' } }, ...definition, _arrayItemPreview: preview } as any}
    />,
  )
}

describe('array item header', () => {
  it('shows the preview title, the subtitle and a thumbnail from the media ref', () => {
    const { container } = header({}, { title: 'Our network', subtitle: 'Image', mediaRef: 'm1', fallbackTitle: 'Item 1' })
    expect(container.textContent).toContain('Our network')
    expect(container.textContent).toContain('Image')
    expect(container.textContent).not.toContain('Item 1')
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/media/m1/variants/thumbnail')
  })

  it('falls back to the numbered label when nothing else names the item', () => {
    const { container } = header({}, { fallbackTitle: 'Item 2' })
    expect(container.textContent).toContain('Item 2')
    expect(container.querySelector('img')).toBeNull()
  })

  it('keeps the item definition title ahead of the numbered label', () => {
    const { container } = header({ title: 'Team member' }, { fallbackTitle: 'Item 1' })
    expect(container.textContent).toContain('Team member')
    expect(container.textContent).not.toContain('Item 1')
  })

  it('keeps a titleTemplate ahead of the numbered label', () => {
    const { container } = header(
      { title: 'Team member', options: { titleTemplate: '{alt}' } },
      { fallbackTitle: 'Item 1' },
      { alt: 'Ada Lovelace' },
    )
    expect(container.textContent).toContain('Ada Lovelace')
    expect(container.textContent).not.toContain('Item 1')
  })

  it('shows the thumbnail again for a new image after one failed to load', () => {
    const { container, rerender } = header({}, { title: 'A', mediaRef: 'broken' })
    fireEvent.error(container.querySelector('img')!)
    expect((container.querySelector('img') as HTMLImageElement).style.display).toBe('none')
    rerender(
      <ObjectFieldComponent
        fieldId="slides.0"
        onChange={() => {}}
        hasError={false}
        isDisabled={false}
        value={{}}
        studioContext={studioContext as any}
        documentContext={{ nestingLevel: 1 } as any}
        isArrayItem
        definition={{ type: 'object', fields: { alt: { type: 'string' } }, _arrayItemPreview: { title: 'A', mediaRef: 'ok' } } as any}
      />,
    )
    const img = container.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe('/media/ok/variants/thumbnail')
    expect(img.style.display).not.toBe('none')
  })
})
