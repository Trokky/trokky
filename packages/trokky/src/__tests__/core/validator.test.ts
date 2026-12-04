/**
 * Unit tests for DocumentValidator null / empty handling.
 *
 * The Studio sends null for cleared fields and '' for slugs it has not
 * generated yet; the validator must accept those for optional fields while
 * still rejecting them for required ones.
 */

import { describe, it, expect } from 'vitest'
import { DocumentValidator } from '../../core/validation/validator.js'
import { SchemaRegistry } from '../../core/schema/registry.js'
import type { ContentSchema, ValidationResult } from '../../core/types/index.js'

const schemas: ContentSchema[] = [
  {
    name: 'articles',
    type: 'document',
    title: 'Articles',
    fields: {
      title: { type: 'string', required: true },
      subtitle: { type: 'string' },
      views: { type: 'number' },
      featured: { type: 'boolean' },
      tags: { type: 'array', of: { type: 'string' } },
      author: { type: 'reference', to: 'authors' },
      seo: {
        type: 'object',
        fields: {
          metaTitle: { type: 'string' }
        }
      },
      slug: { type: 'slug', source: 'title' }
    }
  },
  {
    name: 'pages',
    type: 'document',
    title: 'Pages',
    fields: {
      title: { type: 'string', required: true },
      slug: { type: 'slug', required: true, source: 'title' }
    }
  },
  {
    name: 'strict',
    type: 'document',
    title: 'Strict',
    fields: {
      count: { type: 'number', required: true },
      owner: { type: 'reference', required: true, to: 'authors' },
      note: { type: 'string' }
    }
  },
  {
    name: 'flags',
    type: 'document',
    title: 'Flags',
    fields: {
      enabled: { type: 'boolean', required: true },
      labels: { type: 'array', required: true, of: { type: 'string' } }
    }
  },
  {
    name: 'banners',
    type: 'document',
    title: 'Banners',
    fields: {
      source: { type: 'string', required: true },
      url: {
        type: 'string',
        required: true,
        conditional: { field: 'source', value: 'link', operator: 'equals' }
      },
      slides: {
        type: 'array',
        of: {
          type: 'object',
          fields: {
            kind: { type: 'string', required: true },
            image: {
              type: 'media',
              required: true,
              conditional: { field: 'kind', value: 'image', operator: 'equals' }
            },
            video: {
              type: 'video',
              required: true,
              conditional: { field: 'kind', value: 'video', operator: 'equals' }
            },
            caption: {
              type: 'string',
              required: true,
              conditional: {
                logic: 'or',
                conditions: [
                  { field: 'kind', value: 'video' },
                  { field: 'credit', operator: 'exists' }
                ]
              }
            },
            credit: { type: 'string' }
          }
        }
      }
    }
  }
]

function createValidator(): DocumentValidator {
  return new DocumentValidator(new SchemaRegistry(schemas))
}

function validatorFor(fields: ContentSchema['fields']): DocumentValidator {
  return new DocumentValidator(new SchemaRegistry([{ name: 'items', type: 'document', title: 'Items', fields }]))
}

function fieldErrors(result: ValidationResult, field: string): string[] {
  return result.errors.filter(error => error.field === field).map(error => error.message)
}

