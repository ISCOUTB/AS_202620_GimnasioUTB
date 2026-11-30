# Base de datos: roles, permisos y estudiantes de prueba

Esta guía describe cómo se prepara el PostgreSQL del sistema (ADR-0011). En
Dokploy todo ocurre solo en cada deploy; localmente se ejecutan los mismos
comandos a mano.

## Roles

| Rol | Quién lo usa | Qué puede hacer |
| --- | --- | --- |
| Superusuario (`POSTGRES_USER`) | Solo `db-bootstrap` | Crear y actualizar los otros dos roles. Nunca llega a la API |
| `gimnasio_migrator` | `db-init` | Dueño de las tablas: esquema, migraciones, permisos del runtime y estudiantes de prueba. Sin privilegios administrativos |
| `gimnasio_runtime` | La API | Solo las columnas de la matriz de abajo. Sin DDL, sin `DELETE`, sin `TRUNCATE`, `NOINHERIT` y sin membresías |

Los dos roles de la aplicación se crean con
`LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`.
`db-bootstrap` además revoca `CONNECT`/`TEMP` sobre la base a `PUBLIC`, revoca
`CREATE` en el esquema `public` y da `CREATE` solo al migrador.

## Cadena de preparación

| Paso | Comando | Rol | Qué hace |
| --- | --- | --- | --- |
| 1 | `npm run db:bootstrap` | Superusuario (`DB_ADMIN_URL`) | Crea o actualiza los roles con las contraseñas de `DB_MIGRATIONS_URL` y `DATABASE_URL`. Si el volumen trae tablas de una versión anterior (creadas por el superusuario), las transfiere al migrador |
| 2 | `npm run db:prepare` | `gimnasio_migrator` | Si `estudiantes` ya existe, aplica migraciones y luego `schema.sql`; si no, `schema.sql` y luego migraciones. Así funciona con una base nueva, con la de S8 o con la de la versión de QR anterior |
| 3 | `npm run db:grant-runtime` | `gimnasio_migrator` | Aplica `scripts/sql/runtime-grants.sql` (permisos por columna y políticas RLS) |
| 4 | `npm run db:seed-demo-students` | `gimnasio_migrator` | Crea o actualiza las cuentas de `DEMO_STUDENTS` en una sola sentencia |
| 5 | `npm run db:check-security` | `gimnasio_runtime` | Comprueba atributos del rol, RLS y que los permisos sean exactamente la matriz |

Cada paso exige su autorización explícita (`DB_BOOTSTRAP_ENABLED`,
`DB_INIT_ENABLED` y `DB_MIGRATIONS_ENABLED`, `DB_GRANTS_ENABLED`,
`DB_SEED_ENABLED`) y la confirmación del destino (`DB_MIGRATIONS_HOST` y
`DB_MIGRATIONS_TARGET` iguales al host y la base de `DB_MIGRATIONS_URL`).
`db:bootstrap` solo acepta el host del Compose o `localhost`. Todos los pasos
son idempotentes.

## Matriz de permisos del runtime

| Tabla | `SELECT` | `INSERT` | `UPDATE` | Para qué |
| --- | --- | --- | --- | --- |
| `aforo_estado` | `id`, `aforo_actual`, `capacidad_maxima`, `abierto`, `motivo_cierre` | — | `aforo_actual`, `capacidad_maxima`, `abierto`, `motivo_cierre` | Contador, capacidad y apertura del gimnasio (fila `id = 1`, ADR-0012) |
| `estudiantes` | `id`, `codigo_estudiante`, `correo`, `nombre`, `activa`, `password_hash`, `cedula_sintetica` | — | `created_at` | Login, perfil y búsqueda por cédula. `UPDATE (created_at)` solo permite bloquear la fila |
| `sesiones_estudiantes` | `token_hash`, `codigo_estudiante`, `expires_at` | las mismas | — | Crear y validar sesiones |
| `qr_credenciales` | `token_hash`, `codigo_estudiante`, `expires_at`, `consumido_en` | `token_hash`, `codigo_estudiante`, `expires_at` | `consumido_en` | Emitir y consumir QR |
| `estudiante_estado_acceso` | `codigo_estudiante`, `dentro` | las mismas | `dentro` | Saber si es ENTRADA o SALIDA |
| `preferencias_alerta_aforo` | `codigo_estudiante`, `habilitada`, `umbral`, `dias`, `hora_inicio`, `hora_fin` | las mismas | mismas + `actualizado_en` | Preferencias individuales sincronizadas desde la app |
| `estado_alerta_aforo` | `codigo_estudiante`, `en_periodo_bajo`, `notificado`, `episodio` | las mismas | mismas + `actualizado_en` | Deduplicación y reactivación transaccional por episodio |
| `notificaciones` | `id`, `codigo_estudiante`, `tipo`, `mensaje`, `episodio`, `creada_en`, `leida_en` | las mismas | — | Bandeja por estudiante y log de notificaciones |

Todas las tablas tienen RLS. Políticas destacadas:

- `gimnasio_runtime_estudiantes_lock`: `FOR UPDATE USING (true) WITH CHECK (false)`. `SELECT ... FOR UPDATE` necesita que la fila pase el `USING` de una política `UPDATE`; sin ella, emitir un QR devolvía "sesión no válida". `WITH CHECK (false)` impide cualquier modificación real del perfil.
- `aforo_estado` solo permite la fila `id = 1`.
- `sesiones_estudiantes` permite leer e insertar, nunca actualizar.

