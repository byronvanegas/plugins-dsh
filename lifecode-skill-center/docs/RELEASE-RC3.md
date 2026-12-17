# Propuesta de release — LifeCode Skill Center 1.1.0-rc.3

**Estado:** candidato técnico preparado y verificado; **no publicado**, sin commits, push,
npm publish ni cambio de dist-tags. Requiere autorización humana expresa para integrar,
commitear o publicar.

- Worktree: `C:\xampp\htdocs\plugins-dhs-lsc-improvements`
- Rama: `feat/lifecode-skill-center-improvements`
- Baseline original: `f37e491` (los cambios de fases A, B y C quedan como diff de trabajo)
- Paquete: `dsh-lifecode-skill-center@1.1.0-rc.3`
- Artefacto: tarball generado con `npm pack --ignore-scripts` y auditado con `auditPackage`;
  su tamaño y SHA-256 finales se recalculan en cada build y se registran en el informe de cierre
  (no se fija el hash dentro del propio tarball para evitar una referencia circular).

## 1. Cambios incluidos

1. **Fase A — compatibilidad y admisión 0.2.x/0.3.x:** `index.js` con adaptadores explícitos por
   versión de contrato (`PeerScope` en 0.3.x, `connection.admit` + `browserPeer` en 0.2.x),
   `route.auth` estricto, `lib/channel.mjs` que clasifica browser/API por la forma de la credencial
   verificada y no por `peer.interactions`, y fail-closed sin `connection` (`503 auth-unavailable`).
2. **Fase B — inventario, cobertura y registro:** una sola medición (`measureInventoryEvidence`) para
   `/api/inventory`, `/api/projects` y preflight; `inventoryCoverage()` publicada por backend y
   representada sin recálculo en cliente; `loader.entries()` como generador/iterable; selector con
   `registrable`/motivo derivados de `hostCwd`; autocompletado y prevalidación; gestión `manage`
   con prevalidación, POST real, error y refresco; errores semánticos por código.
3. **Fase C — validación integral y preparación RC3:** correcciones encontradas en el Harness real
   (diálogo `manage` con ref en lugar de updater síncrono, UUID + rama observada en
   `repair-manifest`, refresco de `/api/state` tras el éxito, identidad de sesión en gestionados,
   HTTP 400 para `invalid-project-id`/`missing-cwd`), compatibilidad declarada C-02, suite portable
   en Node 18 y esta propuesta de release. Detalle completo en
   [CHANGELOG.md](../CHANGELOG.md) y [HARNESS-COMPATIBILITY.md](HARNESS-COMPATIBILITY.md).

## 2. Versión y dependencias

| Campo | Valor |
|---|---|
| `name` | `dsh-lifecode-skill-center` |
| `version` | `1.1.0-rc.3` |
| `license` | MIT |
| `files` | allowlist auditada; sin tests, tools, node_modules, auditoría interna ni secretos |
| `engines.dsh` | `>=0.2.0-0 <0.3.0-0 \|\| >=0.2.2-0 <0.3.0-0 \|\| >=0.3.0-0 <0.4.0-0` |
| `peerDependencies["@deepseek-ai/dsh-tools"]` | mismo rango |
| `devDependencies["@deepseek-ai/dsh-tools"]` | `0.2.0-rc.2` (fijado para las pruebas del adaptador 0.2.x) |
| `dependencies` físicas | ninguna (`dsh-tools` es peer, no viaja en el tarball) |
| `package-lock.json` | metadato raíz actualizado a `1.1.0-rc.3`; `npm audit --omit=dev` 0 vulnerabilidades |

Auditoría del empaquetado (`tools/package-audit.mjs`): **49/49 comprobaciones**, sin problemas;
incluye identidad, versión exacta RC3, entrypoints, exports, parche Cordis, allowlist, hashes,
rangos exactos, ausencia de secretos, payloads codificados/comprimidos y contenido restringido.
`npm ls --depth=0` resuelve `@deepseek-ai/dsh-tools@0.2.0-rc.2`.

## 3. Compatibilidad declarada (C-02, C-4 resuelto)

Rango exacto en `engines.dsh` y `peerDependencies`:

```text
>=0.2.0-0 <0.3.0-0 || >=0.2.2-0 <0.3.0-0 || >=0.3.0-0 <0.4.0-0
```

Medido con npm `semver`: acepta `0.2.0-rc.1/rc.2`, `0.2.2-rc.5`, `0.2.2/0.2.5/0.2.9`,
`0.3.0-rc.1/rc.3`, `0.3.0/0.3.9`; rechaza `0.2.1-rc.5`, `0.4.0-rc.1/0.4.0`, `0.1.9`, `0.5.0`.
El rango anterior `>=0.2.0-0 <0.3.0` no satisfacía `0.2.2-rc.5` ni `0.3.0-rc.3`.

| Ámbito | Evidencia | Nivel |
|---|---|---|
| Windows, Harness real `0.3.0-rc.3` | panel web + API sobre perfil y almacén aislados; registro, persistencia, gestión y tarball RC3 instalado | **binario real verificado** |
| Contrato `0.3.x` | `route.auth`, `PeerScope`, clasificación de canal y rechazos | pruebas de contrato + binario real `0.3.0-rc.3` |
| Contrato `0.2.x` | adaptador `connection.admit` + `browserPeer` (incluido `0.2.2-rc.5`) | **sólo pruebas de contrato**; no hay binario 0.2.x instalado |
| `dsh-tools` del Host | `0.3.0-rc.3` embebido en `app.asar` (`dsh/node_modules/@deepseek-ai/dsh-tools/package.json`) | inspeccionado |
| `dsh-tools` de desarrollo | `0.2.0-rc.2` en `node_modules` | inspeccionado y usado por pruebas |
| Harness sin `connection` | `health` 200 `auth: unavailable`, datos 503; activa sin lanzar | pruebas de handler 0.2.x/0.3.x; no se deshabilitó el plugin dentro del binario real |
| Linux | WSL Ubuntu 24.04, Node 18.19.1, GNU tar 1.35 | suite 1164/1165 + 1 skip; empaquetado Linux OK; **sin binario DSH Linux** |

La compatibilidad es de línea declarada, no una afirmación de que cada parche futuro haya sido
ejecutado. No se declara compatibilidad con `0.2.1-*` ni `0.4.x`.

## 4. Matriz de pruebas

| Prueba | Resultado medido |
|---|---|
| Windows Node 24.21.0: `npm test` | **1165/1165**, 0 fallos |
| Windows: `npm run check` | **526/526** |
| Windows: `npm run test:hermetic` | **1165/1165**; 20 ficheros del centro y 176 de `~/.dsh/skills` intactos |
| Windows: auditoría de tarball RC3 | **49/49**; allowlist, hashes, secretos y rangos exactos auditados |
| WSL Ubuntu 24.04 Node 18.19.1: `node --test` | **1164/1165**, 1 skip (`I3-27`, no existe almacén real de usuario en WSL) |
| WSL Linux: `tests/package-tarball.test.mjs` | **1/1** con GNU tar 1.35 y `npm_execpath` al CLI de npm |
| Laboratorio real `0.3.0-rc.3` (Windows) | panel browser/API, cobertura, `loader` 250 entradas, selector/autocompletado, prevalidación, 2 registros, persistencia tras reinicio, `repair-manifest` con UUID+rama `missing`, evento y manifiesto, error controlado sin escritura |
| Instalación limpia | tarball RC3 desempaquetado en perfil de laboratorio; `capabilities` 200 con `1.1.0-rc.3`; estado persistido servido |
| Perfil/almacén reales | `center.json` 81 733 B, SHA-256 `428a949b…`; `index.js` instalado SHA-256 `32f510e8…`; ambos intactos |

## 5. Limitaciones conocidas

- No hay validación sobre binario real `0.2.x` ni sobre binario DSH Linux; `0.2.x` es contrato
  verificado por pruebas y Linux es suite/empaquetado en WSL.
- La validación real se hizo sobre la UI web servida por el binario instalado en navegador local,
  no sobre una ventana Electron automatizada; el laboratorio usó perfil y almacén copiados.
- Sin `cwd` de sesión viva, `filesystem-project` queda `unavailable (sin-cwd)` y la cobertura es
  `partial`; es el comportamiento fail-closed documentado y pasa a `complete` cuando hay sesión.
