import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/urlSegura.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
});
const { urlSegura, urlSeguraOLocal } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
);

const PELIGROSAS = [
  'javascript:alert(1)',
  ' JavaScript:alert(1)',
  'java\tscript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
  'data:image/svg+xml,<svg onload=alert(1)>',
  'file:///etc/passwd',
  '/relativa/foto.jpg',
  'foto.jpg',
  '',
  null,
  undefined,
];

test('urlSegura: solo http(s)', () => {
  assert.equal(urlSegura('https://x.supabase.co/storage/v1/object/public/evidencias/a.jpg'), true);
  assert.equal(urlSegura('http://localhost:5173/a.jpg'), true);
  assert.equal(urlSegura('HTTPS://EJEMPLO.COM/a.jpg'), true);
  for (const u of PELIGROSAS) assert.equal(urlSegura(u), false, String(u));
  assert.equal(urlSegura('blob:https://app/123'), false);
  assert.equal(urlSegura('data:image/png;base64,AAAA'), false);
});

test('urlSeguraOLocal: además blob: y data:image de mapa de bits', () => {
  assert.equal(urlSeguraOLocal('https://ejemplo.com/a.jpg'), true);
  assert.equal(urlSeguraOLocal('blob:https://app.ejemplo.com/3f2a'), true);
  assert.equal(urlSeguraOLocal('data:image/png;base64,AAAA'), true);
  assert.equal(urlSeguraOLocal('data:image/jpeg;base64,AAAA'), true);
  for (const u of PELIGROSAS) assert.equal(urlSeguraOLocal(u), false, String(u));
});
