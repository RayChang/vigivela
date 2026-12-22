// The answer formats Codex is given, in the form OpenAI's strict structured output accepts (every property
// required, every object closed; an optional value stays required and may be null). The shared schemas in
// brief.ts stay as they are for the other executors: `strict` converts at the Codex adapter only, and
// `relaxed` turns each answer back, so that the shared readers see an optional property absent, as before.
// The conversion is lossless while no optional property itself accepts null (a unit test holds that).

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

function withNull(property: unknown): unknown {
  if (!isRecord(property)) return property;
  const type = property.type;
  let made: Json;
  if (typeof type === 'string') made = { ...property, type: [type, 'null'] };
  else if (Array.isArray(type)) made = type.includes('null') ? property : { ...property, type: [...type, 'null'] };
  else return { anyOf: [property, { type: 'null' }] };
  if (Array.isArray(made.enum) && !made.enum.includes(null)) made = { ...made, enum: [...made.enum, null] };
  return made;
}

function convert(node: unknown): unknown {
  if (!isRecord(node)) return node;
  const out: Json = { ...node };
  if (isRecord(node.properties)) {
    const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
    const properties: Json = {};
    for (const [key, value] of Object.entries(node.properties)) {
      const inner = convert(value);
      properties[key] = required.has(key) ? inner : withNull(inner);
    }
    out.properties = properties;
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  if (isRecord(node.items)) out.items = convert(node.items);
  return out;
}

export function strict(schema: object): Record<string, unknown> {
  return convert(schema) as Record<string, unknown>;
}

function walk(value: unknown, node: unknown): unknown {
  if (!isRecord(node)) return value;
  if (Array.isArray(value)) return isRecord(node.items) ? value.map(item => walk(item, node.items)) : value;
  if (!isRecord(value) || !isRecord(node.properties)) return value;
  const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
  const out: Json = {};
  for (const [key, item] of Object.entries(value)) {
    const property = node.properties[key];
    if (property !== undefined && !required.has(key) && item === null) continue;
    out[key] = property === undefined ? item : walk(item, property);
  }
  return out;
}

// `schema` is the original; `answer` is valid against strict(schema).
export function relaxed(answer: unknown, schema: object): unknown {
  return walk(answer, schema);
}
