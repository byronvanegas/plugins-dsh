/**
 * Canal de una petición HTTP admitida por DeepSeek Harness (browser vs api).
 *
 * En 0.2.x el adaptador llamaba a `connection.admit({headers})` y comparaba el peer devuelto con
 * `connection.browserPeer`: la cookie de navegador (v1) devolvía ese peer compartido y la cookie de
 * API (v2, canjeada en `/connect`) devolvía otro. En 0.3.x ese contrato cambió:
 *
 *   - El WebServer autentica la petición en `webserver/authorize` y entrega el `PeerScope` ya
 *     admitido al handler (`(req, res, peer)`); no hay que volver a llamar a `connection.admit`.
 *   - El `PeerScope` de 0.3.x **no distingue página de API**: `principal` es `owner` en ambos,
 *     `interactions` sólo gobierna streams de eventos ("does not grant business permissions") y
 *     `/connect?interactions=answer` permite a un peer de API declarar `answer`. No se usa.
 *   - Lo que sí distingue el canal es la **forma de la credencial que el Host ya verificó**:
 *       · cookie `dsh-desktop-session`       → proveedor privado del escritorio (sólo él la acepta
 *         y su valor nunca llega al renderer);
 *       · cookie `dsh-auth-<hash>` con valor `v1.*` → login de navegador (payload version 1);
 *       · cookie `dsh-auth-<hash>` con valor `v2.*` → conexión de API (`/connect`, payload version 2).
 *     El decoder del Host exige que el prefijo de versión coincida con el `version` firmado del
 *     payload, así que una cookie v2 no puede presentarse como v1 sin invalidar la firma.
 *
 * Cualquier forma desconocida se clasifica como `api` (fail-closed: puede leer, no escribe). Nunca
 * se concede el canal browser por el cuerpo, por una cabecera `actor` ni por `peer.interactions`.
 */
import { createHash } from 'node:crypto';

import { CHANNEL_API, CHANNEL_BROWSER } from './api.mjs';

/** Cookie del proveedor de autenticación privado del escritorio. */
export const DESKTOP_SESSION_COOKIE = 'dsh-desktop-session';
/** Prefijo de las cookies firmadas del proveedor de token (navegador y API). */
export const TOKEN_COOKIE_PREFIX = 'dsh-auth-';

/** Forma del secreto del escritorio (base64url de 32 bytes), igual que la exige su proveedor. */
const DESKTOP_SESSION_VALUE = /^[A-Za-z0-9_-]{43}$/u;

/** Cómo se reconoció el canal; útil para diagnóstico y pruebas, nunca llega a la respuesta HTTP. */
export const CHANNEL_PROOF_DESKTOP = 'desktop-session';
export const CHANNEL_PROOF_BROWSER = 'browser-session-v1';
export const CHANNEL_PROOF_API = 'api-session-v2';
export const CHANNEL_PROOF_UNKNOWN = 'unclassified';

/** Base64url sin relleno, igual que el `encodeBase64Url` del proveedor de token del Host. */
export function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function header(headers, name) {
  if (headers === null || headers === undefined) return undefined;
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
}

/** Pares `nombre=valor` de un `Cookie` header; mismo troceo que el proveedor de token del Host. */
export function cookiePairs(headerValue) {
  const pairs = [];
  for (const part of String(headerValue ?? '').split(';')) {
    const equals = part.indexOf('=');
    if (equals < 0) continue;
    pairs.push([part.slice(0, equals).trim(), part.slice(equals + 1).trim()]);
  }
  return pairs;
}

/**
 * Audiencia de la petición tal como la calcula el proveedor de token del Host:
 * `host` para HTTP y `origen` normalizado para HTTPS. Cadena vacía si el `Host` no sirve.
 */
export function requestAuthority(headers, protocol = 'http:') {
  const host = header(headers, 'host');
  if (typeof host !== 'string' || host === '' || /[\s/\\?#@]/u.test(host)) return '';
  const secure = protocol === 'https:';
  try {
    const url = new URL(`${secure ? 'https:' : 'http:'}//${host}`);
    return secure ? url.origin : url.host;
  } catch {
    return '';
  }
}

/** Nombre exacto de la cookie firmada para una autoridad, como lo genera el proveedor de token. */
export function tokenCookieName(authority) {
  if (typeof authority !== 'string' || authority === '') return '';
  return `${TOKEN_COOKIE_PREFIX}${encodeBase64Url(createHash('sha256').update(authority).digest())}`;
}

/**
 * Clasifica una petición que el Host ya admitió y cuyo peer entregó al handler.
 *
 * @param {{ headers?: object, protocol?: string }} [input]
 * @returns {{ channel: 'browser' | 'api', proof: string }}
 */
export function channelOfHostRequest({ headers = {}, protocol = 'http:' } = {}) {
  const cookieHeader = typeof headers?.get === 'function' ? headers.get('cookie') : header(headers, 'cookie');
  const pairs = cookiePairs(cookieHeader);
  const name = tokenCookieName(requestAuthority(headers, protocol === 'https:' ? 'https:' : 'http:'));
  const tokenValue = name === '' ? undefined : pairs.find(([candidate]) => candidate === name)?.[1];
  if (typeof tokenValue === 'string') {
    if (tokenValue.startsWith('v1.')) return { channel: CHANNEL_BROWSER, proof: CHANNEL_PROOF_BROWSER };
    if (tokenValue.startsWith('v2.')) return { channel: CHANNEL_API, proof: CHANNEL_PROOF_API };
  }
  if (pairs.some(([candidate, value]) => candidate === DESKTOP_SESSION_COOKIE && DESKTOP_SESSION_VALUE.test(value))) {
    return { channel: CHANNEL_BROWSER, proof: CHANNEL_PROOF_DESKTOP };
  }
  return { channel: CHANNEL_API, proof: CHANNEL_PROOF_UNKNOWN };
}

/**
 * Canal del contrato 0.2.x: el peer admitido es `connection.browserPeer` sólo cuando el Host
 * reconoció la credencial de navegador. Un id ausente no puede hacer coincidir dos peers.
 */
export function peerChannelOf(peer, browserPeer) {
  const id = typeof peer?.id === 'string' ? peer.id : '';
  const browserId = typeof browserPeer?.id === 'string' ? browserPeer.id : '';
  if (id === '' || browserId === '') return CHANNEL_API;
  return id === browserId ? CHANNEL_BROWSER : CHANNEL_API;
}
