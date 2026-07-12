// Ensure the built CLI entrypoint has an executable shebang and file mode.
import { chmodSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(root, 'dist', 'cli.js');

if (!existsSync(cli)) {
  console.error(`Expected built CLI at ${cli}, but it was not found.`);
  process.exit(1);
}

const shebang = '#!/usr/bin/env node\n';
const content = readFileSync(cli, 'utf8');
if (!content.startsWith('#!')) {
  writeFileSync(cli, shebang + content);
}
chmodSync(cli, 0o755);
console.log(`Finalized ${cli}`);
