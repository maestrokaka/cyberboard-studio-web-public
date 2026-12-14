import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const studio = 'client/public/studio';
const entry = readFileSync(join(studio, 'index.html'), 'utf8');
const references = new Set(
  Array.from(entry.matchAll(/\b(?:src|href)\s*=\s*["'](assets\/[^"'?#\s]+)/g), match => match[1]),
);

const missing = [...references].filter(reference => {
  const file = statSync(join(studio, reference), { throwIfNoEntry: false });
  return !file?.isFile() || !file.size;
});

if (missing.length) {
  console.error('Studio 首页缺少静态资源：\n' + missing.map(reference => `  ${reference}`).join('\n'));
  process.exitCode = 1;
}
