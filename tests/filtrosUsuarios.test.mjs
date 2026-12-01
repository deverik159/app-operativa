import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/filtrosUsuarios.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const {
  SIN,
  FILTROS_VACIOS,
  normalizar,
  hayFiltros,
  filtraPorRol,
  filaCoincide,
  coincideTexto,
  filtrarUsuarios,
  opcionesArea,
} = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const usuarios = [
  { email: 'ana@x.com', nombre: 'Ana Pérez', telefono: '+52 55 1234 5678' },
  { email: 'beto@x.com', nombre: 'Beto Ruiz', telefono: null },
  { email: 'caro@x.com', nombre: 'Carolina Núñez', telefono: null },
  { email: 'dani@x.com', nombre: 'Daniel Soto', telefono: null },
  { email: 'eli@x.com', nombre: null, telefono: null },
];

const roles = [
  // Ana: técnica de Digital en Biobox, sin sub-departamento ni zona.
  { usuario_email: 'ANA@x.com', rol: 'reparacion', unidad_negocio: 'Biobox', departamento: 'Digital', subarea: null, zona: null },
  // Beto: técnico de Digital con SRD, Metro; y reportante en Ecovallas.
  { usuario_email: 'beto@x.com', rol: 'reparacion', unidad_negocio: 'Ecovallas', departamento: 'Digital', subarea: 'SRD', zona: 'metro' },
  { usuario_email: 'beto@x.com', rol: 'reportante', unidad_negocio: 'Biobox', departamento: 'Monitoreo', subarea: null, zona: null },
  // Caro: coordinadora sin unidad de Digital, sin sub-departamento.
  { usuario_email: 'caro@x.com', rol: 'coordinador', unidad_negocio: null, departamento: 'Digital', subarea: null, zona: null },
  // Dani: validador de Vía Verde (no lleva zona) sin área.
  { usuario_email: 'dani@x.com', rol: 'validador', unidad_negocio: 'Vía Verde', departamento: null, subarea: null, zona: null },
  // Eli no tiene roles.
];

const f = (extra) => ({ ...FILTROS_VACIOS, ...extra });
const correos = (lista) => lista.map((u) => u.email);

test('sin filtros pasan todos, en el mismo orden', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, FILTROS_VACIOS)), correos(usuarios));
  assert.equal(hayFiltros(FILTROS_VACIOS), false);
  assert.equal(hayFiltros(f({ q: '  ' })), false);
  assert.equal(hayFiltros(f({ q: 'ana' })), true);
  assert.equal(filtraPorRol(f({ q: 'ana' })), false);
  assert.equal(filtraPorRol(f({ zona: 'metro' })), true);
});

test('normalizar quita acentos, mayúsculas y espacios', () => {
  assert.equal(normalizar('  Núñez   PÉREZ '), 'nunez perez');
  assert.equal(normalizar(null), '');
});

test('búsqueda por nombre, correo y teléfono, sin acentos y en cualquier orden', () => {
  assert.equal(coincideTexto(usuarios[0], 'perez'), true);
  assert.equal(coincideTexto(usuarios[0], 'perez ana'), true);
  assert.equal(coincideTexto(usuarios[0], 'ANA@X'), true);
  assert.equal(coincideTexto(usuarios[0], '5512345678'), true);
  assert.equal(coincideTexto(usuarios[0], '1234 5678'), true);
  assert.equal(coincideTexto(usuarios[0], 'ana ruiz'), false);
  assert.equal(coincideTexto(usuarios[2], 'nunez'), true);
  assert.equal(coincideTexto(usuarios[4], 'eli'), true);
  // Dos dígitos no se buscan en el teléfono sin espacios.
  assert.equal(coincideTexto(usuarios[1], '55'), false);
});

test('rol: un rol concreto o «sin roles»', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ rol: 'reparacion' }))), ['ana@x.com', 'beto@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ rol: SIN }))), ['eli@x.com']);
  // «Sin roles» manda sobre los demás filtros de rol.
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ rol: SIN, unidad: 'Biobox' }))), ['eli@x.com']);
});

test('los filtros se cumplen en la misma fila de rol', () => {
  // Beto es técnico (Ecovallas) y reportante (Biobox): no es técnico en Biobox.
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ rol: 'reparacion', unidad: 'Biobox' }))), ['ana@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ unidad: 'Biobox' }))), ['ana@x.com', 'beto@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ rol: 'reportante', area: 'monitoreo' }))), ['beto@x.com']);
});

test('unidad y área: «sin» pide el campo vacío, sin expandirlo a todas', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ unidad: SIN }))), ['caro@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ area: SIN }))), ['dani@x.com']);
  // Una fila sin unidad no pasa por «Biobox».
  assert.equal(filaCoincide(roles[3], f({ unidad: 'Biobox' })), false);
  // Mayúsculas y acentos no estorban.
  assert.equal(filaCoincide(roles[4], f({ unidad: 'via verde' })), true);
});

test('sub-departamento: el caso de revisión, Digital sin sub-departamento', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ subarea: SIN }))), ['ana@x.com', 'caro@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ subarea: 'SRD' }))), ['beto@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ subarea: SIN, rol: 'reparacion' }))), ['ana@x.com']);
  // Un reportante sin sub-departamento no cuenta: no lo lleva.
  assert.equal(filaCoincide(roles[2], f({ subarea: SIN })), false);
});

test('zona: solo cuenta a quien la lleva', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ zona: 'metro' }))), ['beto@x.com']);
  // Ana (técnica de Biobox) no tiene zona; Dani es de Vía Verde, que no lleva.
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ zona: SIN }))), ['ana@x.com']);
  // Un validador sin unidad sí lleva zona.
  assert.equal(filaCoincide({ rol: 'validador', unidad_negocio: null, zona: null }, f({ zona: SIN })), true);
});

test('búsqueda y filtros juntos', () => {
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ q: 'caro', subarea: SIN }))), ['caro@x.com']);
  assert.deepEqual(correos(filtrarUsuarios(usuarios, roles, f({ q: 'beto', subarea: SIN }))), []);
});

test('opcionesArea: sin repetir ni vacíos, en orden', () => {
  const extra = [...roles, { rol: 'reportante', departamento: ' digital ' }, { rol: 'reportante', departamento: 'Fijación' }];
  assert.deepEqual(opcionesArea(extra), ['Digital', 'Fijación', 'Monitoreo']);
});
