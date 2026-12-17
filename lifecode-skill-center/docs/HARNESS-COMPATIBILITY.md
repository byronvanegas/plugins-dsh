# Harness compatibility: admission, peer and channel (0.2.x / 0.3.x)

This document records the contract evidence measured against the installed DeepSeek Harness
`0.3.0-rc.3` (`app.asar`, commit `4dc8703c334f…`) and the `0.2.2-rc.5` packages published on npm.
It is the reference for the version adapters in `index.js` (`admitRequest`) and `lib/channel.mjs`.

## 1. What broke in 0.3.x

The plugin was written against the 0.2.x connection contract:

1. It called `connection.admit({ headers })` on every HTTP request and compared the returned peer
   with `connection.browserPeer` to decide `browser` vs `api`.
2. In 0.3.0 `@deepseek-ai/dsh-client-connection` turned `connection.authentication` into a Cordis
   traceable subservice (`ConnectionAuthentication`, `new Service(ctx, 'connection.authentication')`).
   `HostConnectionService.admit()` delegates to it (`rpc-host.ts`: `this.authentication.authenticate`).
   Cordis `4.2.1` resolves traceable services against the **caller** context: calling `admit()` from
   a context that did not inject `connection.authentication` throws
   `cannot get property "connection.authentication" without inject`. The plugin caught that throw
   and answered `503 auth-unavailable`; the panel translates every `503` into
   `auth.unavailable` ("Este harness no ofrece el servicio de conexión…").
3. The peer model also changed: in 0.2.x `admit()` returned `connection.browserPeer` for the browser
   cookie. In 0.3.x each authentication provider creates its own `PeerScope` (`randomUUID()`), and
   `browserPeer` is reserved for in-process callers. Comparing peer ids could never say "browser"
   again: after fixing the admission call alone, every browser POST would become `api` →
   `403 api-peer-restricted`.

Both defects are fixed in Phase A.

## 2. Contract 0.3.x (measured)

| Topic | Contract in `0.3.0-rc.3` | Evidence |
|---|---|---|
| Route policy | `auth ?? 'required'` per route; may be a function `(request) => 'anonymous' \| 'required'` | `dsh-host-webserver/src/index.ts` |
| Admission | WebServer calls `webserver/authorize`; required routes receive an admitted `PeerScope` as the third handler argument `(req, res, peer)`; anonymous routes get no peer | `dsh-host-webserver/src/index.ts`, `dsh-client-connection/src/index.ts` |
| Connection service | `connection` exposes `admit()`, which delegates to the traceable `connection.authentication`; `browserPeer` is for in-process callers only | `dsh-client-connection/src/rpc-host.ts`, `authentication.ts` |
| Refusal semantics | `authenticate()` returns `{ peer }` or `{ rejection: 401 \| 403 \| 503 }` (`503` when providers are unavailable) | `dsh-client-connection/src/authentication.ts` |
| Peer | `PeerScope { id: randomUUID(), principal, interactions }`; `principal.kind` is `owner` | `dsh-client-connection/src/peer.ts`, `dsh-host-authentication-token/src/login-peers.ts`, `dsh-host-authentication-desktop/src/index.ts` |
| Credential forms | Browser login: signed cookie `dsh-auth-<base64url(sha256(authority))>` with value `v1.*`. API `/connect?token=…`: same cookie name with `v2.*`. Desktop shell: private `dsh-desktop-session` cookie whose value is a 43-char base64url secret | `dsh-host-authentication-token/src/browser-auth.ts` (`authorizeConnect`, `sessionCookie`, `requestAudience`, `cookieName`), `dsh-host-authentication-desktop/src/index.ts` |
| `interactions` | `'answer' \| 'none'`; documented as not granting business permissions, and `/connect?interactions=answer` lets an API operator declare `answer` | `dsh-typert-protocol/src/types.ts`, `browser-auth.ts:491-493` |

### Why `peer.interactions === 'answer'` is not a browser proof

