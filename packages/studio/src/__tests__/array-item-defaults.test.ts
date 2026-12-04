import { describe, it, expect } from 'vitest'
import { getDefaultItemValue } from '../fields/definitions/ArrayField/defaultItemValue'
import { getItemPreview } from '../fields/definitions/ArrayField/itemPreview'

describe('getDefaultItemValue', () => {
  it('should prefer an explicit default over the type default', () => {
    expect(getDefaultItemValue({ type: 'string', default: 'hello' })).toBe('hello')
    expect(getDefaultItemValue({ type: 'number', default: 0 })).toBe(0)
  })

  it('should give each primitive type its empty value', () => {
    expect(getDefaultItemValue({ type: 'string' })).toBe('')
    expect(getDefaultItemValue({ type: 'number' })).toBe(0)
    expect(getDefaultItemValue({ type: 'boolean' })).toBe(false)
    expect(getDefaultItemValue({ type: 'array' })).toEqual([])
  })

  it('should give a date the current time as an ISO string', () => {
    const value = getDefaultItemValue({ type: 'date' })
    expect(typeof value).toBe('string')
    expect(Number.isNaN(Date.parse(value))).toBe(false)
  })

  it('should stamp an object item with its _type and nested defaults', () => {
    expect(
      getDefaultItemValue({
        type: 'object',
        name: 'linkBlock',
        fields: { label: { default: 'Read more' }, href: {} },
      })
    ).toEqual({ _type: 'linkBlock', label: 'Read more' })
  })

  it('should give reference and media items the empty shape their field expects', () => {
    expect(getDefaultItemValue({ type: 'reference' })).toEqual({ _type: 'reference' })
    expect(getDefaultItemValue({ type: 'media' })).toEqual({ _type: 'media' })
    expect(getDefaultItemValue({ type: 'image' })).toEqual({ _type: 'media' })
  })

  it('should fall back to an empty object rather than null', () => {
    expect(getDefaultItemValue({ type: 'mystery' })).toEqual({})
    expect(getDefaultItemValue(undefined)).toEqual({})
  })
})

describe('getItemPreview', () => {
  it('should return nothing for a non-object item', () => {
    expect(getItemPreview('a string', { type: 'string' })).toEqual({})
    expect(getItemPreview(null, { type: 'object' })).toEqual({})
  })

  it('should use the explicit preview config when the field is present', () => {
    expect(
      getItemPreview(
        { heading: 'Budget', note: '2026' },
        { type: 'object', preview: { title: 'heading', subtitle: 'note' } }
      )
    ).toEqual({ title: 'Budget', subtitle: '2026' })
  })

  it('should fall back to auto-detection when the configured title field is empty', () => {
    expect(
      getItemPreview(
        { name: 'Ada' },
        { type: 'object', preview: { title: 'heading' } }
      )
    ).toEqual({ title: 'Ada' })
  })

  it('should try title, name, label and heading in that order', () => {
    expect(getItemPreview({ label: 'L', heading: 'H' }, { type: 'object' })).toEqual({ title: 'L' })
    expect(getItemPreview({ title: 'T', name: 'N' }, { type: 'object' })).toEqual({ title: 'T' })
  })

  it('should return nothing when nothing looks like a title', () => {
    expect(getItemPreview({ slug: 'x' }, { type: 'object' })).toEqual({})
  })
})

