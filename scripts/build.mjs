import { cp, mkdir, rm, stat } from 'node:fs/promises';

const root = process.cwd();
const output = new URL('../dist/', import.meta.url);
const outputPath = new URL('../dist/', import.meta.url).pathname;

await rm(outputPath, { recursive: true, force: true });
await mkdir(outputPath, { recursive: true });

for (const entry of ['index.html', 'styles.css', 'js', 'views']) {
  await stat(new URL('../' + entry, import.meta.url));
  await cp(new URL('../' + entry, import.meta.url), new URL('../dist/' + entry, import.meta.url), { recursive: true });
}

console.log('Static app built to dist/. Supabase migrations, legacy backend and repository documentation are excluded from the public site.');
