/**
 * Compatibilidad de contrato DeepSeek Harness 0.2.x / 0.3.x (Fase A).
 *
 * - 0.3.x: el WebServer autentica en `webserver/authorize`, entrega el `PeerScope` como tercer
 *   argumento del handler y aplica la política `route.auth` por petición. El adaptador no debe
 *   llamar a `connection.admit` (en 0.3.x lee `connection.authentication` por el proxy traceable de
 *   Cordis y lanza `cannot get property "connection.authentication" without inject`).
 * - El canal browser/api se decide por la forma de la credencial que el Host verificó, nunca por
 *   `peer.interactions`.
 * - 0.2.x: se conserva la llamada a `connection.admit({headers})` y la comparación con
 *   `browserPeer`; los rechazos 401/403/503 mantienen su semántica HTTP.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { API_PREFIX } from '../lib/api.mjs';
import {
  DESKTOP_SESSION_COOKIE,
  channelOfHostRequest,
  peerChannelOf,
  requestAuthority,
  tokenCookieName,
} from '../lib/channel.mjs';
import { apply } from '../index.js';
import { centerFile } from '../lib/state.mjs';
import { candidate, tempRoot } from './helpers.mjs';

const HOST = '127.0.0.1:57238';
const ORIGIN = `http://${HOST}`;
const FOREIGN_HOST = '127.0.0.1:59999';
const AUTH_COOKIE = tokenCookieName(requestAuthority({ host: HOST }, 'http:'));

function cookieFor(version, { host = HOST, protocol = 'http:' } = {}) {
  const authority = requestAuthority({ host }, protocol);
  return `${tokenCookieName(authority)}=${version}.firma-de-prueba`;
}

function cookie(version, { host = HOST } = {}) {
  return cookieFor(version, { host, protocol: 'http:' });
}

function digest(root) {
  const file = centerFile(root);
  return existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing';
}

/**
 * Monta el plugin y garantiza la limpieza: desmonta los efectos registrados y borra la caja
 * temporal al terminar la prueba, aunque falle. Ninguna prueba deja recursos abiertos.
 */
function mount(t, { root, services = {}, protocol = 'http:' } = {}) {
  const routes = [];
  const cleanups = [];
  const ctx = {
    get: (key) => services[key],
    systemPrompt: { section: () => () => {} },
    tools: { register: () => {} },
    skills: { registerProvider: (callback) => { callback({ invalidate() {} }); return () => {}; } },
    effect: (callback) => {
      const off = callback();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject: (names, callback) => {
      assert.deepEqual(names, ['webServer']);
      callback({
        webServer: {
          register: (route) => {
            routes.push(route);
            return () => {};
          },
          getOrigin: () => ORIGIN,
          protocol,
        },
      });
    },
    workingDirectory: { get: () => '' },
    logger: { info: () => {}, warn: () => {} },
  };
  apply(ctx, { root, dshHome: join(root, 'dsh-home'), agentsHome: join(root, 'agents-home') });
  t.after(() => {
    for (const off of cleanups.reverse()) {
      try { off(); } catch {}
    }
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  });
  assert.equal(routes.length, 1, 'la API se registra una sola vez');
  return { route: routes[0] };
}

function dispatch(route, { method = 'GET', pathname = API_PREFIX, search = '', body = null, headers = {}, peer } = {}) {
  return new Promise((resolve, reject) => {
    const listeners = new Map();
    const req = {
      method,
      url: `${pathname}${search}`,
      headers: { host: HOST, ...headers },
      on(name, handler) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(handler);
        return req;
      },
    };
    const res = {
      statusCode: 0,
      payload: '',
      setHeader() {},
      end(value = '') {
        this.payload = String(value ?? '');
        try {
          resolve({ status: this.statusCode, body: this.payload === '' ? undefined : JSON.parse(this.payload) });
        } catch (error) {
          reject(error);
        }
      },
    };
    route.handler(req, res, peer);
    if (body !== null) {
      const chunk = Buffer.from(JSON.stringify(body), 'utf8');
      for (const callback of listeners.get('data') ?? []) callback(chunk);
    }
    for (const callback of listeners.get('end') ?? []) callback();
  });
}

function createBody(id, extra = {}) {
  return { action: 'create', payload: { ...candidate({ id }), operationId: `op-${id}`, ...extra } };
}

/** Servicios de un Host 0.3.x: `connection.authentication` presente y `admit` que lanza como en vivo. */
function modernServices() {
  const state = { admitCalls: 0 };
  const services = {
    workingDirectory: { get: () => '' },
    agents: { list: () => [] },
    'connection.authentication': { provider: 'token' },
    connection: {
      browserPeer: { id: 'peer-en-proceso', principal: { kind: 'owner' } },
      admit: () => {
        state.admitCalls += 1;
        throw new Error('cannot get property "connection.authentication" without inject');
      },
    },
  };
  return { services, state };
}