describe('getItemPreview for media slides', () => {
  const media = (ref: string) => ({ _type: 'media', asset: { _ref: ref, _type: 'mediaAsset' } })
  const slideDef = {
    type: 'object',
    fields: {
      kind: { type: 'string', options: { list: [{ title: 'Image', value: 'image' }, { title: 'Video', value: 'video' }] } },
      image: { type: 'media' },
      video: { type: 'video' },
      poster: { type: 'media' },
      alt: { type: 'string' },
      content: { type: 'object', fields: { title: { type: 'string' } } },
    },
  }

  it('should show the first image held as the thumbnail, skipping empty and non-image fields', () => {
    expect(getItemPreview({ kind: 'video', image: null, video: media('vid'), poster: media('cover') }, slideDef))
      .toEqual({ subtitle: 'Video', mediaRef: 'cover' })
  })

  it('should take the title from a nested object when the item has none', () => {
    expect(getItemPreview({ kind: 'image', image: media('img'), content: { title: 'Our network' } }, slideDef))
      .toEqual({ title: 'Our network', subtitle: 'Image', mediaRef: 'img' })
  })

  it('should show a choice by its option title, and a raw value when it is not in the list', () => {
    expect(getItemPreview({ kind: 'audio' }, slideDef)).toEqual({ subtitle: 'audio' })
  })

  it('should follow dotted paths and fall back along a list of paths in the preview config', () => {
    const def = { ...slideDef, preview: { title: ['content.title', 'alt'], subtitle: 'alt', media: ['poster', 'image'] } }
    expect(getItemPreview({ alt: 'Farmers', content: { title: '' }, image: media('img') }, def))
      .toEqual({ title: 'Farmers', mediaRef: 'img' })
  })

  it('should accept a plain string asset id as media', () => {
    expect(getItemPreview({ image: 'media-1' }, slideDef)).toEqual({ mediaRef: 'media-1' })
  })

  it('should read nested fields declared in array form', () => {
    const def = { type: 'object', fields: [{ name: 'kind', type: 'string', options: { list: ['a', 'b'] } }, { name: 'photo', type: 'image' }] }
    expect(getItemPreview({ kind: 'a', photo: media('p') }, def)).toEqual({ subtitle: 'a', mediaRef: 'p' })
  })

  it('should resolve a dotted path that holds a value, and show a choice reached by path by its option title', () => {
    const def = { ...slideDef, preview: { title: 'content.title', subtitle: 'kind' } }
    expect(getItemPreview({ kind: 'video', content: { title: 'Launch' } }, def))
      .toEqual({ title: 'Launch', subtitle: 'Video' })
  })

  it('should not auto-detect a subtitle or media the preview config names but leaves empty', () => {
    const def = { ...slideDef, preview: { subtitle: 'alt', media: 'poster' } }
    expect(getItemPreview({ kind: 'image', image: media('img') }, def)).toEqual({})
  })

  it('should ignore preview config paths that are not strings', () => {
    const def = { ...slideDef, preview: { title: { en: 'title' }, media: 0 } } as unknown as typeof slideDef
    expect(() => getItemPreview({ kind: 'image', image: media('img') }, def)).not.toThrow()
    expect(getItemPreview({ kind: 'image', image: media('img') }, def)).toEqual({ subtitle: 'Image', mediaRef: 'img' })
  })

  it('should return nothing for an array item value', () => {
    expect(getItemPreview([{ title: 'x' }], slideDef)).toEqual({})
  })

  it('should not render an object (a localized title or option title) as text', () => {
    const def = { type: 'object', fields: { kind: { type: 'string', options: { list: [{ title: { en: 'Image' }, value: 'image' }] } } } }
    expect(getItemPreview({ title: { en: 'Hello' }, kind: 'image' }, def)).toEqual({ subtitle: 'image' })
  })

  it('should let the item definition title or titleTemplate win over a nested title', () => {
    const item = { content: { title: 'Nested' } }
    expect(getItemPreview(item, { ...slideDef, title: 'Slide' })).toEqual({})
    expect(getItemPreview(item, { ...slideDef, options: { titleTemplate: '{alt}' } })).toEqual({})
    expect(getItemPreview({ ...item, title: 'Own' }, { ...slideDef, title: 'Slide' })).toEqual({ title: 'Own' })
  })

  it('should prefer a field declared as an image over a plain media field declared before it', () => {
    const def = { type: 'object', fields: { attachment: { type: 'media' }, photo: { type: 'media', options: { accept: 'image/*' } } } }
    expect(getItemPreview({ attachment: media('pdf'), photo: media('jpg') }, def)).toEqual({ mediaRef: 'jpg' })
    expect(getItemPreview({ attachment: media('pdf') }, def)).toEqual({ mediaRef: 'pdf' })
  })
})