describe('DocumentValidator', () => {
  const validator = createValidator()

  it('should accept a null reference field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', author: null })

    expect(result.valid).toBe(true)
    expect(fieldErrors(result, 'author')).toEqual([])
  })

  it('should accept a null number field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', views: null })

    expect(result.valid).toBe(true)
  })

  it('should accept a null optional object field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', seo: null })

    expect(result.valid).toBe(true)
  })

  it('should accept a null optional string field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', subtitle: null })

    expect(result.valid).toBe(true)
  })

  it('should reject a null required string field', () => {
    const result = validator.validateDocument('articles', { title: null })

    expect(result.valid).toBe(false)
    expect(fieldErrors(result, 'title').length).toBeGreaterThan(0)
  })

  it('should accept an empty optional slug field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', slug: '' })

    expect(result.valid).toBe(true)
  })

  it('should reject an empty required slug field', () => {
    const result = validator.validateDocument('pages', { title: 'Page', slug: '' })

    expect(result.valid).toBe(false)
    expect(fieldErrors(result, 'slug')).toContain('Slug cannot be empty')
  })

  it('should accept a null optional boolean field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', featured: null })

    expect(result.valid).toBe(true)
  })

  it('should accept a null optional array field', () => {
    const result = validator.validateDocument('articles', { title: 'Post', tags: null })

    expect(result.valid).toBe(true)
  })

  it('should reject a null required boolean field', () => {
    const result = validator.validateDocument('flags', { enabled: null, labels: [] })

    expect(result.valid).toBe(false)
    expect(fieldErrors(result, 'enabled').length).toBeGreaterThan(0)
  })

  it('should reject a null required array field', () => {
    const result = validator.validateDocument('flags', { enabled: true, labels: null })

    expect(result.valid).toBe(false)
    expect(fieldErrors(result, 'labels').length).toBeGreaterThan(0)
  })

  it('should accept a null optional property inside an object field', () => {
    const result = validator.validateDocument('articles', {
      title: 'Post',
      seo: { metaTitle: null }
    })

    expect(result.valid).toBe(true)
  })

  it('should still accept populated values for the relaxed fields', () => {
    const result = validator.validateDocument('articles', {
      title: 'Post',
      subtitle: 'Sub',
      views: 42,
      featured: true,
      tags: ['news'],
      author: { _ref: 'author-1' },
      seo: { metaTitle: 'Meta' },
      slug: 'post'
    })

    expect(result.valid).toBe(true)
  })

  describe('required fields reject null', () => {
    it('rejects null for a required number but accepts it for an optional one', () => {
      const strict = validator.validateDocument('strict', {
        count: null,
        owner: { _ref: 'author-1', _type: 'reference' }
      })
      expect(strict.valid).toBe(false)
      expect(fieldErrors(strict, 'count').length).toBeGreaterThan(0)

      const optional = validator.validateDocument('articles', { title: 'Post', views: null })
      expect(optional.valid).toBe(true)
    })

    it('rejects null for a required reference but accepts it for an optional one', () => {
      const strict = validator.validateDocument('strict', { count: 1, owner: null })
      expect(strict.valid).toBe(false)
      expect(fieldErrors(strict, 'owner').length).toBeGreaterThan(0)

      const optional = validator.validateDocument('articles', { title: 'Post', author: null })
      expect(optional.valid).toBe(true)
    })

    it('accepts real values for the required number and reference', () => {
      const result = validator.validateDocument('strict', {
        count: 0,
        owner: { _ref: 'author-1', _type: 'reference' }
      })
      expect(result.valid).toBe(true)
    })
  })

  describe('required fields hidden by a conditional rule', () => {
    const media = { _type: 'media', asset: { _ref: 'media-1', _type: 'mediaAsset' } }

    it('does not require a top-level field while its condition hides it', () => {
      const result = validator.validateDocument('banners', { source: 'upload', url: null })
      expect(result.valid).toBe(true)
    })

    it('requires a top-level field while its condition shows it', () => {
      const result = validator.validateDocument('banners', { source: 'link' })
      expect(result.valid).toBe(false)
      expect(fieldErrors(result, 'url')).toEqual(['Required'])
    })

    it('evaluates the condition against the sibling values inside each array item', () => {
      const result = validator.validateDocument('banners', {
        source: 'upload',
        slides: [
          { kind: 'image', image: media, video: null },
          { kind: 'video', image: null }
        ]
      })
      expect(result.valid).toBe(false)
      expect(result.errors.map(error => error.field).sort()).toEqual(['slides.1.caption', 'slides.1.video'])
    })

    it('accepts items whose visible required fields are all filled in', () => {
      const result = validator.validateDocument('banners', {
        source: 'upload',
        slides: [
          { kind: 'image', image: media },
          { kind: 'video', video: media, caption: 'Launch' }
        ]
      })
      expect(result.valid).toBe(true)
    })

    it('combines several conditions with the declared logic', () => {
      const shown = validator.validateDocument('banners', {
        source: 'upload',
        slides: [{ kind: 'image', image: media, credit: 'Photo: Studio' }]
      })
      expect(fieldErrors(shown, 'slides.0.caption')).toEqual(['Required'])

      const hidden = validator.validateDocument('banners', {
        source: 'upload',
        slides: [{ kind: 'image', image: media, credit: '' }]
      })
      expect(hidden.valid).toBe(true)
    })

    it('ignores a value kept in a hidden field, as the Studio does', () => {
      const result = validator.validateDocument('banners', {
        source: 'upload',
        slides: [{ kind: 'video', video: media, caption: 'Launch', image: 42 }]
      })
      expect(result.valid).toBe(true)
    })

    it('checks the shape of a value in a visible conditional field', () => {
      const result = validator.validateDocument('banners', {
        source: 'upload',
        slides: [{ kind: 'image', image: 42 }]
      })
      expect(result.valid).toBe(false)
      expect(result.errors.map(error => error.field)).toEqual(['slides.0.image'])
    })

    it('rejects an explicit null in a visible required conditional field', () => {
      const result = validator.validateDocument('banners', {
        source: 'upload',
        slides: [{ kind: 'image', image: null }]
      })
      expect(fieldErrors(result, 'slides.0.image').length).toBeGreaterThan(0)
    })

    it('accepts an empty hidden slug, which the Studio sends before generating one', () => {
      const conditional = { field: 'kind', value: 'page' }
      const result = validatorFor({ kind: { type: 'string' }, slug: { type: 'slug', required: true, conditional } })
        .validateDocument('items', { kind: 'link', slug: '' })
      expect(result.valid).toBe(true)
    })

    it('skips the check entirely when missing required fields are allowed', () => {
      const result = validator.validateDocument('banners', { source: 'link' }, { allowMissingRequired: true })
      expect(result.valid).toBe(true)
    })
  })

  describe('conditional visibility matches the Studio', () => {
    // The rule shows `target` when it holds; `target` is required, so a document without it is
    // valid exactly when the Studio hides the field.
    function shown(conditional: Record<string, unknown>, values: Record<string, unknown>, extra: Record<string, unknown> = {}): boolean {
      const result = validatorFor({
        a: { type: 'string' },
        n: { type: 'number' },
        tags: { type: 'array', of: { type: 'string' } },
        target: { type: 'string', required: true, conditional, ...extra }
      } as ContentSchema['fields']).validateDocument('items', values)
      return !result.valid
    }

    it.each([
      ['equals', { field: 'a', operator: 'equals', value: 'x' }, { a: 'x' }, { a: 'y' }],
      ['notEquals', { field: 'a', operator: 'notEquals', value: 'x' }, { a: 'y' }, { a: 'x' }],
      ['contains (string)', { field: 'a', operator: 'contains', value: 'el' }, { a: 'hello' }, { a: 'hi' }],
      ['contains (array)', { field: 'tags', operator: 'contains', value: 'news' }, { tags: ['news'] }, { tags: ['blog'] }],
      ['notContains', { field: 'a', operator: 'notContains', value: 'el' }, { a: 'hi' }, { a: 'hello' }],
      ['exists', { field: 'a', operator: 'exists' }, { a: 'x' }, { a: '' }],
      ['notExists', { field: 'a', operator: 'notExists' }, { a: null }, { a: 'x' }],
      ['greaterThan', { field: 'n', operator: 'greaterThan', value: 2 }, { n: 3 }, { n: 2 }],
      ['lessThan', { field: 'n', operator: 'lessThan', value: 2 }, { n: 1 }, { n: 2 }]
    ])('%s shows and hides the field', (_name, rule, showing, hiding) => {
      expect(shown(rule, showing)).toBe(true)
      expect(shown(rule, hiding)).toBe(false)
    })

    it('treats notContains on a non-string, non-array value as shown', () => {
      expect(shown({ field: 'n', operator: 'notContains', value: 1 }, { n: 5 })).toBe(true)
    })

    it('hides the field for an unknown operator', () => {
      expect(shown({ field: 'a', operator: 'matches', value: 'x' }, { a: 'x' })).toBe(false)
    })

    it('defaults a missing single-condition operator to equals, but not a null one', () => {
      expect(shown({ field: 'a', value: 'x' }, { a: 'x' })).toBe(true)
      expect(shown({ field: 'a', value: 'x' }, { a: 'y' })).toBe(false)
      expect(shown({ field: 'a', value: 'x', operator: null }, { a: 'x' })).toBe(false)
    })

    it('defaults any falsy operator inside conditions to equals', () => {
      expect(shown({ conditions: [{ field: 'a', value: 'x', operator: '' }] }, { a: 'x' })).toBe(true)
    })

    it('combines conditions with and when logic is missing', () => {
      const conditions = [{ field: 'a', value: 'x' }, { field: 'n', value: 1 }]
      expect(shown({ conditions }, { a: 'x', n: 1 })).toBe(true)
      expect(shown({ conditions }, { a: 'x', n: 2 })).toBe(false)
      expect(shown({ conditions, logic: 'or' }, { a: 'x', n: 2 })).toBe(true)
    })

    it('lets a boolean hidden win over the conditional rule', () => {
      expect(shown({ field: 'a', value: 'x' }, { a: 'y' }, { hidden: false })).toBe(true)
      expect(shown({ field: 'a', value: 'x' }, { a: 'x' }, { hidden: true })).toBe(false)
    })

    it('ignores a hidden function, which never reaches the Studio', () => {
      expect(shown({ field: 'a', value: 'x' }, { a: 'x' }, { hidden: () => true })).toBe(true)
    })

    it('reads undeclared sibling keys such as _type', () => {
      const result = validatorFor({
        items: {
          type: 'array',
          of: {
            type: 'object',
            fields: {
              video: { type: 'string', required: true, conditional: { field: '_type', value: 'videoSlide' } },
              image: { type: 'string', required: true, conditional: { field: '_type', operator: 'notEquals', value: 'videoSlide' } }
            }
          }
        }
      } as ContentSchema['fields']).validateDocument('items', { items: [{ _type: 'videoSlide', video: 'v.mp4' }] })
      expect(result.valid).toBe(true)
    })

    it('keeps the rule on nested fields declared in array form', () => {
      const validator = validatorFor({
        box: {
          type: 'object',
          fields: [
            { name: 'kind', type: 'string', title: 'Kind' },
            { name: 'video', type: 'string', title: 'Video', required: true, conditional: { field: 'kind', value: 'video' } }
          ]
        }
      } as ContentSchema['fields'])
      expect(validator.validateDocument('items', { box: { kind: 'image', video: null } }).valid).toBe(true)
      expect(validator.validateDocument('items', { box: { kind: 'video', video: null } }).valid).toBe(false)
    })
  })
})