function ownerPeer(id = 'peer-admitido') {
  return { id, principal: { kind: 'owner' }, interactions: 'answer' };
}

function withHeaders(extra) {
  return { origin: ORIGIN, ...extra };
}

test('H030.1: route.auth declara políticas por ruta y método; lo dudoso es required', (t) => {
  const root = tempRoot('lsc-h030-policy');
  const { route } = mount(t, { root });
  assert.equal(typeof route.auth, 'function', 'la ruta declara su política de autenticación');
  const base = 'http://127.0.0.1:57238';
  assert.equal(route.auth({ method: 'GET', url: new URL(`${API_PREFIX}/health`, base) }), 'anonymous');
  assert.equal(route.auth({ method: 'HEAD', url: `${API_PREFIX}/capabilities` }), 'anonymous');
  assert.equal(route.auth({ method: 'POST', url: new URL(`${API_PREFIX}/health`, base) }), 'required');
  assert.equal(route.auth({ method: 'GET', url: new URL(`${API_PREFIX}/state`, base) }), 'required');
  assert.equal(route.auth({ method: 'POST', url: new URL(`${API_PREFIX}/state`, base) }), 'required');
  assert.equal(route.auth({ method: 'GET', url: new URL(`${API_PREFIX}/activity?limit=1`, base) }), 'required');
  assert.equal(route.auth({ method: 'GET', url: new URL('http://host/other/health') }), 'required');
  assert.equal(route.auth({ method: 'GET', url: 'http://[' }), 'required', 'URL ilegible no abre nada');
  assert.equal(route.auth({}), 'required');
  assert.equal(route.auth({ method: 'GET', url: new URL(`${API_PREFIX}/health`, base).href }), 'anonymous');
  assert.equal(route.auth({ url: new URL(`${API_PREFIX}/health`, base) }), 'required', 'sin método no es GET/HEAD');
  assert.equal(route.auth({ method: 'get', url: new URL(`${API_PREFIX}/health`, base) }), 'required', 'método exacto');
  assert.equal(route.auth({ method: 123, url: new URL(`${API_PREFIX}/health`, base) }), 'required');
});

test('H030.2: health y capabilities se sirven anónimos (GET/HEAD) también en un Host 0.3.x', async (t) => {
  const root = tempRoot('lsc-h030-anon');
  const { services, state } = modernServices();
  const { route } = mount(t, { root, services });
  const health = await dispatch(route, { pathname: `${API_PREFIX}/health` });
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.auth, 'host');
  const capabilities = await dispatch(route, { pathname: `${API_PREFIX}/capabilities` });
  assert.equal(capabilities.status, 200);
  assert.equal(capabilities.body.kind, 'capabilities');
  const head = await dispatch(route, { method: 'HEAD', pathname: `${API_PREFIX}/capabilities` });
  assert.equal(head.status, 200);
  assert.equal(head.body, undefined);
  assert.equal(state.admitCalls, 0, 'el contrato 0.3.x no llama a connection.admit');
});

test('H030.3: en 0.3.x una ruta protegida sin peer falla cerrada con 503 y no lee ni escribe', async (t) => {
  const root = tempRoot('lsc-h030-nopeer');
  const { services, state } = modernServices();
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const get = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: withHeaders({ cookie: cookie('v1') }) });
  assert.equal(get.status, 503);
  assert.equal(get.body.code, 'auth-unavailable');
  const post = await dispatch(route, {
    method: 'POST',
    body: createBody('sin-peer'),
    headers: withHeaders({ cookie: cookie('v1') }),
  });
  assert.equal(post.status, 503);
  assert.equal(post.body.code, 'auth-unavailable');
  assert.equal(digest(root), before, 'sin peer no se escribe nada');
  assert.equal(state.admitCalls, 0, 'tampoco cae al admit antiguo');
});

