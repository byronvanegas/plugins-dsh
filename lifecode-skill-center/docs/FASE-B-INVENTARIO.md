# Fase B — integridad del inventario y registro de proyectos

Registro de la fase que corrige la coherencia entre `/api/inventory`, `/api/projects`, el selector de
workspaces, el autocompletado del diálogo, la operación de gestión y la semántica de errores. No cambia
`package.json`, `engines.dsh`, `peerDependencies` ni la versión del plugin.

## 1. Causa raíz por defecto

| Defecto | Causa raíz medida | Corrección |
|---|---|---|
| B-01 fuente única | `inventoryEvidence()` medía una vez para `/inventory` y el preflight; `projectsPayload()` volvía a listar workspaces/status y a llamar `collectInventory()` por su cuenta. `projects` además recortaba las filas de fuentes a las ocho conocidas y calculaba `complete` con una fórmula distinta. | `measureInventoryEvidence()` es la única medición. `/inventory`, `/projects` y el preflight la consumen; `/projects` reutiliza la lectura del registro de workspaces y publica las mismas filas de fuentes. Los dos endpoints publican `coverage` y derivan `complete` del mismo cálculo. |
| B-02 cobertura | El cliente `client.js` tenía una segunda fórmula (`sources.some(unavailable/error/incomplete)` en `skillOwnerSummary` y `sources.every(complete)` en el diálogo) que contradecía el `complete` del backend. | `inventoryCoverage({sources, truncated})` en `lib/inventory.mjs` clasifica las fuentes y calcula `complete`/`status` una sola vez. Ambos endpoints publican el resultado en `coverage`; el cliente sólo lo representa. |
| B-03 loader | `inventoryAdapters.getLoaderEntries` capturaba excepciones y devolvía `null`; el núcleo trataba el valor con `Array.isArray(...)`, así que un generador real quedaba como `sin-entradas` y un fallo real se perdía. | El adaptador deja pasar la llamada; el núcleo comprueba que el valor sea iterable, lo enumera con `for await`, cuenta entradas y distingue generador vacío (`complete`, `found: 0`), generador con entradas, fuente ausente (`unavailable`, `sin-cargador`), valor no enumerable (`error`, `loader-shape`) y error síncrono o durante la enumeración (`error`, código del error). |
| B-04 selector | `/api/projects` proyectaba `discovered` sin decir si el workspace corresponde al `hostCwd` de la sesión; el selector de `client.js` ofrecía todo workspace descubierto y el backend rechazaba después con `400 identity-from-client`. Además `projectsPayload` usaba el query `cwd` del cliente como `hostCwd` al proyectar, lo que permitía proponer la identidad por query. | `buildProjectsPayload()` añade a cada fila descubierta `sessionCwd`, `matchesHostCwd`, `registrable`, `blockedCode` y `blockedReason` a partir del `hostCwd` real del Host (nunca del query). La ruta canónica se compara con `cwdKey` (sin distinguir mayúsculas en Windows). `projectsPayload` pasa `hostCwd` a la proyección y conserva el query sólo como contexto de lectura. El selector deshabilita las opciones no registrables, las rotula y explica el motivo; la prevalidación del cliente bloquea una ruta manual que no coincide con la sesión. |
| B-05 autocompletado | Al elegir un workspace sólo se limpiaba `cwd`; había que reescribir ruta y nombre. | Al seleccionar un workspace se completan la ruta canónica y el nombre visible, y se muestran ruta, workspace, `projectId`, UUID, carpeta de la sesión, coincidencia y disponibilidad. El nombre es presentación: sólo viaja al backend si la persona lo modifica (`nameTouched`). La ruta queda de sólo lectura cuando la sesión del Host fija la identidad. |
| B-06 modo `manage` | El botón de gestión abría un diálogo de revisión cuyo único botón inferior era «Cerrar»: no había operación identificada ni POST. | `manageOperationFor()` elige la operación segura que corresponde al estado: `register-project` (descubierto), `adopt-project` (external-managed), `repair-manifest` (managed/unavailable/healthy). `detach-project` no se ofrece: no se añaden operaciones destructivas. La confirmación ejecuta la operación en `POST /state` con precondiciones de estado/ruta/proyecto, muestra errores del backend en el diálogo, no anuncia éxito antes del 200 y refresca proyectos e inventario tras la respuesta. |
| B-07 semántica | `authMessageFor(status)` traducía cualquier `503` como «este harness no ofrece el servicio de conexión», y `/workspaces` con `ok:false` caía en el texto genérico. | La traducción depende del `code` del cuerpo: `auth-unavailable`, `workspace-registry-unavailable`, `skills-registry-unavailable`, `api-peer-restricted`; 401/403 conservan autorización/confianza y un 503 desconocido deja hablar al servidor. `ActionErrorNotice` separa título por código (autenticación, registro de workspaces, catálogo de skills, inventario incompleto, identidad, permiso y conflicto). |

## 2. Arquitectura final del inventario

```text
Host services ──► measureInventoryEvidence() ──► { sources, coverage, inventory, collisions, workspaces }
                         │
                         ├── GET /api/inventory   → sources + coverage + entries + collisions
                         ├── GET /api/projects    → fuentes compartidas + proyección pura de proyectos
                         └── preflight de POST    → evidencia + colisiones antes de escribir
```

- `measureInventoryEvidence()` llama a `collectInventory()` con los mismos adaptadores (`skills`, `loader`,
  sistema de ficheros del proyecto, almacén), mide el registro de workspaces y las sesiones, sustituye las
  filas `manifest`, `workspace-registry` y `sessions` con la medición real y calcula la cobertura sobre las
  filas finales.
