// A validator of JSON Schema for the tests, for the keywords the service's
// schemas use and no others: a keyword it does not know makes it throw, so that
// an empty list of violations means something. It is test code only.
const KEYWORDS: ReadonlySet<string> = new Set(['type', 'properties', 'required', 'additionalProperties', 'enum', 'items', 'pattern']);
const TYPES = ['string', 'boolean', 'null', 'array', 'object'] as const;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function typeOf(value: unknown): (typeof TYPES)[number] | 'other' {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (isObject(value)) return 'object';
  return typeof value === 'string' ? 'string' : typeof value === 'boolean' ? 'boolean' : 'other';
}

// Where `value` breaks `schema`, as `path: what`. Throws on a keyword or a type it does not support.
export function violations(schema: unknown, value: unknown, path = '$'): string[] {
  if (!isObject(schema)) throw new Error(`${path}: a schema must be an object`);
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) throw new Error(`${path}: the keyword "${key}" is not supported`);
  const found: string[] = [];
  const actual = typeOf(value);
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    for (const t of types) if (!(TYPES as readonly unknown[]).includes(t)) throw new Error(`${path}: the type ${JSON.stringify(t)} is not supported`);
    if (!types.includes(actual)) return [`${path}: expected ${types.join(' or ')}, got ${actual}`];
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum)) throw new Error(`${path}: enum must be an array`);
    if (!schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) found.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== 'string') throw new Error(`${path}: pattern must be a string`);
    // It holds for a string and says nothing of any other value.
    if (typeof value === 'string' && !new RegExp(schema.pattern, 'u').test(value)) found.push(`${path}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (isObject(value)) {
    const properties = schema.properties === undefined ? {} : schema.properties;
    if (!isObject(properties)) throw new Error(`${path}: properties must be an object`);
    if (schema.required !== undefined && !Array.isArray(schema.required)) throw new Error(`${path}: required must be an array`);
    for (const name of (schema.required ?? []) as string[]) if (!(name in value)) found.push(`${path}: "${name}" is required`);
    for (const [name, v] of Object.entries(value)) {
      if (name in properties) found.push(...violations(properties[name], v, `${path}.${name}`));
      else if (schema.additionalProperties === false) found.push(`${path}: "${name}" is not a property of the schema`);
    }
    if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') throw new Error(`${path}: additionalProperties must be a boolean`);
  }
  if (Array.isArray(value) && schema.items !== undefined) value.forEach((item, i) => found.push(...violations(schema.items, item, `${path}[${i}]`)));
  return found;
}

// Every keyword a schema uses (not the names of its properties).
export function keywordsOf(schema: unknown, into = new Set<string>()): Set<string> {
  if (!isObject(schema)) return into;
  for (const [key, v] of Object.entries(schema)) {
    into.add(key);
    if (key === 'properties' && isObject(v)) for (const sub of Object.values(v)) keywordsOf(sub, into);
    else if (key === 'items') keywordsOf(v, into);
  }
  return into;
}

// What the provider counts against a request's schema: the properties not listed in `required` (nested ones and
// those of an array's items included) and the schema nodes with a union type (a list of two types or more, or
// `anyOf`). The provider's limits are 24 and 16 over one request, the answer's schema and every tool declared strict together.
export function limitsOf(schema: unknown): { optional: number; union: number } {
  const total = { optional: 0, union: 0 };
  const walk = (node: unknown): void => {
    if (!isObject(node)) return;
    if ((Array.isArray(node.type) && node.type.length > 1) || node.anyOf !== undefined) total.union += 1;
    if (isObject(node.properties)) {
      const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
      for (const [name, sub] of Object.entries(node.properties)) {
        if (!required.has(name)) total.optional += 1;
        walk(sub);
      }
    }
    if (node.items !== undefined) walk(node.items);
  };
  walk(schema);
  return total;
}