test('H030.4: desktop-session y cookie v1 obtienen canal browser (GET y POST con escritura)', async (t) => {
  const root = tempRoot('lsc-h030-browser');
  const { services, state } = modernServices();
  const { route } = mount(t, { root, services });
  // Escritorio: sin Origin (el shell lo borra), cookie privada del proveedor desktop.
  const desktop = await dispatch(route, {
    method: 'POST',
    body: createBody('desde-escritorio'),
    headers: { cookie: `${DESKTOP_SESSION_COOKIE}=${'a'.repeat(43)}` },
    peer: ownerPeer('peer-escritorio'),
  });
  assert.equal(desktop.status, 200, JSON.stringify(desktop.body));
  assert.equal(desktop.body.ok, true);
  // Navegador: login del Host, cookie firmada v1 para esta autoridad.
  const browser = await dispatch(route, {
    pathname: `${API_PREFIX}/state`,
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer('peer-navegador'),
  });
  assert.equal(browser.status, 200);
  assert.equal(browser.body.ok, true);
  // State POST (open es lectura con compuerta de canal) por cookie v1.
  const statePost = await dispatch(route, {
    method: 'POST',
    body: { action: 'open', payload: {} },
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer('peer-navegador'),
  });
  assert.equal(statePost.status, 200, JSON.stringify(statePost.body));
  // Segundo POST de escritura por v1.
  const created = await dispatch(route, {
    method: 'POST',
    body: createBody('desde-navegador'),
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer('peer-navegador'),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.notEqual(digest(root), 'missing', 'la escritura autorizada persiste en el almacén');
  assert.equal(state.admitCalls, 0);
});

test('H030.5: cookie v2 es canal api aunque el peer declare interactions=answer: lee, no escribe', async (t) => {
  const root = tempRoot('lsc-h030-api');
  const { services, state } = modernServices();
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const peer = ownerPeer('peer-api');
  assert.equal(peer.interactions, 'answer');
  const get = await dispatch(route, {
    pathname: `${API_PREFIX}/state`,
    headers: withHeaders({ cookie: cookie('v2') }),
    peer,
  });
  assert.equal(get.status, 200, JSON.stringify(get.body));
  const write = await dispatch(route, {
    method: 'POST',
    body: createBody('desde-api'),
    headers: withHeaders({ cookie: cookie('v2') }),
    peer,
  });
  assert.equal(write.status, 403);
  assert.equal(write.body.code, 'api-peer-restricted');
  const statePost = await dispatch(route, {
    method: 'POST',
    body: { action: 'open', payload: {} },
    headers: withHeaders({ cookie: cookie('v2') }),
    peer,
  });
  assert.equal(statePost.status, 403);
  assert.equal(statePost.body.code, 'api-peer-restricted');
  assert.equal(digest(root), before, 'el peer de API no escribe ni un byte');
  assert.equal(state.admitCalls, 0);
});

test('H030.6: credencial de otra autoridad o forma desconocida se clasifica api (fail-closed)', async (t) => {
  const root = tempRoot('lsc-h030-unknown');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const otherAuthority = await dispatch(route, {
    method: 'POST',
    body: createBody('otra-autoridad'),
    headers: withHeaders({ cookie: cookie('v1', { host: FOREIGN_HOST }) }),
    peer: ownerPeer(),
  });
  assert.equal(otherAuthority.status, 403);
  assert.equal(otherAuthority.body.code, 'api-peer-restricted');
  const unknown = await dispatch(route, {
    method: 'POST',
    body: createBody('forma-desconocida'),
    headers: withHeaders({ cookie: 'otra-cookie=1' }),
    peer: ownerPeer(),
  });
  assert.equal(unknown.status, 403);
  assert.equal(unknown.body.code, 'api-peer-restricted');
  assert.equal(digest(root), before, 'ningún intento deja escritura');
});

test('H030.7: peer inválido, principal ausente o no-owner se rechaza sin efectos', async (t) => {
  const root = tempRoot('lsc-h030-peer');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const cases = [
    [{ id: 'peer-x' }, 403, 'forbidden', 'principal ausente'],
    [{ id: 'peer-x', principal: null }, 403, 'forbidden', 'principal null'],
    [{ id: 'peer-x', principal: {} }, 403, 'forbidden', 'principal sin kind'],
    [{ id: 'peer-x', principal: { kind: 'guest' }, interactions: 'answer' }, 403, 'forbidden', 'no owner'],
    [{ id: 123, principal: { kind: 'owner' } }, 503, 'auth-unavailable', 'id no string'],
    [{ id: '   ', principal: { kind: 'owner' } }, 503, 'auth-unavailable', 'id en blanco'],
    [{ principal: { kind: 'owner' } }, 503, 'auth-unavailable', 'sin id'],
    [{}, 503, 'auth-unavailable', 'peer vacío'],
  ];
  for (const [peer, status, code, label] of cases) {
    const response = await dispatch(route, {
      pathname: `${API_PREFIX}/state`,
      headers: withHeaders({ cookie: cookie('v1') }),
      peer,
    });
    assert.equal(response.status, status, label);
    assert.equal(response.body.code, code, label);
  }
  for (const peer of [{ id: 123, principal: { kind: 'owner' } }, { id: 'peer-x', principal: { kind: 'guest' } }]) {
    const write = await dispatch(route, {
      method: 'POST',
      body: createBody('peer-invalido'),
      headers: withHeaders({ cookie: cookie('v1') }),
      peer,
    });
    assert.ok(write.status === 403 || write.status === 503);
    assert.equal(digest(root), before, 'un peer inválido no escribe');
  }
});

test('H030.8: en 0.3.x el peer objeto manda aunque no haya connection.authentication visible', async (t) => {
  const root = tempRoot('lsc-h030-peer-first');
  const services = { workingDirectory: { get: () => '' }, agents: { list: () => [] } };
  const { route } = mount(t, { root, services });
  const get = await dispatch(route, {
    pathname: `${API_PREFIX}/state`,
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer('peer-host-moderno'),
  });
  assert.equal(get.status, 200, JSON.stringify(get.body));
});

test('H030.9: sin connection el plugin activa, sirve health/capabilities y protege datos con 503', async (t) => {
  const root = tempRoot('lsc-h030-noconn');
  const { route } = mount(t, { root, services: { workingDirectory: { get: () => '' }, agents: { list: () => [] } } });
  const before = digest(root);
  const health = await dispatch(route, { pathname: `${API_PREFIX}/health` });
  assert.equal(health.status, 200);
  assert.equal(health.body.auth, 'unavailable');
  const capabilities = await dispatch(route, { pathname: `${API_PREFIX}/capabilities` });
  assert.equal(capabilities.status, 200);
  const state = await dispatch(route, { pathname: `${API_PREFIX}/state` });
  assert.equal(state.status, 503);
  assert.equal(state.body.code, 'auth-unavailable');
  const post = await dispatch(route, { method: 'POST', body: createBody('sin-connection') });
  assert.equal(post.status, 503);
  assert.equal(post.body.code, 'auth-unavailable');
  assert.equal(digest(root), before, 'sin connection no se escribe nada');
});

test('H030.10: 0.2.x conserva admit + browserPeer y la semántica 401/403/503', async (t) => {
  const root = tempRoot('lsc-h030-legacy');
  const browserPeer = { id: 'peer-navegador', principal: { kind: 'owner' } };
  const operatorPeer = { id: 'peer-operador', principal: { kind: 'owner' } };
  let mode = 'browser';
  const services = {
    workingDirectory: { get: () => '' },
    agents: { list: () => [] },
    connection: {
      browserPeer,
      admit: ({ headers }) => {
        if (mode === 'untrusted') return { rejection: 403 };
        if (mode === 'unavailable') return { rejection: 503 };
        if (mode === 'legacy-401') return { rejection: 401 };
        if (mode === 'no-peer') return {};
        const raw = String(headers?.cookie ?? '');
        if (raw === '') return { rejection: 401 };
        return { peer: raw === 'api' ? operatorPeer : browserPeer };
      },
    },
  };
  const { route } = mount(t, { root, services });
  const browserWrite = await dispatch(route, {
    method: 'POST',
    body: createBody('legacy-browser'),
    headers: { cookie: 'navegador' },
  });
  assert.equal(browserWrite.status, 200, JSON.stringify(browserWrite.body));
  const apiRead = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'api' } });
  assert.equal(apiRead.status, 200);
  const beforeApiWrite = digest(root);
  const apiWrite = await dispatch(route, {
    method: 'POST',
    body: createBody('legacy-api'),
    headers: { cookie: 'api' },
  });
  assert.equal(apiWrite.status, 403);
  assert.equal(apiWrite.body.code, 'api-peer-restricted');
  assert.equal(digest(root), beforeApiWrite, 'el canal api de 0.2.x tampoco escribe');
  for (const [nextMode, status, code] of [
    ['legacy-401', 401, 'unauthorized'],
    ['untrusted', 403, 'forbidden'],
    ['unavailable', 503, 'auth-unavailable'],
  ]) {
    mode = nextMode;
    const response = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
    assert.equal(response.status, status, nextMode);
    assert.equal(response.body.code, code, nextMode);
  }
  mode = 'no-peer';
  const noPeer = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
  assert.equal(noPeer.status, 503);
});

