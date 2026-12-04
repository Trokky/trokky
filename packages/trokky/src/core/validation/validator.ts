import { z } from 'zod'
import { SchemaRegistry } from '../schema/registry.js'
import { FieldDefinition, ValidationResult, ValidationErrorDetail } from '../types/index.js'

export class DocumentValidator {
  constructor(private schemaRegistry: SchemaRegistry) {}

  /**
   * @param options.allowMissingRequired Accept a document that leaves required fields empty.
   *   Only for documents the system creates for an editor to fill in, such as an auto-created
   *   singleton; everything an API client sends is checked in full.
   */
  public validateDocument(
    collection: string,
    data: unknown,
    options: { allowMissingRequired?: boolean } = {}
  ): ValidationResult {
    const schema = this.schemaRegistry.getSchema(collection)
    if (!schema) {
      return {
        valid: false,
        errors: [{
          field: '_collection',
          message: `Schema not found for collection: ${collection}`,
          code: 'SCHEMA_NOT_FOUND'
        }]
      }
    }

    try {
      const zodSchema = this.buildZodSchema(schema.fields, options.allowMissingRequired === true)
      zodSchema.parse(data)
      
      return {
        valid: true,
        errors: []
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        return {
          valid: false,
          errors: this.formatZodErrors(error)
        }
      }

      return {
        valid: false,
        errors: [{
          field: '_root',
          message: `Validation error: ${error}`,
          code: 'VALIDATION_ERROR'
        }]
      }
    }
  }

  private buildZodSchema(fields: Record<string, FieldDefinition>, allowMissingRequired = false): z.ZodSchema {
    const schemaShape: Record<string, z.ZodSchema> = {}

    for (const [fieldName, fieldDef] of Object.entries(fields)) {
      schemaShape[fieldName] = fieldDef.conditional
        ? z.unknown()
        : withRequired(this.buildFieldSchema(fieldDef, allowMissingRequired), fieldDef, allowMissingRequired)
    }

    return this.checkWhenVisible(z.object(schemaShape).passthrough(), Object.entries(fields), allowMissingRequired)
  }

  private buildFieldSchema(fieldDef: FieldDefinition, allowMissingRequired = false): z.ZodSchema {
    const isOptional = !fieldDef.required

    switch (fieldDef.type) {
      case 'string':
        // Optional strings may be sent as null by the Studio when cleared
        return isOptional ? z.string().nullable() : z.string()

      case 'number':
        // Optional numbers may be sent as null by the Studio when cleared
        return isOptional ? z.number().nullable() : z.number()

      case 'boolean':
        return z.boolean()
      
      case 'date':
        return z.date()
          .or(z.string().refine(str => {
            // Handle special "now" value
            if (str === 'now') {
              return true
            }
            const date = new Date(str)
            return !isNaN(date.getTime())
          }, { message: 'Invalid date string' }).transform(str => {
            // Transform "now" to current date
            if (str === 'now') {
              return new Date()
            }
            return new Date(str)
          }))
          .or(z.null()) // Allow null values for optional date fields
      
      case 'array':
        // Use modern 'of' format for array item definition
        if (!fieldDef.of) {
          return z.array(z.unknown())
        }
        const itemDef = fieldDef.of as FieldDefinition
        const itemSchema = this.buildFieldSchema(itemDef, allowMissingRequired)
        // An optional item keeps its own null handling; a required one must hold a value
        return z.array(itemDef.required && !allowMissingRequired ? requirePresence(itemSchema) : itemSchema)
      
      case 'object':
        if (!fieldDef.fields) {
          return isOptional ? z.record(z.unknown()).nullable() : z.record(z.unknown())
        }

        const objectShape: Record<string, z.ZodSchema> = {}
        
        // Nested fields may be in array form ([{ name, type }]); only a schema's top level is
        // normalised on load, so key them by name here rather than by array index
        const props: Array<[string, FieldDefinition]> = Array.isArray(fieldDef.fields)
          ? (fieldDef.fields as Array<FieldDefinition & { name: string }>).map(({ name, ...def }) => [name, def as FieldDefinition])
          : (Object.entries(fieldDef.fields) as Array<[string, FieldDefinition]>)
        for (const [propName, propDef] of props) {
          objectShape[propName] = propDef.conditional
            ? z.unknown()
            : withRequired(this.buildFieldSchema(propDef, allowMissingRequired), propDef, allowMissingRequired)
        }
        
        const objectSchema = this.checkWhenVisible(z.object(objectShape), props, allowMissingRequired)
        return isOptional ? objectSchema.nullable() : objectSchema

      case 'reference': {
        const referenceValue = z.union([
          z.string(), // Still allow string IDs for backward compatibility
          z.object({
            _ref: z.string(),
            _type: z.string().optional()
          }).passthrough() // Allow additional metadata
        ])
        // Only an optional reference may be cleared to null
        return isOptional ? referenceValue.nullable() : referenceValue
      }
      
      case 'media':
        // Media fields can be either a string ID, a complex object with asset reference, or null (when removed)
        return z.union([
          z.string(),
          z.object({
            _type: z.literal('media'),
            asset: z.object({
              _ref: z.string(),
              _type: z.literal('mediaAsset')
            }),
            alt: z.string().optional(),
            caption: z.string().optional(),
            title: z.string().optional(),
            variant: z.string().optional()
          }).passthrough(),
          z.null()
        ])
      
      case 'slug':
        // TODO(#8): Refactor to use field plugin validation instead of duplicating logic
        // See: https://github.com/Trokky/trokky/issues/8
        //
        // Removed overly restrictive regex validation - let field plugin handle format validation
        // This allows slugs to be flexible and respect schema-level options like:
        // - allowSlashes (for hierarchical paths like "blog/posts/my-article")
        // - preserveCase (for case-sensitive slugs)
        // - allowedChars (for additional characters like underscores, dots, etc.)
        //
        // Basic validation: just ensure it's a string within length limits
        // Optional slugs may be empty (the slug processor can regenerate them later)
        {
          const maxLength = (fieldDef as any).maxLength || 200
          const slugSchema = z.string().max(maxLength, 'Slug is too long')
          return isOptional ? slugSchema : slugSchema.min(1, 'Slug cannot be empty')
        }
      
      default:
        return z.unknown()
    }
  }

