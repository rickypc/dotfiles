type Render = (value: unknown, depth: number, lead: number) => string;

const INDENT = '  ';

const LINE_WIDTH = 100;

const expanded = (open: string, lines: readonly string[], close: string, depth: number): string =>
  `${open}\n${lines.join(',\n')}\n${INDENT.repeat(depth)}${close}`;

const isScalar = (value: unknown): boolean => value === null || typeof value !== 'object';

const renderArray = (
  items: readonly unknown[],
  depth: number,
  lead: number,
  child: Render,
): string => {
  if (items.length === 0) {
    return '[]';
  }
  const inline = `[${items.map((item) => JSON.stringify(item)).join(', ')}]`;
  if (items.every(isScalar) && depth * INDENT.length + lead + inline.length + 1 <= LINE_WIDTH) {
    return inline;
  }
  const pad = INDENT.repeat(depth + 1);
  return expanded(
    '[',
    items.map((item) => `${pad}${child(item, depth + 1, 0)}`),
    ']',
    depth,
  );
};

const renderObject = (value: object, depth: number, child: Render): string => {
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return '{}';
  }
  const pad = INDENT.repeat(depth + 1);
  const lines = entries.map(([key, item]) => {
    const name = JSON.stringify(key);
    return `${pad}${name}: ${child(item, depth + 1, name.length + 2)}`;
  });
  return expanded('{', lines, '}', depth);
};

const render = (value: unknown, depth: number, lead: number): string => {
  if (Array.isArray(value)) {
    return renderArray(value, depth, lead, render);
  }
  return value !== null && typeof value === 'object'
    ? renderObject(value, depth, render)
    : JSON.stringify(value);
};

// JSON text laid out as the repository formatter writes it: objects expanded, arrays of scalars on
// one line when they fit the line width, and a final newline.
export const formatJson = (value: unknown): string => `${render(value, 0, 0)}\n`;