test('H030.11: chan.mjs — autoridad, cookie de token y clasificación', () => {
  assert.equal(requestAuthority({ host: HOST }, 'http:'), HOST);
  assert.equal(requestAuthority({ host: 'panel.local:8443' }, 'https:'), 'https://panel.local:8443');
  assert.equal(requestAuthority({ host: 'panel.local:443' }, 'https:'), 'https://panel.local');
  assert.equal(requestAuthority({ host: 'bad host' }, 'http:'), '');
  assert.equal(requestAuthority({}, 'http:'), '');
  assert.equal(AUTH_COOKIE.startsWith('dsh-auth-'), true);
  assert.equal(AUTH_COOKIE.length, 'dsh-auth-'.length + 43);
  assert.deepEqual(channelOfHostRequest({ headers: { host: HOST, cookie: `${AUTH_COOKIE}=v1.firma` } }), {
    channel: 'browser',
    proof: 'browser-session-v1',
  });
  assert.deepEqual(channelOfHostRequest({ headers: { host: HOST, cookie: `${AUTH_COOKIE}=v2.firma` } }), {
    channel: 'api',
    proof: 'api-session-v2',
  });
  assert.deepEqual(channelOfHostRequest({ headers: new Headers({ host: HOST, cookie: `${AUTH_COOKIE}=v1.firma` }) }), {
    channel: 'browser',
    proof: 'browser-session-v1',
  });
  assert.deepEqual(channelOfHostRequest({ headers: { cookie: `${DESKTOP_SESSION_COOKIE}=${'a'.repeat(43)}` } }), {
    channel: 'browser',
    proof: 'desktop-session',
  });
  assert.deepEqual(channelOfHostRequest({ headers: { cookie: `${DESKTOP_SESSION_COOKIE}=demasiado-corto` } }), {
    channel: 'api',
    proof: 'unclassified',
  });
  // v2 con desktop-session delante: el proveedor de token va primero y admitió v2 → api.
  assert.equal(
    channelOfHostRequest({ headers: { host: HOST, cookie: `${DESKTOP_SESSION_COOKIE}=${'a'.repeat(43)}; ${AUTH_COOKIE}=v2.firma` } }).channel,
    'api',
  );
  // v1 de otra autoridad no vale para esta.
  assert.deepEqual(
    channelOfHostRequest({ headers: { host: HOST, cookie: cookie('v1', { host: FOREIGN_HOST }) } }),
    { channel: 'api', proof: 'unclassified' },
  );
  assert.equal(peerChannelOf({ id: 'a' }, { id: 'a' }), 'browser');
  assert.equal(peerChannelOf({ id: 'a' }, { id: 'b' }), 'api');
  assert.equal(peerChannelOf({ id: '' }, { id: '' }), 'api', 'ids vacíos no coinciden por accidente');
  assert.equal(peerChannelOf({}, {}), 'api');
  assert.equal(peerChannelOf({ id: 'a' }, { id: 42 }), 'api');
  assert.equal(peerChannelOf({ id: 42 }, { id: 'a' }), 'api');
});

