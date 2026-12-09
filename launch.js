import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Register } from './plant/store.js';
import { Desk } from './plant/desk.js';
import { sample } from './plant/demo.js';
import { populated } from './plant/demo-large.js';
import { server } from './plant/http.js';
import { bundle } from './frontend-pipeline/bundle.js';

const fixtures = { sample, populated };

export async function openDesk({ file = 'var/desk.json', dist = 'dist', port = 4173, clock, initial = sample } = {}) {
  const directory = resolve(dist);
  let manifest;
  try { manifest = JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    manifest = await bundle(directory);
  }
  const desk = new Desk(new Register(resolve(file), initial), clock);
  const service = server(desk, directory, manifest);
  await new Promise((resolve, reject) => {
    service.once('error', reject);
    service.listen(port, '127.0.0.1', resolve);
  });
  return { service, desk, origin: 'http://127.0.0.1:' + service.address().port };
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const fixtureName = process.env.TEXTILE_FIXTURE === 'populated' ? 'populated' : 'sample';
  const { origin } = await openDesk({ file: process.env.TEXTILE_FILE || 'var/desk.json',
    port: Number(process.env.PORT ?? 4173), initial: fixtures[fixtureName] });
  console.log('工作台 ' + origin + '（档案 ' + fixtureName + '）');
}