La API lee la cédula solo para buscar y registrar por cédula (ADR-0012); nunca la devuelve en una respuesta. `aforo_estado` además tiene restricciones `CHECK`: capacidad entre 1 y 10000, motivo de hasta 200 caracteres y motivo solo con el gimnasio cerrado.

## Conexiones, límites de espera y escalabilidad

La configuración compartida de [postgres-pool.js](../src/shared/postgres-pool.js)
define los presupuestos de [ADR-0013](adr/0013-escalabilidad-lecturas-aforo.md).
La API comparte un pool entre aforo, identidad, autenticación y notificaciones;
los scripts administrativos crean sus propios pools con el mismo constructor.

| Parámetro | Valor predeterminado | Rango / efecto |
|---|---:|---|
| `PG_POOL_MAX` | 10 conexiones | Entero 1–100, por pool y proceso. No es un límite de usuarios HTTP. |
| `PG_CONNECTION_TIMEOUT_MS` | 2000 ms | Entero 1–60000, espera para adquirir/establecer una conexión. |
| `PG_STATEMENT_TIMEOUT_MS` | 5000 ms | Entero 1–60000, límite por sentencia en PostgreSQL. |
| `PG_LOCK_TIMEOUT_MS` | 1000 ms | Entero 1–60000, espera por bloqueo en PostgreSQL. |
| `idleTimeoutMillis` | 30000 ms | Cierre de conexión ociosa del pool; fijo en el constructor. |
| `idle_in_transaction_session_timeout` | 10000 ms | Cierre de sesión inactiva dentro de una transacción; fijo en el constructor. |

Un valor configurable fuera de rango impide crear el pool. Las opciones
explícitas del constructor pueden sustituir los predeterminados en código;
las opciones TLS siguen aplicándose después de esa combinación. Las plantillas
[local](../.env.example) y [de Dokploy](../deploy/.env.example) muestran los
valores y [Compose](../deploy/compose.lab.yaml) los inyecta al servicio `api`.

Los comandos administrativos también reciben estos predeterminados. Una
migración que necesite más de 5 s por sentencia debe ejecutarse con un presupuesto
justificado mediante `PG_STATEMENT_TIMEOUT_MS` en su propio entorno; la configuración
del servicio `api` no se transmite automáticamente a `db-init` en Compose.

Antes de aumentar réplicas, sumar `réplicas × PG_POOL_MAX`, los pools
administrativos y otras conexiones de PostgreSQL, dejando margen por debajo
de `max_connections`. Aumentar el pool sin medir puede trasladar la saturación
a la base. El tamaño de la cola y la duración total de una petición HTTP no
quedan limitados por estos parámetros.

La caché de aforo (`AFORO_CACHE_TTL_MS`, 0–2000 ms, 2000 por defecto) reduce
lecturas públicas y agrupa misses simultáneos. Las escrituras y `/ready`
usan PostgreSQL; las validaciones de apertura, capacidad y QR no leen la caché.
La API invalida su entrada al terminar una escritura, también si falla. Otra
instancia conserva su lectura hasta expirar el TTL; no hay invalidación
distribuida ni lectura monótona entre réplicas.

La [integración PostgreSQL](../tests/postgres/aforo-postgres.integration.test.js)
comprueba agotamiento de pool, espera de bloqueo, sentencia lenta, rollback y
reutilización posterior de la conexión. La [entrega final](entrega-final/README.md#7-ausencia-de-regresiones)
enlaza runs y mediciones HTTP con PostgreSQL 16 en CI y PostgreSQL 17 local.
No se requieren nuevas tablas, permisos ni migraciones para la caché.

## Contraseñas y sesiones

- Contraseña: `scrypt` con salt aleatorio de 16 bytes y clave de 64 bytes, guardada como `scrypt$<salt>$<clave>` en `estudiantes.password_hash`. La verificación compara en tiempo constante y, si el correo no existe, igual calcula un hash para no revelar qué correos están registrados.
- Sesión: token aleatorio de 32 bytes que solo tiene la app; la base guarda su SHA-256 con vencimiento de 8 horas.
- QR: token aleatorio de 32 bytes, vence en 60 segundos y se consume una vez (ADR-0008).

## `DEMO_STUDENTS`

```text
codigo|correo|nombre|contraseña|cedula;codigo|correo|nombre|contraseña|cedula
```

- Código: de 3 a 20 letras, números o guiones.
- Correo: termina en `@utb.edu.co`; no puede pertenecer a otro código.
- Contraseña: 12 caracteres o más, sin `|` ni `;`.
- Cédula (opcional, quinto campo): de 5 a 12 dígitos, sin repetir. Sin ella, el encargado no puede buscar a ese estudiante por cédula. Si se omite en un deploy posterior, se conserva la que ya tenía.
- Máximo 50 estudiantes. Si un estudiante deja de estar en la lista, no se borra.
- Si la variable está vacía, el paso se omite y la API arranca sin cuentas.

Los mensajes de error nunca repiten las contraseñas ni las cédulas; además, los scripts
reemplazan por `[redactado]` cualquier contraseña de las URLs o de
`DEMO_STUDENTS` antes de imprimir.