test('H030.12: cookies duplicadas — precedencia del primer par, como el parser del Host', async (t) => {
  const unitBrowser = channelOfHostRequest({
    headers: { host: HOST, cookie: `${AUTH_COOKIE}=v1.firma; ${AUTH_COOKIE}=v2.firma` },
  });
  assert.deepEqual(unitBrowser, { channel: 'browser', proof: 'browser-session-v1' });
  const unitApi = channelOfHostRequest({
    headers: { host: HOST, cookie: `${AUTH_COOKIE}=v2.firma; ${AUTH_COOKIE}=v1.firma` },
  });
  assert.deepEqual(unitApi, { channel: 'api', proof: 'api-session-v2' });

  const root = tempRoot('lsc-h030-dup');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const beforeBrowser = digest(root);
  const browser = await dispatch(route, {
    method: 'POST',
    body: createBody('dup-browser'),
    headers: withHeaders({ cookie: `${AUTH_COOKIE}=v1.firma; ${AUTH_COOKIE}=v2.firma` }),
    peer: ownerPeer(),
  });
  assert.equal(browser.status, 200, JSON.stringify(browser.body));
  assert.notEqual(digest(root), beforeBrowser);
  const beforeApi = digest(root);
  const api = await dispatch(route, {
    method: 'POST',
    body: createBody('dup-api'),
    headers: withHeaders({ cookie: `${AUTH_COOKIE}=v2.firma; ${AUTH_COOKIE}=v1.firma` }),
    peer: ownerPeer(),
  });
  assert.equal(api.status, 403);
  assert.equal(api.body.code, 'api-peer-restricted');
  assert.equal(digest(root), beforeApi, 'el orden v2-primero no escribe');
  const read = await dispatch(route, {
    pathname: `${API_PREFIX}/state`,
    headers: withHeaders({ cookie: `${AUTH_COOKIE}=v2.firma; ${AUTH_COOKIE}=v1.firma` }),
    peer: ownerPeer(),
  });
  assert.equal(read.status, 200);
});

test('H030.13: autoridades mezcladas — sólo cuenta la cookie de la autoridad de la petición', async (t) => {
  assert.equal(
    channelOfHostRequest({ headers: { host: HOST, cookie: `${cookie('v1', { host: FOREIGN_HOST })}; ${cookie('v2')}` } }).channel,
    'api',
  );
  assert.equal(
    channelOfHostRequest({ headers: { host: HOST, cookie: `${cookie('v2', { host: FOREIGN_HOST })}; ${cookie('v1')}` } }).channel,
    'browser',
  );

  const root = tempRoot('lsc-h030-mixed');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const beforeApi = digest(root);
  const api = await dispatch(route, {
    method: 'POST',
    body: createBody('mixed-api'),
    headers: withHeaders({ cookie: `${cookie('v1', { host: FOREIGN_HOST })}; ${cookie('v2')}` }),
    peer: ownerPeer(),
  });
  assert.equal(api.status, 403);
  assert.equal(api.body.code, 'api-peer-restricted');
  assert.equal(digest(root), beforeApi);
  const beforeBrowser = digest(root);
  const browser = await dispatch(route, {
    method: 'POST',
    body: createBody('mixed-browser'),
    headers: withHeaders({ cookie: `${cookie('v2', { host: FOREIGN_HOST })}; ${cookie('v1')}` }),
    peer: ownerPeer(),
  });
  assert.equal(browser.status, 200, JSON.stringify(browser.body));
  assert.notEqual(digest(root), beforeBrowser);
});