  /**
   * A field with a `conditional` rule is validated only while the rule shows it, as the Studio
   * does: a hidden field is neither required nor checked, since the editor cannot see it to fix
   * it. The rule is evaluated against the raw sibling values (undeclared keys such as `_type`
   * included), before the object's own schema parses them.
   */
  private checkWhenVisible<T extends z.ZodTypeAny>(
    objectSchema: T,
    props: Array<[string, FieldDefinition]>,
    allowMissingRequired: boolean
  ): z.ZodTypeAny {
    const conditional = props
      .filter(([, def]) => def.conditional)
      .map(([name, def]) => ({
        name,
        def,
        schema: withRequired(this.buildFieldSchema(def, allowMissingRequired), { ...def, conditional: undefined }, allowMissingRequired)
      }))
    if (conditional.length === 0) return objectSchema
    return z.preprocess((raw, ctx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
      const values = raw as Record<string, unknown>
      for (const { name, def, schema } of conditional) {
        if (!isVisible(def, values)) continue
        const result = schema.safeParse(values[name])
        if (result.success) continue
        for (const issue of result.error.issues) {
          ctx.addIssue({ ...issue, path: [name, ...issue.path] })
        }
      }
      return raw
    }, objectSchema)
  }

  private formatZodErrors(zodError: z.ZodError): ValidationErrorDetail[] {
    return zodError.errors.map(error => ({
      field: error.path.join('.') || '_root',
      message: error.message,
      code: error.code
    }))
  }
}

/** Required fields must hold a value; the Studio sends null for every other field it has no value for. */
function withRequired(schema: z.ZodSchema, fieldDef: FieldDefinition, allowMissingRequired: boolean): z.ZodSchema {
  return fieldDef.required && !allowMissingRequired ? requirePresence(schema) : schema.nullish()
}

/**
 * Whether the Studio shows a field, given its sibling values (the other fields of the same
 * object, or the document at the top level). Mirrors the Studio's evaluateConditional
 * (studio/src/fields/definitions/ObjectField/validation.ts) branch for branch, defaults
 * included: the server must treat as hidden exactly what the editor cannot see.
 */
function isVisible(fieldDef: FieldDefinition, values: Record<string, unknown>): boolean {
  // A `hidden` function never reaches the Studio (schemas travel as JSON), so only a boolean counts
  if (typeof fieldDef.hidden === 'boolean') return !fieldDef.hidden
  const rule = fieldDef.conditional
  if (!rule) return true
  if (!rule.conditions) {
    // A destructuring default in the Studio: only a missing operator means 'equals'
    return evaluateCondition(values[rule.field as string], rule.value, rule.operator === undefined ? 'equals' : rule.operator)
  }
  const results = rule.conditions.map((condition) =>
    evaluateCondition(values[condition.field], condition.value, condition.operator || 'equals')
  )
  return (rule.logic === undefined ? 'and' : rule.logic) === 'and' ? results.every(Boolean) : results.some(Boolean)
}

function evaluateCondition(actual: unknown, expected: unknown, operator: string): boolean {
  switch (operator) {
    case 'equals':
      return actual === expected
    case 'notEquals':
      return actual !== expected
    case 'contains':
      if (typeof actual === 'string') return actual.includes(String(expected))
      if (Array.isArray(actual)) return actual.includes(expected)
      return false
    case 'notContains':
      if (typeof actual === 'string') return !actual.includes(String(expected))
      if (Array.isArray(actual)) return !actual.includes(expected)
      return true
    case 'exists':
      return actual !== undefined && actual !== null && actual !== ''
    case 'notExists':
      return actual === undefined || actual === null || actual === ''
    case 'greaterThan':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected
    case 'lessThan':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected
    default:
      // The Studio hides a field whose operator it does not know
      return false
  }
}

/**
 * A required field must hold a value, whatever its type. The per-type schemas above check the
 * shape of a value; several of them (media, date, and every type without a case, which accepts
 * anything) also accept null or a missing key, which made `required: true` a no-op for them.
 */
function requirePresence(schema: z.ZodSchema): z.ZodSchema {
  return schema.refine((value) => value !== undefined && value !== null, { message: 'Required' })
}