- `/api/inventory` y `/api/projects` usan la misma llamada con los mismos servicios del Host; el
  registro de workspaces se lee una sola vez en `/api/projects` y se reutiliza para la proyección,
  la fila de fuente, la colisión y la compatibilidad `identity`.
- `lib/projects.mjs` conserva las filas extra (fuentes declaradas y raíces del inventario) y no recalcula
  la cobertura: acepta la publicada por el backend. En llamadas puras sin fuentes mantiene `complete: true`
  para no romper el contrato de la proyección aislada.

## 3. Contrato de cobertura (`coverage`)

Publicado en la raíz de `/api/inventory` y `/api/projects` junto a `complete` y `sources`:

```json
{
  "complete": true,
  "truncated": false,
  "status": "complete | partial | truncated",
  "critical": ["state", "filesystem-project", "filesystem-view", "skills-registry"],
  "criticalMissing": [],
  "categories": {
    "complete": ["state", "..."],
    "incomplete": [],
    "notConsulted": ["hermes-legacy"],
    "unavailable": ["loader", "sessions"],
    "opaque": ["builtin-asar"],
    "error": []
  },
  "counts": { "complete": 6, "incomplete": 0, "notConsulted": 1, "unavailable": 2, "opaque": 1, "error": 0, "total": 10 },
  "note": "cobertura completa = fuentes críticas consultadas y sin errores; no implica consultar fuentes declaradas fuera del contrato (hermes-legacy, builtin-asar)."
}
```

Reglas:

- `complete` exige que las cuatro fuentes críticas estén `complete`, que no haya `error` ni `incomplete`, y
  que el inventario no esté truncado.
- Una fuente opcional `unavailable`, `notConsulted` u `opaque` no vuelve incompleto el inventario.
- `notConsulted` incluye las fuentes declaradas fuera del contrato (por ejemplo `hermes-legacy`,
  `outside-dsh-home`/`no-consultada`); `opaque` incluye `builtin-asar` (`opaque-container`).
- `status` es `truncated` si se cortó por límite, `complete` si la cobertura es completa y `partial` en
  cualquier otro caso. El cliente muestra las categorías y la nota, sin implementar una segunda fórmula.

## 4. Cambios por archivo

| Archivo | Cambio |
|---|---|
| `lib/inventory.mjs` | `inventoryCoverage()`, lectura segura de `loader.entries()` como iterable/generador, distinción vacío/entradas/ausente/error. |
| `lib/api.mjs` | `measureInventoryEvidence()` compartido; `/inventory` publica `coverage`; `/projects` reutiliza la medición y la lectura del registro, publica `coverage` y pasa el `hostCwd` real a la proyección; `/inventory` recibe `sessions` también en el despacho puro. |
| `lib/projects.mjs` | `coverage` de entrada/salida, fuentes extra conservadas, `complete` derivado de la cobertura publicada, campos de registrabilidad y sesión en `discovered`. |
| `index.js` | La ruta interceptada de `/inventory` pasa `cwd` del query al mismo contexto de lectura que `/projects` (la identidad sigue saliendo de `hostCwd`). |
| `client.js` | Uso de `coverage` del backend, sin fórmula propia; selector con opciones no registrables deshabilitadas y explicadas; autocompletado de ruta/nombre; identidad detectada y sesión; modo `manage` con acción identificada, confirmación real, errores visibles y refresco; `authMessageFor(status, code)` y títulos de error específicos. |
| `tests/fase-b-inventory.test.mjs` | 9 pruebas nuevas de backend: coherencia entre endpoints, cobertura, loader, selector/identidad, disponibilidad y persistencia aislada. |
| `tests/r16-ui.test.mjs` | 7 pruebas nuevas de interfaz: cobertura, selector advertido, autocompletado, manage (éxito/error), semántica 503 y errores del diálogo; actualizadas las dos aserciones de claves exactas de payload para incluir `coverage`. |
| `tests/r16-api.test.mjs` | Aserciones de claves exactas actualizadas con el nuevo campo contractual `coverage`. |
| `docs/FASE-B-INVENTARIO.md` | Este registro. |
| `docs/ARCHITECTURE.md`, `CHANGELOG.md` | Nota de arquitectura y entrada de cambios. |

## 5. Pruebas y evidencia

- `npm test`: **1164/1164** (medido en la ejecución final; incluye las 9 pruebas backend y 7 UI de Fase B).
- `npm run check`: **526/526** comprobaciones.
- `npm run test:hermetic`: verde (la suite mide el almacén real antes y después).
- Persistencia aislada: la prueba `B-01/B-02: el inventario real persiste en el laboratorio aislado...`
  registra en una raíz temporal, comprueba `center.json` y comprueba que `/api/projects` deja de ofrecer el
  workspace como descubierto y lo devuelve como proyecto gestionado con cobertura completa. No se toca
  `~/.dsh`, el perfil desktop ni `center.json` real.
- Se conservaron las 19 pruebas de contrato 0.2.x/0.3.x de `tests/harness-030.test.mjs` y el resto de la
  suite de seguridad Fase A.

## 6. Limitaciones restantes

- La operación de gestión `repair-manifest` depende del esquema v3 y de la puerta de identidad existente:
  si el centro está en un esquema anterior, el backend responde su código específico (por ejemplo
  `migration-required`) y el diálogo lo muestra; no se ha cambiado la puerta de identidad.
- `detach-project` sigue sin flujo de interfaz en `manage` para no introducir operaciones destructivas.
- La cobertura declara fuentes opacas (`builtin-asar`) y no consultadas por diseño (`hermes-legacy`); no
  pretende afirmar nada sobre fuentes fuera del contrato del Host.
- `engines.dsh` y `peerDependencies` siguen pendientes de la propuesta C-4 de Fase A; esta fase no los
  modificó.