test('H030.14: protocolos HTTP y HTTPS — la cookie se ata al origen del listener', async (t) => {
  assert.equal(
    channelOfHostRequest({
      headers: { host: 'panel.local:8443', cookie: `${tokenCookieName(requestAuthority({ host: 'panel.local:8443' }, 'https:'))}=v1.firma` },
      protocol: 'https:',
    }).channel,
    'browser',
  );
  assert.equal(
    channelOfHostRequest({
      headers: { host: 'panel.local:8443', cookie: `${tokenCookieName(requestAuthority({ host: 'panel.local:8443' }, 'https:'))}=v1.firma` },
      protocol: 'http:',
    }).channel,
    'api',
    'la cookie https no vale en http',
  );
  assert.equal(
    channelOfHostRequest({
      headers: { host: 'panel.local:8443', cookie: `${tokenCookieName(requestAuthority({ host: 'panel.local:443' }, 'https:'))}=v2.firma` },
      protocol: 'https:',
    }).channel,
    'api',
  );

  const root = tempRoot('lsc-h030-https');
  const { services } = modernServices();
  const { route } = mount(t, { root, services, protocol: 'https:' });
  const before = digest(root);
  const browser = await dispatch(route, {
    method: 'POST',
    body: createBody('https-browser'),
    headers: withHeaders({ cookie: cookieFor('v1', { protocol: 'https:' }) }),
    peer: ownerPeer(),
  });
  assert.equal(browser.status, 200, JSON.stringify(browser.body));
  assert.notEqual(digest(root), before);
  const beforeApi = digest(root);
  const api = await dispatch(route, {
    method: 'POST',
    body: createBody('https-api'),
    headers: withHeaders({ cookie: cookieFor('v2', { protocol: 'https:' }) }),
    peer: ownerPeer(),
  });
  assert.equal(api.status, 403);
  assert.equal(api.body.code, 'api-peer-restricted');
  const wrongProtocol = await dispatch(route, {
    method: 'POST',
    body: createBody('https-http-cookie'),
    headers: withHeaders({ cookie: cookieFor('v1', { protocol: 'http:' }) }),
    peer: ownerPeer(),
  });
  assert.equal(wrongProtocol.status, 403);
  assert.equal(wrongProtocol.body.code, 'api-peer-restricted');
  assert.equal(digest(root), beforeApi, 'cookies de otro protocolo no escriben');
});

test('H030.15: moderno sin peer con admit antiguo funcional sigue en 503 sin fallback', async (t) => {
  const root = tempRoot('lsc-h030-modern-noadmit');
  const { services } = modernServices();
  let legacyCalls = 0;
  services.connection.admit = () => {
    legacyCalls += 1;
    return { peer: { id: 'peer-legacy', principal: { kind: 'owner' } } };
  };
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const get = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: withHeaders({ cookie: cookie('v1') }) });
  assert.equal(get.status, 503);
  assert.equal(get.body.code, 'auth-unavailable');
  const post = await dispatch(route, {
    method: 'POST',
    body: createBody('sin-peer-moderno'),
    headers: withHeaders({ cookie: cookie('v1') }),
  });
  assert.equal(post.status, 503);
  assert.equal(post.body.code, 'auth-unavailable');
  assert.equal(legacyCalls, 0, 'no debe llamar al admit antiguo aunque funcione');
  assert.equal(digest(root), before, 'sin peer no escribe');
  const health = await dispatch(route, { pathname: `${API_PREFIX}/health` });
  assert.equal(health.status, 200);
  assert.equal(health.body.auth, 'host');
});

test('H030.16: rechazos 0.2.x desconocidos se traducen a 503 y no escriben', async (t) => {
  const root = tempRoot('lsc-h030-legacy-unknown');
  let rejection = 500;
  const services = {
    workingDirectory: { get: () => '' },
    agents: { list: () => [] },
    connection: {
      browserPeer: { id: 'peer-navegador', principal: { kind: 'owner' } },
      admit: () => ({ rejection }),
    },
  };
  const { route } = mount(t, { root, services });
  for (const value of [400, 418, 429, 500, 'x', null]) {
    rejection = value;
    const response = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
    assert.equal(response.status, 503, `rejection ${String(value)}`);
    assert.equal(response.body.code, 'auth-unavailable', `rejection ${String(value)}`);
  }
  const before = digest(root);
  rejection = 500;
  const write = await dispatch(route, {
    method: 'POST',
    body: createBody('rechazo-desconocido'),
    headers: { cookie: 'x' },
  });
  assert.equal(write.status, 503);
  assert.equal(write.body.code, 'auth-unavailable');
  assert.equal(digest(root), before);
});

