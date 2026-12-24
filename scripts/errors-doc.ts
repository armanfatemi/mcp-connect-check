// Write docs/errors.md and the table in README.md from src/errors.ts.
// Usage: node scripts/errors-doc.ts
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { errorsMarkdown, withTable } from '../src/explain.ts';

const root = path.join(import.meta.dirname, '..');
await writeFile(path.join(root, 'docs/errors.md'), errorsMarkdown());
const readme = path.join(root, 'README.md');
await writeFile(readme, withTable(await readFile(readme, 'utf8')));
