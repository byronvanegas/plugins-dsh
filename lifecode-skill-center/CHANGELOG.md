# Changelog

All notable changes to LifeCode Skill Center are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows semantic versioning for
its public plugin contract. Test counts and coverage figures are measurements of a specific run, not a
promise; the promise is that the suite is green for the release being declared.

## [1.1.0-rc.3] — 2026-12-16

**Estado: candidato técnico preparado, no publicado; espera autorización humana.** Incluye las
fases A, B y C sobre la baseline `f37e491`, sin commits, push, npm publish ni cambio de dist-tags.

### Changed

- **Compatibilidad declarada (C-02)**: `engines.dsh` y
  `peerDependencies["@deepseek-ai/dsh-tools"]` pasan a
  `>=0.2.0-0 <0.3.0-0 || >=0.2.2-0 <0.3.0-0 || >=0.3.0-0 <0.4.0-0`, medido con npm `semver`
  contra `0.2.0-rc.1/rc.2`, `0.2.2-rc.5`, `0.2.x`, `0.3.0-rc.1/rc.3`, `0.3.0/0.3.x`; excluye
  `0.2.1-*`, `0.4.x`, `0.1.x` y `0.5.x`. `tools/package-audit.mjs` comprueba exactamente la
  versión RC3, ambos rangos, `devDependencies` fijada en `dsh-tools 0.2.0-rc.2` y la ausencia de
  dependencia física de `dsh-tools`. `package-lock.json` actualiza su metadato raíz (nombre,
  versión, licencia, `devDependencies`, `engines`, `peerDependencies`). Evidencia y límites en
  [docs/HARNESS-COMPATIBILITY.md](docs/HARNESS-COMPATIBILITY.md) y [docs/RELEASE-RC3.md](docs/RELEASE-RC3.md).
- **Suite portable en Node 18 (C-04)**: cinco pruebas que usaban `import.meta.dirname` pasan a
  `fileURLToPath(import.meta.url)`, para que la suite pueda correr en Linux/WSL con Node 18.19.1
  sin alterar código de producción.

### Fixed

- **Validación integral y gestión real (Fase C, C-01/C-03)**:
  - `confirmProjectDialog` deja de depender de que React ejecute el updater de `setState` de
    forma síncrona: lee el diálogo vigente de una ref y comienza el POST antes de marcar `busy`.
    En React 18 real, el flujo anterior quedaba en «Ejecutando la gestión…» sin enviar la
    petición.
  - La gestión `repair-manifest` envía el **UUID v4** del proyecto (no el `projectId` de registro)
    y la rama explícita observada por el backend: `manifest-missing` → `missing`,
    `manifest-invalid` → `invalid`; el servidor conserva la guarda `repair-branch-mismatch`.
  - Tras registrar o gestionar con éxito se refrescan `/api/projects` e `/api/state`, para que
    encabezado, selector y actividad reflejen el proyecto registrado y el evento nuevo.
  - La identidad de sesión del diálogo de gestión se compara también para proyectos gestionados
    (`sessionCwd`/`matchesHostCwd`), y el texto de coincidencias registradas deja de afirmar que
    una ruta gestionada «no está registrada».
  - `ACTION_HTTP_STATUS` mapea `invalid-project-id` y `missing-cwd` a HTTP 400.
  - Evidencia de laboratorio aislado en Harness real `0.3.0-rc.3`: panel browser/API, login,
    capacidades, inventario/cobertura coherentes, `loader` generador real (250 entradas), selector
    con bloqueo/identidad, autocompletado, prevalidación, dos registros reales, persistencia tras
    reinicio, `repair-manifest` real con UUID + rama `missing`, manifiesto del proyecto y evento
    `project.manifest-anchored`, error controlado sin escritura, y tarball RC3 instalado en perfil
    de laboratorio limpio. Perfil y almacén reales intactos.

- **Integridad del inventario y registro de proyectos (Fase B)**: `inventoryEvidence()` y
  `projectsPayload()` comparten una sola medición (`measureInventoryEvidence`) y publican la misma
  `coverage` y el mismo `complete`; `projects` reutiliza el registro de workspaces y conserva las filas
  de fuentes. `inventoryCoverage()` clasifica fuentes completas, incompletas, no consultadas, no
  disponibles, opacas y con error, sin que una fuente opcional no disponible vuelva incompleto el
  inventario; el cliente representa esa cobertura publicada y no recalcula una segunda fórmula.
  `loader.entries()` se enumera como generador/iterable distinguiendo vacío, entradas, ausente y error.
  El selector de workspaces recibe `registrable`/motivo desde el `hostCwd` real (nunca desde el query),
  deshabilita y explica las opciones no registrables, y completa ruta canónica y nombre al elegir
  workspace. El modo `manage` identifica la operación segura según el estado (registrar, adoptar o
  reparar manifiesto), la confirma contra el backend, muestra errores y refresca el estado. Los errores
  separan autenticación, registro de workspaces, catálogo de skills, inventario incompleto, identidad,
  permiso y conflicto; ningún 503 se traduce por defecto a ausencia del servicio de conexión. Detalle en
  [docs/FASE-B-INVENTARIO.md](docs/FASE-B-INVENTARIO.md).