`interactions` is the event-stream capability, not an authentication property. The token provider's
`authorizeConnect` accepts `?interactions=answer` on the API path and signs it into a `v2` cookie, so
an API peer can legitimately present `interactions: 'answer'`. The plugin therefore never reads
`peer.interactions` to choose the channel; it classifies the credential form the Host already
verified. Measured in the isolated lab: a `v2` cookie requested with `&interactions=answer` gets
`403 api-peer-restricted` on every mutation, exactly like a plain `v2` cookie.

## 3. Adapter design (explicit, per contract)

`admitRequest(ctx, req, { peer, registry })` in `index.js`:

1. **`peer` object present** → 0.3.x path (`admitModernPeer`). The WebServer already authenticated
   the request. The adapter requires a non-empty string `peer.id` (503 otherwise), checks
   `peer.principal.kind === 'owner'` (403 otherwise), and classifies the channel with
   `channelOfHostRequest()` from `lib/channel.mjs`. It never calls `connection.admit()`.
2. **No `peer`, but `connection.authentication` resolves** → 0.3.x host without a peer on a protected
   route: fail-closed `503 auth-unavailable`; it does not fall back to the old admission call.
3. **No `peer` and no `connection.authentication`** → 0.2.x path: `connection.admit({ headers })`,
   then `peerChannelOf(peer, connection.browserPeer)`. Rejections keep their HTTP meaning:
   `401 → 401 unauthorized`, `403 → 403 forbidden`, `503` (or any other) → `503 auth-unavailable`.
4. **No `connection`** → unchanged optional-service behavior: plugin activates, `health` answers
   `auth: "unavailable"`, `capabilities` still works, data routes answer `503 auth-unavailable`.

`route.auth = routeAuthPolicy(request)` is registered with the route. Only `GET`/`HEAD` of `health`
and `capabilities` are `anonymous`; every other method/path (including `POST` to `health`) is
`required`. A malformed URL or missing fields default to `required`. In 0.2.x the WebServer ignores
the extra field and the handler's own gate remains the only gate.

### Channel classification (`lib/channel.mjs`)

| Observation | Channel | Proof label |
|---|---|---|
| `dsh-auth-<sha256(authority)>` cookie with value starting `v1.` | browser | `browser-session-v1` |
| Same cookie name with value starting `v2.` | api | `api-session-v2` |
| `dsh-desktop-session` cookie with a 43-char base64url value (and no `v1`/`v2` token cookie for this authority) | browser | `desktop-session` |
| Anything else | api | `unclassified` |

The authority is computed exactly like `browser-auth.ts`'s `requestAudience`: `host` for HTTP,
normalized origin for HTTPS, computed from the `Host` header and the listener protocol. The cookie
name is `dsh-auth-` + unpadded base64url of `sha256(authority)`. The Host verifies the signature;
this adapter only reads the credential form. An unknown form is demoted to `api` (read-only),
never promoted to browser. The `channelProof` is kept in the admission result for diagnostics and
tests only; it never reaches HTTP responses.

## 4. Compatibility matrix

| Aspect | 0.2.x | 0.3.x |
|---|---|---|
| Admission call | `connection.admit({ headers })` | `PeerScope` passed by WebServer; `route.auth` policy |
| Browser identification | `peer.id === connection.browserPeer.id` | `v1` token cookie or `dsh-desktop-session` |
| API identification | admitted peer different from `browserPeer` | `v2` token cookie, or unclassified (fail-closed) |
| Missing credential | Host handler rejection `401`/`403` | WebServer `401` before handler; handler also fails closed |
| Missing `connection` service | activates; `health` 200 `auth: unavailable`; data 503 | activates; same handler behavior; WebServer rejects protected routes |
| Rejection mapping | 401→401, 403→403, 503→503 (`auth-unavailable`) | Host rejects before handler; missing peer→503 |
| `vendor.human-required`, `request-link.channel-required` | unchanged | unchanged; require `CHANNEL_BROWSER` |
| `engines.dsh` declared (RC3) | `>=0.2.0-0 <0.3.0-0 \|\| >=0.2.2-0 <0.3.0-0 \|\| >=0.3.0-0 <0.4.0-0` | verified for the declared lines; see C-02 below |

### C-02 — declared range measured with npm `semver` (resolved)

`engines.dsh` and `peerDependencies["@deepseek-ai/dsh-tools"]` both use the same range:

```text
>=0.2.0-0 <0.3.0-0 || >=0.2.2-0 <0.3.0-0 || >=0.3.0-0 <0.4.0-0
```

Measured with npm `semver` (Node 24 bundled):

| Version | Old `>=0.2.0-0 <0.3.0` | RC3 range | Evidence level |
|---|---|---|---|
| `0.2.0-rc.1` / `0.2.0-rc.2` | true | true | contract tests; dev `dsh-tools 0.2.0-rc.2` |
| `0.2.2-rc.5` | false | true | contract tests from published package source |
| `0.2.2` / `0.2.5` / `0.2.9` | true | true | declared 0.2.x line; no real binary on this host |
| `0.2.1-rc.5` | false | false | deliberately not declared (not verified) |
| `0.3.0-rc.1` / `0.3.0-rc.3` | false | true | `0.3.0-rc.3` real binary in isolated lab; `rc.1` follows line |
| `0.3.0` / `0.3.9` | false | true | declared 0.3.x line; future stable not individually tested |
| `0.4.0-rc.1` / `0.4.0` | false | false | excluded |
| `0.1.9` / `0.5.0` | false | false | excluded |

`@deepseek-ai/dsh-tools` versions audited: the `0.3.0-rc.3` package embedded in the installed
`app.asar` (`dsh/node_modules/@deepseek-ai/dsh-tools/package.json`) and the `0.2.0-rc.2` dev
dependency in `node_modules` (used by the 0.2.x adapter tests). The package ships no physical
`dependencies`; `dsh-tools` is a peer declared in the same range and pinned as a dev dependency.

The range is line-level compatibility, not a claim that every future patch was executed. Real
binary validation exists for Windows `0.3.0-rc.3`; `0.2.x` remains contract-validated. No
compatibility is declared for `0.2.1-*` or `0.4.x`.

## 5. Lab verification (0.3.0-rc.3, isolated copy)

Isolated `DSH_HOME` copy (no real profile or store touched), updated plugin copied into the lab
profile's `node_modules`, host started on `127.0.0.1:53111`.

| Probe | Result |
|---|---|
| Anonymous `GET /health`, `GET /capabilities` | `200` |
| Anonymous `GET /state`, `POST /state`, `POST /health` | `401` (WebServer) |
| Browser v1 cookie: health/capabilities/state/projects/workspaces/inventory/activity | `200` |
| Browser v1 cookie: `POST /state` (`open`) | `200` |
| Browser v1 cookie: `POST /state` (`register-project`) | `200`, project id `proyecto-laboratorio-10fe8117`, manifest UUID issued; store changed; project dir untouched |
| Browser v1 cookie: `POST /state` (`create` skill) | `200` (quality gate `evaluation-failed` belongs to skill content, not auth) |
| API v2 cookie: `GET` health/state/projects | `200` |
| API v2 cookie: `POST` open/create/register-project | `403 api-peer-restricted`; store digest unchanged |
| API v2 cookie with `interactions=answer`: `GET` state | `200` |
| API v2 cookie with `interactions=answer`: `POST` open/create/register-project | `403 api-peer-restricted`; store digest unchanged |
| Cookie with valid name but invalid value | `401` (Host rejects before handler) |

Reproduction of the original failure (before the fix) in the same lab: `GET /state`, `POST /state`,
`/workspaces`, `/projects`, `/inventory`, `/open` returned
`503 {"ok":false,"code":"auth-unavailable","message":"la admisión del Host falló: cannot get
property \"connection.authentication\" without inject"}` while `health` and `capabilities` returned
`200`.

## 5.1 Phase C validation on the real 0.3.0-rc.3 binary (isolated lab)

Isolated `DSH_HOME` copy (`lab-lsc` profile, copied store, three seeded workspaces, one absent),
host `0.3.0-rc.3` on `127.0.0.1:53111`. The packaged RC3 tarball was unpacked into the lab
profile and the store state survived a host restart. Real profile and real store were not modified
(verified by SHA-256 before/after).

