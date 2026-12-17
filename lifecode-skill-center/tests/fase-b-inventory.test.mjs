/**
 * Fase B — integridad del inventario y registro de proyectos (backend puro y API).
 *
 * Todo se ejecuta en cajas de arena temporales: nunca se toca `~/.dsh` ni el perfil real.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inventoryPayload, projectsPayload, runAction } from '../lib/api.mjs';
import { collectInventory, inventoryCoverage } from '../lib/inventory.mjs';
import { emptyState, loadState } from '../lib/state.mjs';
import { projectIdFor } from '../lib/format.mjs';

const NOW = '2026-12-16T12:00:00.000Z';

function tempRoot(t, label) {
  const dir = mkdtempSync(join(tmpdir(), `lsc-fb-${label}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeSkills(items = [], options = {}) {
  return {
    snapshot: async () => ({ skills: items, complete: options.complete !== false }),
  };
}

function registryOf(entries) {
  return {
    list: () => entries.map((entry) => ({
      id: entry.id,
      path: entry.path,
      title: entry.title ?? entry.id,
      sessionIds: entry.sessionIds ?? [],
      status: async () => entry.status ?? 'ok',
    })),
  };
}

function loaderRow(body) {
  return body.sources.find((source) => source.id === 'loader');
}

function sourceMap(body) {
  return new Map(body.sources.map((source) => [source.id, source]));
}

test('B-01: projects e inventory comparten fuentes, estado y cobertura con el mismo Host', async (t) => {
  const root = tempRoot(t, 'consistency');
  const project = tempRoot(t, 'consistency-project');
  const registry = registryOf([{ id: 'ws-uno', path: project, title: 'uno' }]);
  const skills = fakeSkills([]);
  const loader = { entries: function* entries() { yield { id: 'e1' }; yield { id: 'e2' }; } };
  const common = { root, registry, skills, loader, hostCwd: project, now: NOW };

  const inventory = await inventoryPayload(common);
  const projects = await projectsPayload(common);
  assert.equal(inventory.status, 200);
  assert.equal(projects.status, 200);
  assert.deepEqual(inventory.body.sources, projects.body.sources, 'las filas de fuentes deben ser idénticas');
  assert.deepEqual(inventory.body.coverage, projects.body.coverage, 'la cobertura debe ser la misma');
  assert.equal(inventory.body.complete, projects.body.complete);
  assert.equal(inventory.body.complete, true);
  const rows = sourceMap(inventory.body);
  for (const id of ['state', 'workspace-registry', 'skills-registry', 'loader', 'filesystem-project', 'manifest', 'filesystem-view']) {
    assert.equal(rows.get(id)?.status, 'complete', `fuente ${id}: ${JSON.stringify(rows.get(id))}`);
  }
  assert.equal(rows.get('loader')?.found, 2, 'el generador con entradas se enumera completo');
  const body = projects.body;
  assert.equal(body.current.cwd, project.replace(/\\/g, '/'));
  assert.equal(body.discovered.find((row) => row.workspaceId === 'ws-uno')?.registrable, true, 'el workspace de la sesión es registrable');
});

test('B-02: fuentes opcionales no consultadas/no disponibles no vuelven incompleto el inventario', async (t) => {
  const root = tempRoot(t, 'optional');
  const project = tempRoot(t, 'optional-project');
  const registry = registryOf([{ id: 'ws-op', path: project, title: 'opcional' }]);
  const common = { root, registry, skills: fakeSkills([]), hostCwd: project, now: NOW }; // sin sessions ni loader

  const inventory = await inventoryPayload(common);
  const projects = await projectsPayload(common);
  assert.equal(inventory.status, 200);
  assert.equal(projects.status, 200);
  assert.equal(inventory.body.complete, true, 'las fuentes opcionales ausentes no bloquean');
  assert.equal(projects.body.complete, true);
  const coverage = inventory.body.coverage;
  assert.equal(coverage.complete, true);
  assert.equal(coverage.status, 'complete');
  assert.equal(coverage.categories.unavailable.includes('sessions'), true);
  assert.equal(coverage.categories.unavailable.includes('loader'), true);
  assert.equal(coverage.categories.notConsulted.includes('hermes-legacy'), true, 'la fuente declarada fuera del contrato se informa como no consultada');
  assert.equal(coverage.categories.opaque.includes('builtin-asar'), true, 'la fuente opaca del Host se informa como opaca');
  assert.match(coverage.note, /no implica consultar fuentes declaradas/i);
  assert.deepEqual(inventory.body.coverage, projects.body.coverage);
  for (const row of inventory.body.sources) {
    if (row.id === 'hermes-legacy') assert.equal(row.status, 'unavailable');
    if (row.id === 'builtin-asar') assert.equal(row.reason, 'opaque-container');
  }
});

test('B-02: fuente crítica incompleta o error real ⇒ cobertura parcial y complete false en ambos endpoints', async (t) => {
  const root = tempRoot(t, 'partial');
  const project = tempRoot(t, 'partial-project');
  const registry = registryOf([{ id: 'ws-p', path: project, title: 'parcial' }]);
  const incomplete = await inventoryPayload({ root, registry, skills: fakeSkills([], { complete: false }), hostCwd: project, now: NOW });
  const incompleteProjects = await projectsPayload({ root, registry, skills: fakeSkills([], { complete: false }), hostCwd: project, now: NOW });
  assert.equal(incomplete.status, 200);
  assert.equal(incomplete.body.complete, false);
  assert.equal(incompleteProjects.body.complete, false);
  assert.deepEqual(incomplete.body.coverage, incompleteProjects.body.coverage);
  assert.equal(incomplete.body.coverage.categories.incomplete.includes('skills-registry'), true);
  assert.equal(incomplete.body.coverage.status, 'partial');

  const brokenLoader = {
    entries: () => {
      throw Object.assign(new Error('loader caído'), { code: 'E_LOADER' });
    },
  };
  const withError = await inventoryPayload({ root, registry, skills: fakeSkills([]), loader: brokenLoader, hostCwd: project, now: NOW });
  const withErrorProjects = await projectsPayload({ root, registry, skills: fakeSkills([]), loader: brokenLoader, hostCwd: project, now: NOW });
  assert.equal(withError.status, 200);
  assert.equal(withError.body.complete, false, 'un error real de fuente opcional invalida la cobertura');
  assert.equal(withErrorProjects.body.complete, false);
  assert.deepEqual(withError.body.coverage, withErrorProjects.body.coverage);
  assert.equal(withError.body.coverage.categories.error.includes('loader'), true);
  assert.equal(sourceMap(withError.body).get('loader')?.status, 'error');
});

test('B-03: loader.entries() distingue generador vacío, con entradas, ausente y error de enumeración', async (t) => {
  const root = tempRoot(t, 'loader-cases');
  const project = tempRoot(t, 'loader-project');
  const base = { root, skills: fakeSkills([]), hostCwd: project, now: NOW };

  const empty = await inventoryPayload({ ...base, loader: { entries: () => (function* empty() {})() } });
  const emptyRow = loaderRow(empty.body);
  assert.equal(emptyRow.status, 'complete');
  assert.equal(emptyRow.found, 0);
  assert.match(emptyRow.reason, /generador vacío/i);
  assert.equal(empty.body.coverage.categories.complete.includes('loader'), true);

  const filled = await inventoryPayload({ ...base, loader: { entries: function* entries() { yield { id: 'a' }; yield { id: 'b' }; yield { id: 'c' }; } } });
  const filledRow = loaderRow(filled.body);
  assert.equal(filledRow.status, 'complete');
  assert.equal(filledRow.found, 3);
  assert.match(filledRow.reason, /3 entrada/);

  const missing = await inventoryPayload({ ...base, loader: null });
  const missingRow = loaderRow(missing.body);
  assert.equal(missingRow.status, 'unavailable');
  assert.equal(missingRow.reason, 'sin-cargador');
  assert.equal(missing.body.complete, true, 'loader ausente es una fuente opcional no disponible');

  const syncError = await inventoryPayload({
    ...base,
    loader: { entries: () => { throw Object.assign(new Error('fallo síncrono'), { code: 'E_SYNC' }); } },
  });
  const syncRow = loaderRow(syncError.body);
  assert.equal(syncRow.status, 'error');
  assert.equal(syncRow.reason, 'E_SYNC');
  assert.equal(syncError.body.coverage.categories.error.includes('loader'), true);

  const asyncError = await inventoryPayload({
    ...base,
    loader: {
      entries: async function* entries() {
        yield { id: 'primera' };
        throw Object.assign(new Error('fallo al enumerar'), { code: 'E_ENUM' });
      },
    },
  });
  const asyncRow = loaderRow(asyncError.body);
  assert.equal(asyncRow.status, 'error');
  assert.equal(asyncRow.reason, 'E_ENUM');
  assert.equal(asyncError.body.complete, false);

  const wrongShape = await inventoryPayload({ ...base, loader: { entries: () => 42 } });
  const shapeRow = loaderRow(wrongShape.body);
  assert.equal(shapeRow.status, 'error');
  assert.equal(shapeRow.reason, 'loader-shape');
});

test('B-02: inventoryCoverage clasifica por sí sola las cinco categorías y distingue lo opcional de lo crítico', () => {
  const coverage = inventoryCoverage({
    sources: [
      { id: 'state', status: 'complete', reason: '' },
      { id: 'filesystem-project', status: 'complete', reason: '' },
      { id: 'filesystem-view', status: 'complete', reason: '' },
      { id: 'skills-registry', status: 'complete', reason: '' },
      { id: 'loader', status: 'unavailable', reason: 'sin-cargador' },
      { id: 'sessions', status: 'unavailable', reason: 'sin-servicio' },
      { id: 'hermes-legacy', status: 'unavailable', reason: 'outside-dsh-home' },
      { id: 'builtin-asar', status: 'unavailable', reason: 'opaque-container' },
    ],
    truncated: false,
  });
  assert.equal(coverage.complete, true);
  assert.deepEqual(coverage.categories.complete.sort(), ['filesystem-project', 'filesystem-view', 'skills-registry', 'state']);
  assert.deepEqual(coverage.categories.unavailable.sort(), ['loader', 'sessions']);
  assert.deepEqual(coverage.categories.notConsulted, ['hermes-legacy']);
  assert.deepEqual(coverage.categories.opaque, ['builtin-asar']);
  assert.equal(coverage.counts.total, 8);

  const critical = inventoryCoverage({ sources: [
    { id: 'state', status: 'complete' },
    { id: 'filesystem-project', status: 'error', reason: 'EACCES' },
    { id: 'filesystem-view', status: 'complete' },
    { id: 'skills-registry', status: 'complete' },
  ] });
  assert.equal(critical.complete, false);
  assert.equal(critical.criticalMissing.includes('filesystem-project'), true);
  assert.equal(critical.categories.error.includes('filesystem-project'), true);
});

test('B-04: el selector recibe registrable/motivo según hostCwd, sin aceptar rutas del cliente como identidad', async (t) => {
  const root = tempRoot(t, 'selector');
  const alpha = tempRoot(t, 'selector-alpha');
  const beta = tempRoot(t, 'selector-beta');
  const registry = registryOf([
    { id: 'ws-alpha', path: alpha, title: 'alpha' },
    { id: 'ws-beta', path: beta, title: 'beta' },
  ]);
  const skills = fakeSkills([]);

  const same = await projectsPayload({ root, registry, skills, hostCwd: alpha, now: NOW });
  assert.equal(same.status, 200);
  const alphaRow = same.body.discovered.find((row) => row.workspaceId === 'ws-alpha');
  const betaRow = same.body.discovered.find((row) => row.workspaceId === 'ws-beta');
  assert.equal(alphaRow?.registrable, true);
  assert.equal(alphaRow?.matchesHostCwd, true);
  assert.equal(betaRow?.registrable, false, 'un workspace de otra carpeta no es registrable desde la sesión');
  assert.equal(betaRow?.matchesHostCwd, false);
  assert.equal(betaRow?.blockedCode, 'identity-from-client');
  assert.match(betaRow?.blockedReason ?? '', /no coincide con el cwd de la sesión/i);
  assert.equal(betaRow?.availability, 'ok', 'sigue visible con su disponibilidad real y advertencia');

  // El query `cwd` no se convierte en identidad: aunque el cliente pida beta, manda hostCwd.
  const forged = await projectsPayload({ root, registry, skills, hostCwd: alpha, cwd: beta, now: NOW });
  assert.equal(forged.status, 200);
  assert.equal(forged.body.current.cwd, alpha.replace(/\\/g, '/'), 'current sale del hostCwd');
  assert.equal(forged.body.discovered.find((row) => row.workspaceId === 'ws-beta')?.registrable, false);

  // Windows no distingue mayúsculas/minúsculas en la ruta canónica.
  const upper = alpha.replace(/\\/g, '/').toUpperCase();
  const caseInsensitive = await projectsPayload({ root, registry, skills, hostCwd: upper, now: NOW });
  assert.equal(caseInsensitive.body.discovered.find((row) => row.workspaceId === 'ws-alpha')?.registrable, true);
  assert.equal(caseInsensitive.body.discovered.find((row) => row.workspaceId === 'ws-beta')?.registrable, false);

  // Sin sesión (hostCwd vacío) no hay identidad que imponer: ambos son registrables, pero se declara null.
  const noSession = await projectsPayload({ root, registry, skills, hostCwd: '', now: NOW });
  for (const row of noSession.body.discovered) {
    assert.equal(row.matchesHostCwd, null);
    assert.equal(row.registrable, true);
  }
});

test('B-04: un workspace descubierto sin carpeta disponible no es registrable y se explica', async (t) => {
  const root = tempRoot(t, 'unavailable-ws');
  const alpha = tempRoot(t, 'unavailable-alpha');
  const registry = registryOf([{ id: 'ws-missing', path: alpha, title: 'ausente', status: 'missing-dir' }]);
  const response = await projectsPayload({ root, registry, skills: fakeSkills([]), hostCwd: alpha, now: NOW });
  assert.equal(response.status, 200);
  const row = response.body.discovered.find((item) => item.workspaceId === 'ws-missing');
  assert.ok(row, 'el workspace sigue visible para explicar por qué no se puede registrar');
  assert.equal(row.availability, 'missing-dir');
  assert.equal(row.registrable, false);
  assert.equal(row.blockedCode, 'workspace-unavailable');
  assert.match(row.blockedReason, /no está disponible/i);
});

test('B-01/B-02: el inventario real persiste en el laboratorio aislado y projects lo refleja tras registrar', async (t) => {
  const root = tempRoot(t, 'persist');
  const project = tempRoot(t, 'persist-project');
  const registry = registryOf([{ id: 'ws-persist', path: project, title: 'persist' }]);
  const skills = fakeSkills([]);
  const before = await projectsPayload({ root, registry, skills, hostCwd: project, now: NOW });
  assert.equal(before.body.discovered.some((row) => row.workspaceId === 'ws-persist'), true);
  const registered = runAction({ root, action: 'register-project', actor: 'human', cwd: project, now: NOW });
  assert.equal(registered.ok, true, JSON.stringify(registered).slice(0, 300));
  const center = loadState(root);
  assert.equal(center.state.projects[registered.project.id]?.cwd, project.replace(/\\/g, '/'));
  const after = await projectsPayload({ root, registry, skills, hostCwd: project, now: NOW });
  assert.equal(after.status, 200);
  assert.equal(after.body.discovered.some((row) => row.workspaceId === 'ws-persist'), false, 'ya registrado no se ofrece como descubierto');
  assert.equal(after.body.projects.some((row) => row.projectId === registered.project.id), true);
  assert.equal(after.body.coverage.complete, true);
});

test('B-03/B-04: collectInventory sigue leyendo generadores sin mutar ni duplicar entradas', async (t) => {
  const root = tempRoot(t, 'collect');
  const project = tempRoot(t, 'collect-project');
  let enumerations = 0;
  const result = await collectInventory({
    readdir: () => [],
    readFile: () => '',
    stat: () => ({ isDirectory: () => false, isFile: () => false, size: 0 }),
    getLoaderEntries: () => {
      enumerations += 1;
      return (function* entries() {
        yield { id: 'uno' };
        yield { id: 'dos' };
      })();
    },
    listSkills: async () => ({ skills: [], complete: true }),
  }, { root, cwd: project, now: NOW, state: emptyState(NOW), dshHome: root, agentsHome: root, materializedRoot: root });
  assert.equal(enumerations, 1, 'el generador se consume una sola vez');
  const loader = result.sources.find((source) => source.id === 'loader');
  assert.equal(loader.status, 'complete');
  assert.equal(loader.found, 2);
  assert.equal(loader.reason, '2 entrada(s)');
  assert.equal(result.complete, true);
  assert.equal(projectIdFor(project).length > 0, true);
});