- **Compatibilidad con DeepSeek Harness 0.3.x (Fase A)**: adaptador de admisión por versión de
  contrato. En 0.3.x el `PeerScope` admitido llega como tercer argumento del handler y la ruta
  declara su política `auth` (`anonymous` sólo `GET`/`HEAD` de `health` y `capabilities`);
  `connection.admit` ya no se llama en ese contrato (leía `connection.authentication` por el proxy
  traceable de Cordis y devolvía `503 auth-unavailable`). El canal browser/api se clasifica por la
  forma de la credencial verificada (`dsh-desktop-session` o `dsh-auth-<autoridad>` `v1.*` =
  browser; `v2.*` o desconocida = api, fail-closed), sin usar `peer.interactions`. Los rechazos
  `503` del Host en 0.2.x conservan su semántica. Evidencia y matriz en
  [docs/HARNESS-COMPATIBILITY.md](docs/HARNESS-COMPATIBILITY.md).

## [1.1.0-rc.2] — 2026-11-26

**Estado: RC no publicado, listo para aprobación humana.** Publica la identidad `dsh-lifecode-skill-center`
y reconcilia el árbol de trabajo con la línea vendor completa, sin redistribuir contenido de terceros.

### Added

- **Adaptador Host sin bytes embebidos**: el manifiesto y las huellas del candidato viajan en el paquete;
  los seis ficheros de Context7 y el script adaptado viven fuera de `files` y el resolvedor los obtiene
  del tag/commit fijados sólo bajo solicitud humana, con firma verificada y SHA-256 por fichero.
- **Comprobación del tarball publicable**: allowlist explícita y auditoría de nombre, versión, licencia,
  entrypoints, exportaciones, parche Cordis, rango `engines.dsh`, secretos y contenido restringido.

### Changed

- La identidad pública pasa a `dsh-lifecode-skill-center@1.1.0-rc.2`; el id del bundle sigue siendo
  `lifecode-skill-center` para no mover la configuración del perfil.
- `engines.dsh` se fija en `>=0.2.0-0 <0.3.0`, rango compatible con el `dsh-tools 0.2.0-rc.2` medido
  en el árbol y con el contrato v2 verificado por las pruebas.

## [1.1.0] — 2026-11-26

**Estado: candidato local en el worktree, no promocionado.** El plugin instalado sigue siendo el de la
fase anterior; este paquete se entrega para que una persona lo instale con backup y DSH cerrado.

### Added

- **Fase I — vínculo histórico de solicitudes**: nueva colección `state.requestLinks`, escrita sólo por una
  persona con rol *LifeCode Library Maintainer* desde el canal `browser`, que correlaciona
  `req-562393e0835f` con la importación vendor fijada sin modificar la solicitud, sin activar la skill
  y sin crear asignaciones. Dos acciones nuevas (`vendor-link-request`, `vendor-unlink-request`) con
  `operationId` generado en backend, idempotencia, conflicto explícito y corrección auditada.
- **Fase I — sección «Solicitud de origen»** en el panel del importador: muestra ID, texto histórico,
  skill/versión, commit, operación original y manifest antes de la confirmación; después muestra la
  relación sin presentar la petición como una importación pendiente. El cliente envía un cuerpo vacío.

### Notas

- La vinculación real sobre el almacén productivo **no se ejecutó**: queda como acción humana posterior.
- Fase G (selector de ámbito) y Fase H (auditoría post-importación) viajan en el mismo árbol; sus
  decisiones están registradas en `plans/LSC-UX-IA-VENDOR-001/`.

## [1.0.1] — 2026-11-09

First stable release with the R16–R17.1 line. The plugin stops being a library panel with a project switch
and becomes a discovery, registration, administration, provenance, portability, and activity system.

### Added

- **Projects as administered entities**: discovery of Host workspaces, explicit registration, a six-section
  project detail, identity derived from the canonical path (slug + SHA-1 prefix), and seven observations
  (`discovered`, `external-managed`, `managed`, `healthy`, `unavailable`, `identity-conflict`,
  `partially-inspected`).
- **Project registration without touching the project**: an administrative record plus a manifest
  (`schema`, `schemaVersion`, `projectId`, `registeredAt`, UUID v4) under the center's own store.
- **Global Skill inventory** with separate axes for owner, origin, location, scope, association, and
  execution; provenance labels and a confidence scale (`verified` > `manifest` > `plugin-contract` >
  `local-registry` > `content-hash` > `name-only` > `unknown`); ambiguous groups reported explicitly.
- **Collision engine and fail-closed preflight**: `identity-duplicate`, `name-collision`, `path-collision`,
  `content-collision`, `assignment-shadowed`, and `legacy-collision`; required sources per action; `409`
  responses with findings, reasons, and evidence.
- **Package portability**: export a Skill to a single JSON bundle, inspect it read-only with a preview,
  import it only after explicit confirmation, with conflict handling, a durable origin
  (`bundleChecksum`, `originalSkillId`, `originalVersion`, `importedAt`), and a `skill-imported` event.
  Same-id conflicts can create an isolated copy (`onConflict: "copy"`).