test('H030.17: connection sin admit y browserPeer/peer inválidos en 0.2.x fallan cerrados', async (t) => {
  const root = tempRoot('lsc-h030-legacy-shapes');
  const { route } = mount(t, {
    root,
    services: {
      workingDirectory: { get: () => '' },
      agents: { list: () => [] },
      connection: { browserPeer: { id: 'b', principal: { kind: 'owner' } } },
    },
  });
  const beforeNoAdmit = digest(root);
  const health = await dispatch(route, { pathname: `${API_PREFIX}/health` });
  assert.equal(health.status, 200);
  assert.equal(health.body.auth, 'host');
  const state = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
  assert.equal(state.status, 503);
  assert.equal(state.body.code, 'auth-unavailable');
  const post = await dispatch(route, { method: 'POST', body: createBody('sin-admit'), headers: { cookie: 'x' } });
  assert.equal(post.status, 503);
  assert.equal(post.body.code, 'auth-unavailable');
  assert.equal(digest(root), beforeNoAdmit);

  const root2 = tempRoot('lsc-h030-legacy-browserpeer');
  const peer = { id: 'peer-legacy', principal: { kind: 'owner' } };
  let reply = { peer };
  let browserPeer = undefined;
  const { route: route2 } = mount(t, {
    root: root2,
    services: {
      workingDirectory: { get: () => '' },
      agents: { list: () => [] },
      connection: {
        get browserPeer() { return browserPeer; },
        admit: () => reply,
      },
    },
  });
  for (const variant of [undefined, null, {}, { id: '' }, { id: '   ' }, { id: 42 }]) {
    browserPeer = variant;
    reply = { peer };
    const before = digest(root2);
    const read = await dispatch(route2, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
    assert.equal(read.status, 200, JSON.stringify(variant));
    const write = await dispatch(route2, {
      method: 'POST',
      body: createBody('browserpeer-invalido'),
      headers: { cookie: 'x' },
    });
    assert.equal(write.status, 403, JSON.stringify(variant));
    assert.equal(write.body.code, 'api-peer-restricted');
    assert.equal(digest(root2), before, 'browserPeer inválido no concede browser');
  }
  browserPeer = { id: 'peer-legacy', principal: { kind: 'owner' } };
  reply = { peer: { id: '', principal: { kind: 'owner' } } };
  const noId = await dispatch(route2, {
    method: 'POST',
    body: createBody('legacy-sin-id'),
    headers: { cookie: 'x' },
  });
  assert.equal(noId.status, 503);
  assert.equal(noId.body.code, 'auth-unavailable');
  reply = { peer: { principal: { kind: 'owner' } } };
  const noId2 = await dispatch(route2, { pathname: `${API_PREFIX}/state`, headers: { cookie: 'x' } });
  assert.equal(noId2.status, 503);
  assert.equal(noId2.body.code, 'auth-unavailable');
  reply = { peer };
  const beforeWrite = digest(root2);
  const writeOk = await dispatch(route2, {
    method: 'POST',
    body: createBody('legacy-browser-valido'),
    headers: { cookie: 'x' },
  });
  assert.equal(writeOk.status, 200, JSON.stringify(writeOk.body));
  assert.notEqual(digest(root2), beforeWrite);
});

test('H030.18: variantes de URL y políticas anónimas — sólo health/capabilities GET/HEAD', async (t) => {
  const root = tempRoot('lsc-h030-urls');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const before = digest(root);
  const base = 'http://127.0.0.1:57238';
  for (const method of ['GET', 'HEAD']) {
    for (const path of [`${API_PREFIX}/health`, `${API_PREFIX}/capabilities`, `${API_PREFIX}/health?x=1`, `${API_PREFIX}/capabilities?y=2`]) {
      assert.equal(route.auth({ method, url: new URL(path, base) }), 'anonymous', `${method} ${path}`);
    }
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.equal(route.auth({ method, url: new URL(`${API_PREFIX}/health`, base) }), 'required', method);
    assert.equal(route.auth({ method, url: new URL(`${API_PREFIX}/capabilities`, base) }), 'required', method);
  }
  for (const path of [
    `${API_PREFIX}/health/`,
    `${API_PREFIX}/HEALTH`,
    `${API_PREFIX}/capabilities/`,
    `${API_PREFIX}/health/../state`,
    `${API_PREFIX}/health/../../api/state`,
    `${API_PREFIX}`,
    `${API_PREFIX}/state`,
    `/other${API_PREFIX}/health`,
  ]) {
    assert.equal(route.auth({ method: 'GET', url: new URL(path, base) }), 'required', path);
  }
  assert.equal(route.auth({ method: 'GET', url: 'http://[' }), 'required');
  assert.equal(route.auth({ method: 'GET', url: new URL(`${API_PREFIX}/health`, base).href }), 'anonymous');

  const headHealth = await dispatch(route, { method: 'HEAD', pathname: `${API_PREFIX}/health` });
  assert.equal(headHealth.status, 200);
  assert.equal(headHealth.body, undefined);
  const queried = await dispatch(route, { pathname: `${API_PREFIX}/health`, search: '?x=1' });
  assert.equal(queried.status, 200);
  assert.equal(queried.body.ok, true);
  const capabilities = await dispatch(route, { pathname: `${API_PREFIX}/capabilities` });
  assert.equal(capabilities.status, 200);
  assert.equal(capabilities.body.kind, 'capabilities');

  // Nada de esto se sirve antes de la admisión: sin peer, 503; con peer, ruta real.
  const traversalNoPeer = await dispatch(route, {
    pathname: `${API_PREFIX}/health/../state`,
    headers: withHeaders({ cookie: cookie('v1') }),
  });
  assert.equal(traversalNoPeer.status, 503);
  const traversalPeer = await dispatch(route, {
    pathname: `${API_PREFIX}/health/../state`,
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer(),
  });
  assert.equal(traversalPeer.status, 200);
  const slashHealth = await dispatch(route, {
    pathname: `${API_PREFIX}/health/`,
    headers: withHeaders({ cookie: cookie('v1') }),
    peer: ownerPeer(),
  });
  assert.equal(slashHealth.status, 404);
  const postHealthNoPeer = await dispatch(route, { method: 'POST', pathname: `${API_PREFIX}/health`, body: {} });
  assert.equal(postHealthNoPeer.status, 503);
  assert.equal(digest(root), before, 'las variantes de URL y las rutas anónimas no escriben');
});

test('H030.19: headers, actor y cuerpo no falsifican el canal (0.3.x y 0.2.x)', async (t) => {
  const root = tempRoot('lsc-h030-forgery');
  const { services } = modernServices();
  const { route } = mount(t, { root, services });
  const forgedHeaders = withHeaders({
    cookie: cookie('v2'),
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'https',
    'x-lifecode-channel': 'browser',
    actor: 'human',
    'x-actor': 'human',
    'sec-fetch-site': 'same-origin',
    referer: ORIGIN,
    'x-dsh-desktop-session': 'a'.repeat(43),
  });
  const before = digest(root);
  const read = await dispatch(route, { pathname: `${API_PREFIX}/state`, headers: forgedHeaders, peer: ownerPeer('peer-api') });
  assert.equal(read.status, 200);
  const write = await dispatch(route, {
    method: 'POST',
    body: { ...createBody('falsificado', { channel: 'browser', actor: 'human' }), channel: 'browser', actor: 'human' },
    headers: forgedHeaders,
    peer: ownerPeer('peer-api'),
  });
  assert.equal(write.status, 403);
  assert.equal(write.body.code, 'api-peer-restricted');
  assert.equal(digest(root), before, 'los headers y el cuerpo no convierten api en browser');

  const unknownHeaders = withHeaders({
    cookie: 'inventada=1',
    'x-forwarded-host': 'evil.example',
    'x-lifecode-channel': 'browser',
    actor: 'human',
  });
  const unknownWrite = await dispatch(route, {
    method: 'POST',
    body: createBody('forma-desconocida', { channel: 'browser', role: 'owner' }),
    headers: unknownHeaders,
    peer: ownerPeer('peer-desconocido'),
  });
  assert.equal(unknownWrite.status, 403);
  assert.equal(unknownWrite.body.code, 'api-peer-restricted');
  assert.equal(digest(root), before);

  const root2 = tempRoot('lsc-h030-forgery-legacy');
  const browserPeer = { id: 'peer-navegador', principal: { kind: 'owner' } };
  const operatorPeer = { id: 'peer-operador', principal: { kind: 'owner' } };
  const { route: route2 } = mount(t, {
    root: root2,
    services: {
      workingDirectory: { get: () => '' },
      agents: { list: () => [] },
      connection: { browserPeer, admit: () => ({ peer: operatorPeer }) },
    },
  });
  const beforeLegacy = digest(root2);
  const legacyWrite = await dispatch(route2, {
    method: 'POST',
    body: createBody('falsificado-legacy', { channel: 'browser', actor: 'human' }),
    headers: {
      cookie: 'x',
      'x-lifecode-channel': 'browser',
      actor: 'human',
      'x-actor': 'human',
    },
  });
  assert.equal(legacyWrite.status, 403);
  assert.equal(legacyWrite.body.code, 'api-peer-restricted');
  assert.equal(digest(root2), beforeLegacy);
});