| C-01 / C-03 check | Real result |
|---|---|
| Plugin initialization | `health` 200, `capabilities` 200, `plugin.version: 1.1.0-rc.3`, contract 2 |
| Authentication | anonymous `GET /state` and `POST /health` 401; browser cookie 200; channel classification unchanged |
| Connection state | panel shows `Conectado`; session context and panel project show `Coinciden` when both resolve |
| Inventory / coverage | 15 sources; `loader` enumerated 250 real entries as a generator (`complete`); `/projects` and `/inventory` return byte-identical `sources` and `coverage`; with session `cwd` coverage `complete`; without session `cwd` `partial` because `filesystem-project` is unavailable (`sin-cwd`, fail-closed) |
| Workspace discovery | 3 workspaces: available workspace matching live session, absent workspace (`missing-dir`) disabled with reason in the selector, and non-registrable options explained; `identity-from-client` outside session is covered by contract/UI tests |
| Selection + autocomplete | selecting `lab-extra-c` filled canonical path and visible name, showed workspace id/projectId/UUID and kept the path read-only under session identity |
| Prevalidation | dialog shows identity, session match, availability, coverage, matches and blocks; non-registrable workspace disables confirmation with the server reason |
| Registration | `POST /state register-project` 200 twice (2 managed projects); UUID v4 issued; project folders untouched (no `.dsh` created); center manifest written under the store |
| Persistence | after host restart, both registered projects, UUIDs, manifest and event remained; panel picker listed both projects |
| Management (`repair-manifest`) | real panel confirm sent UUID + `branch: 'missing'`; 200 `ok`; `<project>/.dsh/lifecode-skill-center.json` written with the same project UUID; operation `repair-manifest` and event `project.manifest-anchored (missing)` recorded |
| Error recovery | relative `cwd` → 400 `invalid-cwd`, store unchanged; repeated repair on a valid manifest → `repair-branch-mismatch`, manifest SHA unchanged, no new event/operation; panel showed the backend error and never reported false success |
| Clean install from tarball | `npm pack` tarball audited by `auditPackage` 49/49 checks, unpacked into lab profile, host loaded RC3 and served existing store state |

Real defects found and fixed by this validation (details in `CHANGELOG.md`, RC3 section):
`confirmProjectDialog` relied on a synchronous `setState` updater (React 18 could leave the dialog
in `Ejecutando la gestión…` without sending the POST); `repair-manifest` needed the UUID and the
explicit branch observed by the backend (`manifest-missing` → `missing`, `manifest-invalid` →
`invalid`) instead of the registration slug; success did not reload `/api/state`, leaving the
header/picker stale; `invalid-project-id` and `missing-cwd` now map to HTTP 400.

## 6. Pending limitations

- Harness `0.2.x` was validated through the contract adapter tests (fake Host reproducing
  `connection.admit` + `browserPeer` and rejection codes), not against a real `0.2.2-rc.5` binary:
  the installed application is already `0.3.0-rc.3`.
- `0.2.x` real-binary and Linux real-binary validation are not performed here. Linux was checked in
  WSL Ubuntu 24.04 (Node 18.19.1): `node --test` 1164/1165 passed + 1 skipped (the test suite now
  runs on Node 18 after replacing `import.meta.dirname` with `fileURLToPath`; production code
  never used it), and the packaging test passed with GNU tar 1.35 and `npm_execpath` pointing at
  the npm CLI; the full suite is 1165/1165 on Windows Node 24.
- The real validation used the Host web UI served by the installed `0.3.0-rc.3` binary in a local
  browser, not an automated Electron window session; the lab used an independent profile and
  copied store.
- Without an active session `cwd`, `filesystem-project` is reported unavailable (`sin-cwd`) and
  coverage is `partial`; this is intentional fail-closed behavior and disappears once the Host
  provides the session `cwd`.
- `interactions` is not used for channel decisions; if a future Host removes the credential-form
  contract, this adapter must be revised with the new measured contract.
- "Harness with no `connection` service" is covered by handler-level tests in 0.3.x and 0.2.x;
  disabling the connection plugin inside a real 0.3.0-rc.3 host was not attempted (the web
  application bundle wires it as the WebServer authentication provider).
- No npm publication, dist-tag change, commit or push was performed; RC3 is a technical proposal
  awaiting human authorization.
