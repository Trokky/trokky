/**
 * What an object item shows in the collapsed list: a title, a subtitle and a
 * thumbnail (the asset id of an image it holds).
 *
 * An explicit `preview` config wins, field by field. Each of its keys is a field
 * path (dots go into nested objects: `content.title`) or a list of paths, the
 * first non-empty one being used. Whatever it leaves out is auto-detected:
 *  - title: the first of title, name, label, heading on the item; one level
 *    down in its nested objects only when the item definition has no title or
 *    titleTemplate of its own, which take precedence over a nested one;
 *  - subtitle: the option title of the first filled choice field (a field with
 *    `options.list`), e.g. "Video" for a `kind` field;
 *  - media: the first image holding an asset: image fields and media fields
 *    accepting images first, then any other media field.
 */
export interface ItemPreview {
  title?: string;
  subtitle?: string;
  mediaRef?: string;
}

const TITLE_FIELDS = ['title', 'name', 'label', 'heading'];
const IMAGE_TYPES = ['media', 'image'];

type Paths = string | string[] | undefined;

function getPath(item: any, path: string): any {
  return path.split('.').reduce((value, key) => (value && typeof value === 'object' ? value[key] : undefined), item);
}

function getFieldDef(itemDef: any, path: string): any {
  return path.split('.').reduce((def, key) => {
    const fields = def?.fields;
    if (!fields) return undefined;
    return Array.isArray(fields) ? fields.find((f: any) => f?.name === key) : fields[key];
  }, itemDef);
}

function fieldEntries(def: any): Array<[string, any]> {
  const fields = def?.fields;
  if (!fields) return [];
  return Array.isArray(fields)
    ? fields.filter((f: any) => f?.name).map((f: any) => [f.name, f])
    : Object.entries(fields);
}

/** A primitive as display text; a choice is shown by its option title. */
function asText(value: any, fieldDef?: any): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'object') return undefined;
  const option = Array.isArray(fieldDef?.options?.list)
    ? fieldDef.options.list.find((o: any) => (o && typeof o === 'object' ? o.value === value : o === value))
    : undefined;
  if (option && typeof option === 'object' && (typeof option.title === 'string' || typeof option.title === 'number')) {
    return String(option.title);
  }
  return String(value).trim() || undefined;
}

function assetRef(value: any): string | undefined {
  if (typeof value === 'string' && value) return value;
  const ref = value?.asset?._ref;
  return typeof ref === 'string' && ref ? ref : undefined;
}

/** Config paths a schema author wrote; anything but a non-empty string is ignored. */
function pathList(paths: Paths): string[] {
  return [paths ?? []].flat().filter((path): path is string => typeof path === 'string' && path !== '');
}

function firstText(item: any, itemDef: any, paths: Paths): string | undefined {
  for (const path of pathList(paths)) {
    const text = asText(getPath(item, path), getFieldDef(itemDef, path));
    if (text) return text;
  }
  return undefined;
}

function firstRef(item: any, paths: Paths): string | undefined {
  for (const path of pathList(paths)) {
    const ref = assetRef(getPath(item, path));
    if (ref) return ref;
  }
  return undefined;
}

function autoTitle(item: any, itemDef: any): string | undefined {
  for (const field of TITLE_FIELDS) {
    const text = asText(item[field]);
    if (text) return text;
  }
  // The item's own title or titleTemplate beats a title found in a nested object
  if (itemDef?.title || itemDef?.options?.titleTemplate) return undefined;
  for (const [name, def] of fieldEntries(itemDef)) {
    if (def?.type !== 'object' || !item[name] || typeof item[name] !== 'object') continue;
    for (const field of TITLE_FIELDS) {
      const text = asText(item[name][field]);
      if (text) return text;
    }
  }
  return undefined;
}

function autoSubtitle(item: any, itemDef: any): string | undefined {
  for (const [name, def] of fieldEntries(itemDef)) {
    if (!Array.isArray(def?.options?.list)) continue;
    const text = asText(item[name], def);
    if (text) return text;
  }
  return undefined;
}

function acceptsImages(def: any): boolean {
  const accept = def?.options?.accept;
  return def?.type === 'image' || (typeof accept === 'string' && accept.startsWith('image'));
}

function autoMedia(item: any, itemDef: any): string | undefined {
  const mediaFields = fieldEntries(itemDef).filter(([, def]) => IMAGE_TYPES.includes(def?.type));
  // Fields declared as images first: a plain media field may hold a document with no thumbnail
  const ordered = [...mediaFields.filter(([, def]) => acceptsImages(def)), ...mediaFields.filter(([, def]) => !acceptsImages(def))];
  for (const [name] of ordered) {
    const ref = assetRef(item[name]);
    if (ref) return ref;
  }
  return undefined;
}

export function getItemPreview(item: any, itemDef: any): ItemPreview {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return {};
  }

  const config = itemDef?.preview ?? {};
  const isObject = itemDef?.type === 'object';

  const title = firstText(item, itemDef, config.title) ?? (isObject ? autoTitle(item, itemDef) : undefined);
  const subtitle = firstText(item, itemDef, config.subtitle) ?? (isObject && !config.subtitle ? autoSubtitle(item, itemDef) : undefined);
  const mediaRef = firstRef(item, config.media) ?? (isObject && !config.media ? autoMedia(item, itemDef) : undefined);

  const preview: ItemPreview = {};
  if (title) preview.title = title;
  if (subtitle && subtitle !== title) preview.subtitle = subtitle;
  if (mediaRef) preview.mediaRef = mediaRef;
  return preview;
}
