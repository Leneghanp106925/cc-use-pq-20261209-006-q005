import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';

const here = fileURLToPath(new URL('..', import.meta.url));

export async function bundle(destination = resolve('dist')) {
  await mkdir(destination, { recursive: true });
  const source = join(here, 'ui/entry.js');
  const code = await rollup({ input: source });
  const chunks = [];
  let entry;
  let full;
  try {
    const outputs = await code.generate({
      format: 'es', entryFileNames: 'desk-[hash].js', chunkFileNames: '[name]-[hash].js',
    });
    for (const chunk of outputs.output) {
      if (chunk.type !== 'chunk') throw new Error('预期 JavaScript 构建');
      if (chunk.isEntry) entry = chunk.fileName;
      await writeFile(join(destination, chunk.fileName), chunk.code);
      chunks.push({ file: chunk.fileName, bytes: Buffer.byteLength(chunk.code),
        modules: Object.keys(chunk.modules).map(path => path.slice(here.length)),
        imports: chunk.imports, dynamic: chunk.dynamicImports });
    }
    const aggregate = await code.generate({ format: 'es', inlineDynamicImports: true,
      entryFileNames: 'full-[hash].js' });
    const compiled = aggregate.output[0];
    full = compiled.fileName;
    await writeFile(join(destination, full), compiled.code);
    chunks.push({ file: full, bytes: Buffer.byteLength(compiled.code),
      modules: Object.keys(compiled.modules).map(path => path.slice(here.length)),
      imports: [], dynamic: [] });
  } finally {
    await code.close();
  }
  const css = await readFile(join(here, 'ui/style.css'));
  const style = 'style-' + createHash('sha256').update(css).digest('hex').slice(0, 12) + '.css';
  await writeFile(join(destination, style), css);
  const manifest = { default: entry, full, css: style,
    assets: [...chunks.map(chunk => chunk.file), style], chunks };
  for (const filename of manifest.assets) {
    const content = await readFile(join(destination, filename));
    const record = chunks.find(chunk => chunk.file === filename);
    if (record && record.bytes !== content.length) throw new Error('资源长度不一致');
  }
  await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await bundle();
  console.log(JSON.stringify(result, null, 2));
}
