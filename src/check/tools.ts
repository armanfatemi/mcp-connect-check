// Tool schemas that are known to make a host drop a tool, or all of them.
// The list comes from the server, so nothing here trusts its shape or size.

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const MAX_NODES = 50_000;

/** Whether a schema has an array that does not say what it holds. Looks only where a schema can stand, not at defaults or examples. */
function arrayWithoutItems(schema: unknown, budget: { left: number }): boolean {
  const todo: unknown[] = [schema];
  while (todo.length && budget.left-- > 0) {
    const s = todo.pop();
    if (!isObject(s)) continue;
    if (s.type === 'array' && s.items === undefined && s.prefixItems === undefined) return true;
    if (isObject(s.properties)) for (const v of Object.values(s.properties)) todo.push(v);
    for (const k of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(s[k])) for (const v of s[k]) todo.push(v);
    todo.push(s.items);
  }
  return false;
}

/** The names of tools with a schema that hosts are known to trip over. */
export function oddSchemas(tools: unknown[]): { notObject: string[]; noItems: string[] } {
  const notObject: string[] = [];
  const noItems: string[] = [];
  const budget = { left: MAX_NODES };
  for (const t of tools) {
    if (!isObject(t)) continue;
    const name = typeof t.name === 'string' ? t.name : '?';
    if (!isObject(t.inputSchema) || t.inputSchema.type !== 'object') notObject.push(name);
    else if (arrayWithoutItems(t.inputSchema, budget)) noItems.push(name);
  }
  return { notObject, noItems };
}