- **Activity Center**: an in-app drawer with categories, severities, actor and evidence, cursor pagination,
  filters, grouping, and browser-local unread marks. Operational events are normalized at read time.
- **In-app notifications**: at most three stacked toasts, success/info 6 s, warning 8 s, persistent errors,
  correlation grouping, a contextual action, keyboard dismissal, reduced-motion support, and
  `aria-live`/alert semantics. No operating-system notification and no push with the Harness closed.
- **Compatibility handshake**: `GET /api/capabilities` with `contractVersion: 2`, and five client states
  (compatible, legacy-compatible, incompatible, unavailable, authentication error). Legacy mode disables new
  actions with a reason and never calls routes the backend did not advertise.
- **Public documentation**: English installation, architecture, security, troubleshooting, product README,
  root README (English and Spanish), changelog, and sanitized screenshots. The existing Spanish engineering
  notes remain as the detailed record.
- **Product license and authorship notice**: a standard MIT `LICENSE` for the plugin
  (`Copyright (c) 2026 Byron Vanegas`, with the original-creator notice), `author` set to Byron Vanegas, and
  `docs/LEGAL.md` covering copyright, license obligations, product name and logo, and recommended fork
  attribution. The repository's own `LICENSE` is unchanged.

### Changed

- The Product README now describes the implemented system instead of a phase plan; counts and claims were
  rewritten as measurements with their limits.
- Activity attribution distinguishes human, agent, system, external, and unknown, with the recording channel
  as evidence. Unknown authorship is not guessed.
- Activity drawer connection labels come from the real response sources (`center`, `knowledge`), not from the
  contract compatibility state.
- The event taxonomy derives the title from the event type; historical rows are corrected on read because a
  stored title is not authoritative.
- `skill.loaded` remains an offer/load signal, explicitly not proof that the model applied the Skill.
- Portability bundles are versioned by the package schema and checksum; settings, assignments, evaluations,
  history, and evaluation state are intentionally not portable.

### Fixed

- `skill-imported` events no longer render as "Skill created"; assigned/unassigned/advanced, requests,
  insights, decisions, and policy events have their own semantic titles instead of broad fallbacks.
- The Activity drawer no longer says "No connection to the center" when `/api/activity` answered and both
  sources were readable.
- The "Create a copy with another id" action is offered only when the plan really is a copy; already-imported
  and blocked states show Cancel only.
- Import no longer duplicates the rename notice in both the inline result and a toast.
- Project counters no longer say "1 entregas"; singular/plural labels are selected by count.
- A same Skill materialized in two projects is no longer reported as a name collision; cross-project
  shadowing is not attributed to an unrelated project.
- Preflight no longer allows a content-collision-only decision to pass silently when the collision is relevant
  to the operation; the action matrix and tests pin the behavior.

### Security

- Writes are fail-closed when required evidence is unavailable; the plugin never treats a missing source as
  "no conflicts".
- Bundle reader limits: 512 KiB, JSON shape, schema, numeric schema version, non-empty id/body, recomputed
  checksum; import is read-only until `confirmed: true`; the quality gate runs on import.
- Bundle checksums are documented as transport integrity, not signatures, and private references are reported
  rather than silently exported.
- The API stays on the Host web server with admission, cross-origin checks, and the `api-peer-restricted`
  mutation rule; AI-originated approval/publish/assign/enable calls are rejected.
- The installer slot conflict with `dsh-plugins-update` was resolved through the composition patch rather than
  by patching another package in place.

### Documentation

- Added `docs/INSTALLATION.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/TROUBLESHOOTING.md`, and this
  changelog.
- Added `docs/images/` with synthetic renders of the real client (projects, project detail, collisions, Skill
  detail, activity toast, activity center, portability preview). The chat-overlay screenshot remains pending.
- GitHub installation is documented as **not verified**; the verified route is clone + install from a local
  path. The candidate syntax and the pending temporary-profile test are stated explicitly.

### Verification

- Full gates and final numbers: see `_audit/FINAL-RELEASE-READINESS.md` §E.
- End-to-end, autonomous, routing, portability, performance, mutation, and quality gates in green; the
  pre-existing test-quality report keeps its known finding and is not presented as green.
- Hermetic run: the real store was measured before and after; it did not change.

## [1.0.0] — initial stable release

- Visual library with persistent storage, immutable versions, rollback, and a per-project on/off switch.
- Deterministic quality gate before publication.
- Four agent tools at the time (search, create, improve, status); approval and activation reserved for people.
- Project-scoped Skill provider, a derived materialized view, and a panel with Overview, Library, Projects,
  Improvements, and Analytics.
- Automatic backups, atomic writes, and a hermetic test gate.
- The original test suite was green for that release.

## Earlier development

Before 1.0.0 the plugin was developed as a visual center over the previous compiler: phases 0–7 covered
discovery, creation, evaluation, versions, project assignment, analytics, and improvement proposals. Their
detailed history lives in the Spanish engineering notes and in the repository's commit history.