- `connection` ausente está cubierto por pruebas de handler; deshabilitar el plugin de conexión
  dentro del binario real no se intentó.
- La suite completa en WSL omite la comprobación de igualdad del almacén real porque esa máquina
  no tiene `~/.dsh`; Windows sí ejecuta esa puerta completa.
- No se ha migrado ningún manifiesto automáticamente; las operaciones de identidad de un centro
  v2 siguen respondiendo `migration-required` sin escribir.
- No se ha habilitado `detach-project` en la UI ni se han añadido funcionalidades fuera de A/B/C.

## 6. Procedimiento de instalación (candidato, requiere autorización)

No instalar sobre el perfil productivo sin autorización expresa. Para una prueba o despliegue
controlado:

1. **Respaldar** el perfil y el almacén (`DSH_HOME/lifecode-skill-center/center.json`,
   `knowledge.json`, `.bak`/`.bak.sha256`); registrar tamaños y SHA-256 y cerrar el Harness.
2. **Preparar el tarball** y auditarlo antes de instalar:
   ```sh
   cd lifecode-skill-center
   npm test && npm run check && npm run test:hermetic
   npm pack --json --ignore-scripts --pack-destination <dir-temporal>
   node -e "import('./tools/package-audit.mjs').then(m => console.log(m.auditPackage({tarballPath: process.argv[1]}).ok))" <tarball>
   ```
   El tarball se valida con `auditPackage` (49/49) y se registra su SHA-256 fuera del paquete;
   si cambia cualquier fichero, regenerar el tarball y repetir auditoría y matriz.
3. **Instalar en perfil aislado o con el gestor del Host** usando la ruta local del paquete o el
   tarball verificado (rutas verificadas en [INSTALLATION.md](INSTALLATION.md)):
   - ruta local: instalar el directorio absoluto `...\lifecode-skill-center` y ejecutar
     `npm install` en él si se usa enlace de perfil;
   - tarball: instalarlo como paquete en un perfil de laboratorio (`dsh plugin add <tarball>` según
     el gestor del Host), nunca en el perfil productivo sin autorización.
4. **Reiniciar el Harness** y recargar la página. Comprobar:
   - `GET /lifecode-skill-center/api/health` → 200;
   - `GET /lifecode-skill-center/api/capabilities` → `plugin.version: "1.1.0-rc.3"`,
     `contractVersion: 2`, capacidades `projects` e `inventory`;
   - panel en la barra lateral, proyecto/sesión, inventario/cobertura y `Proyectos`.
5. **Verificar el almacén** antes/después de la primera lectura; no registrar ni modificar nada en
   el almacén real hasta validar el perfil de laboratorio.

## 7. Rollback

El plugin y el almacén están separados; el candidato no migra ni reescribe el centro real.

1. Detener el Harness y respaldar el estado actual del almacén (`center.json`, `knowledge.json`,
   `.bak`, `.bak.sha256`) con tamaños y SHA-256.
2. Restaurar el paquete anterior del perfil (copia previa del directorio del plugin o versión
   `1.1.0-rc.2`) y reiniciar el Harness; no se requiere tocar `~/.dsh/lifecode-skill-center/` si el
   almacén no se modificó.
3. Si alguna operación humana escribió en el centro durante la prueba, restaurar la copia previa
   de `center.json`/`knowledge.json` y su `.bak` juntos, manteniendo permisos; no editar JSON a mano.
4. Reiniciar y comprobar `health`, `capabilities` (`plugin.version` anterior), panel y los SHA-256
   restaurados. Documentar el resultado y no reintentar automáticamente.

## 8. Aprobaciones pendientes

- Integrar el diff de trabajo en la rama y crear commits (uno por cosa, `git add` selectivo).
- Decidir push y revisión.
- Publicar en npm (`1.1.0-rc.3`) y/o mover dist-tags — **no autorizado en Fase C**; si se pide,
  usar el procedimiento de `npm-release-publishing` con `npm login --auth-type=web` del propietario.
- Instalar en el perfil productivo o alterar el almacén real — **no autorizado en Fase C**.

Hasta autorización expresa, el árbol queda sin commits, sin push, sin publicación y con el perfil
y el almacén reales intactos.
