import { cp, readFile } from 'node:fs/promises';

const source = new URL('../web/', import.meta.url);
const destination = new URL('../dist/', import.meta.url);
await readFile(new URL('index.html', source), 'utf8');
await cp(source, destination, { recursive: true });
console.log('Built the static demo in dist/.');
