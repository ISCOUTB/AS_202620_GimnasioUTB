# Entrega final de aplicación de retroalimentación

[Descargar el documento de entrega en PDF](entrega-final-retroalimentacion.pdf).
Este archivo Markdown conserva la versión editable; el PDF incluye los ocho
apartados y enlaces a la evidencia. Las lecciones personales siguen propuestas
para validación de cada integrante, como se indica en la retrospectiva.

**Proyecto:** Gimnasio UTB. **Fecha:** 30 de noviembre de 2026.
**Integrantes:** Sebastián Felipe Caicedo Acosta, Pedro Luis Pallares De La Hoz y
Rodrigo Andrés Facio Lince Beltrán.

Ambas observaciones fueron hechas por un estudiante invitado por el profesor.
Los integrantes del proyecto decidieron aceptar la mejora de escalabilidad y
rechazar la observación sobre la motivación arquitectónica. Se implementó la
mejora aceptada y se documentó la justificación del rechazo. La entrega reúne
código, pruebas, decisiones y evidencia reproducible. Es documental y de código:
**no hay segunda sustentación**.

## 1 Matriz de retroalimentación

Se registran las dos recomendaciones suministradas en el
[reporte de origen](fuente-retroalimentacion.md). No se agregan observaciones
inferidas de auditorías como si provinieran de revisores.

| ID | Recomendación recibida | Origen de la observación | Decisión de los integrantes | Aplicación y trazabilidad | Decisión arquitectónica |
|---|---|---|---|---|---|
| RF-01 | Soportar una población mayor de usuarios porque la aplicación se dirige a una universidad. | Estudiante invitado por el profesor para revisar el proyecto; autoría aclarada por el equipo en el reporte recibido el 30/11/2026. [Fuente](fuente-retroalimentacion.md). | **Aceptada** | Caché TTL, agrupación de lecturas, invalidación tras escritura, pool acotado, límites de espera y PostgreSQL/carga HTTP en CI. [Implementación 3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3); [pruebas de timeouts 1505976](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/15059763fdb06425e5230a627fb548633ebadacd); [evidencia](#7-ausencia-de-regresiones). | [ADR-0013](../adr/0013-escalabilidad-lecturas-aforo.md), implementado. |
| RF-02 | Justificar mejor el motivo de la arquitectura, más allá de facilitar las pruebas. | El mismo estudiante invitado por el profesor; autoría aclarada por el equipo en el reporte recibido el 30/11/2026. [Fuente](fuente-retroalimentacion.md). | **Rechazada** por los integrantes del proyecto | Se rechaza la premisa de testabilidad como único fundamento. Se conserva el estilo y se aclara documentalmente su motivación con código, costos y alternativas. No se afirma que el revisor pidiera cambiar de arquitectura. [Justificación técnica](#3-justificación-del-rechazo). | [ADR-0014](../adr/0014-ratificar-arquitectura-hexagonal.md) supersedes la justificación de [ADR-0001](../adr/0001-arquitectura-hexagonal.md). |

## 2 Clasificación y alcance de las decisiones

**Balance:** dos recomendaciones reportadas; una aceptada, una rechazada y
ninguna aplazada. Las dos decisiones fueron tomadas por los integrantes del
proyecto, no por el estudiante invitado ni por el profesor. RF-01 tiene
implementación ejecutable. RF-02 mantiene el rechazo decidido por el equipo,
aunque se atiende el problema de comunicación ampliando la explicación técnica.
Rechazar esa premisa no significa que la
explicación anterior fuera suficiente: enfatizaba las pruebas y debía mostrar
mejor los costos y beneficios de producción.

La mejora de escala atiende lectores del aforo, que pueden estar fuera del
gimnasio; no consiste en aumentar su capacidad física. Como hipótesis de diseño,
10.000 usuarios sondeando cada 15 s generan unas 667 lecturas/s en promedio.
Esta cifra no se presenta como matrícula institucional ni como capacidad
certificada. El criterio de aceptación es el ensayo de CI descrito en §7.

## 3 Justificación del rechazo

RF-02 se rechaza en su premisa de que la arquitectura se eligió únicamente para
facilitar pruebas. La motivación vigente se desarrolla en
[ADR-0014](../adr/0014-ratificar-arquitectura-hexagonal.md):

- **Modificar infraestructura sin propagar reglas técnicas al negocio:** la caché
  de RF-01 se agrega mediante un decorador e inyección; no cambia el dominio ni
  los casos de uso. TTL, SQL y Express quedan fuera de las reglas de acceso.
- **Compartir invariantes entre canales:** manual, QR y cédula aplican apertura,
  capacidad y transición desde los casos de uso y el dominio. Evita mantener
  versiones distintas de esas reglas por cada controlador.
- **Mantener atomicidad local:** el aforo, consumo del QR, estado individual y
  evaluación de alertas comparten transacción. La separación entre aplicación
  e infraestructura hace explícita esa frontera sin introducir coordinación
  distribuida.
- **Controlar dependencias:** el pipeline verifica dominio y aplicación sin
  imports de infraestructura, aislamiento entre módulos y ausencia de ciclos.

La arquitectura en capas también puede lograr esos objetivos con inversión de
dependencias; no se descarta por una supuesta incapacidad técnica. El estilo
actual agrega archivos, contratos y funciones inyectadas; el composition root
acumula responsabilidades y los callbacks conservan acoplamiento a la
transacción PostgreSQL. Se mantiene porque el cambio de escala aplicado encaja
en sus límites y no aporta evidencia de que reorganizar el código resuelva un
cuello de botella adicional. No se usa «falta de tiempo» como argumento.

No hay recomendaciones aplazadas. Redis, microservicios, historial y SSO son
alternativas o deuda técnica, no recomendaciones adicionales atribuidas a la
revisión. Sus límites no se ocultan como parte de la aceptación de RF-01.

## 4 Código, pruebas y commits

| Cambio aceptado RF-01 | Código y verificación | Commit publicado |
|---|---|---|
| Reutilizar lecturas públicas durante hasta 2 s y agrupar misses simultáneos. | [AforoCacheAdapter](../../src/modules/aforo/infrastructure/persistence/aforo-cache.adapter.js); [composición](../../src/server.js); pruebas de 1.000 lectores, expiración, copias independientes, error/reintento y carrera entre lectura e invalidación en [aforo-cache.test.js](../../tests/aforo-cache.test.js). | [3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3) |
| Invalidar tras accesos manuales, QR/cédula, apertura/cierre y capacidad; conservar readiness directo y reglas transaccionales. | Decorador del puerto usado por los casos de uso; [router](../../src/modules/aforo/infrastructure/http/aforo.router.js) envía `Cache-Control: no-store`. La prueba de cierre rechaza entradas aunque exista una lectura pública anterior. | [3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3) |
| Acotar conexiones y esperas con configuración validada. | [Pool compartido](../../src/shared/postgres-pool.js), [Compose](../../deploy/compose.lab.yaml) y plantillas de entorno. Prueba real de agotamiento de pool, `lock_timeout`, rollback y `statement_timeout` en [integración PostgreSQL](../../tests/postgres/aforo-postgres.integration.test.js). | [3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3) y [1505976](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/15059763fdb06425e5230a627fb548633ebadacd) |
| Verificar base real y presión HTTP en cada push. | [Workflow CI](../../.github/workflows/ci.yml) y [ensayo HTTP A/B](../../tests/escala-http.test.js). Publica un artifact JSON por SHA. | [3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3) |

Los commits se suben a `origin/main`. Los cambios locales previos de la guía de
usuario y del ZIP de Flutter quedan fuera de estos commits.
Las correcciones documentales posteriores, incluida la aclaración del autor
de las observaciones y de los responsables de las decisiones, están disponibles
en el [historial publicado de main](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commits/main/).

La integración documental (matriz, ADR-0014, arc42, C4 y retrospectiva) está en
[f8d3048](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/f8d304861aa397ffc82f2e5d43ddd55b2f3a7dc9).
El registro posterior agrega los enlaces y artifacts del pipeline que validó
ese cierre; no cambia código de ejecución.

## 5 ADR actualizados

| ADR | Estado final | Motivo y vínculo |
|---|---|---|
| [0013 Escalabilidad de consultas](../adr/0013-escalabilidad-lecturas-aforo.md) | Aceptado e implementado | RF-01. Define TTL, single-flight, invalidación, configuración, escenarios y límites. Sustituye el diseño previo de caché con versión/write-through de S12/arc42. |
| [0014 Ratificar arquitectura hexagonal](../adr/0014-ratificar-arquitectura-hexagonal.md) | Aceptado | RF-02. Fundamenta el estilo con evidencia de modificabilidad, invariantes, atomicidad, costos y alternativas. |
| [0001 Arquitectura hexagonal](../adr/0001-arquitectura-hexagonal.md) | **Superseded** en su justificación por ADR-0014 | Conserva el registro histórico y enlaza la decisión vigente; no se elimina el estilo. |
| [0004 Concurrencia PostgreSQL](../adr/0004-concurrencia-postgresql.md) | Vigente, complementado | Conserva `SELECT ... FOR UPDATE` y transacción. La caché no sustituye la lectura bloqueada de escritura. |

## 6 Diagramas y arc42

Se actualizan [C4 de contenedores](../c4/c4_level2.md),
[C4 de componentes](../c4/C4_Level3.md) y
[arc42](../arc42/arc42_gimnasio_utb.md): bloques, ejecución, consistencia,
configuración, calidad, riesgos, decisiones y retroalimentación.
S11, S12 y las auditorías conservan su contenido histórico con una nota de
vigencia enlazada a ADR-0013 y a esta entrega.

La [guía de base de datos](../base-de-datos.md#conexiones-límites-de-espera-y-escalabilidad)
incluye presupuestos de conexión, implicaciones para migraciones y dimensionamiento
de réplicas. [ADR-0004](../adr/0004-concurrencia-postgresql.md) incorpora la evidencia
de timeouts y el [contrato OpenAPI 4.1.1](../openapi.yaml) documenta el TTL y la
cabecera `Cache-Control: no-store`, conservando rutas, cuerpos y códigos HTTP.

```mermaid
flowchart LR
    U[App Flutter / cliente HTTP] --> API[API Express]
    API -->|consulta pública| C[Caché local TTL hasta 2 s]
    C -->|miss agrupado| P[Pool PostgreSQL acotado]
    API -->|ready directo| P
    API -->|escritura delegada e invalidación local| T[Transacción: bloqueo, regla, actualización]
    T --> P
    P --> DB[(PostgreSQL: fuente de verdad)]
```

El Compose mantiene una API y un PostgreSQL. Las dos aplicaciones del ensayo
tienen pools y cachés separados dentro de un proceso de pruebas; no representan
dos servidores desplegados. No se añaden balanceador ni Redis. Entre réplicas,
el TTL limita la reutilización de una lectura anterior; no hay lecturas
monótonas ni invalidación distribuida. La API que escribe invalida su caché y
devuelve el resultado confirmado.

## 7 Ausencia de regresiones

**Pipeline de implementación en verde:** [CI run 46395508521](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/actions/runs/46395508521),
SHA [3333251](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/3333251b98ed855ca456a117d794db63b2a331c3),
30/11/2026, concluido a las 09:58:38 UTC. El job pasó instalación, pruebas base,
contrato, mensajería, PostgreSQL real, carga HTTP, dependencias arquitectónicas,
auditoría de vulnerabilidades y firmas de paquetes.

**CI del cierre documental y prueba adicional de timeouts en verde:**
[CI run 46396717742](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/actions/runs/46396717742),
SHA [f8d3048](https://github.com/ISCOUTB/AS_202620_GimnasioUTB/commit/f8d304861aa397ffc82f2e5d43ddd55b2f3a7dc9),
30/11/2026, concluido a las 10:06 UTC. Incluye el commit 1505976 y vuelve a
aprobar todos los pasos. Conserva el [JSON del segundo ensayo](evidencia/ci-f8d3048/escalabilidad.json)
y [metadatos del run](evidencia/ci-f8d3048/run.json). En esa repetición se
mantuvieron 2.000→2 consultas y cero errores; p95 258,68→109,30 ms.

| Verificación | Resultado local | Evidencia en CI de implementación |
|---|---|---|
| Base, incluyendo ocho pruebas nuevas de caché/configuración | 98/98 | Paso de pruebas base aprobado |
| Contrato OpenAPI | 66/66 | Paso de contrato aprobado |
| Mensajería educativa | 9/9 | Paso de mensajería aprobado |
| PostgreSQL: aforo, identidad/QR, alertas | 11/11 tras añadir timeouts reales; cero omitidas | 10/10 en implementación y 11/11 en el cierre con pool agotado, lock timeout, statement timeout y rollback |
| Carga HTTP | 100 simultáneas, 400 lecturas por variante; 100 escrituras | 500 simultáneas, 2.000 lecturas por variante; 100 escrituras |
| Dependencias arquitectónicas | 35 módulos, sin violaciones | Paso `arch:check` aprobado |
| Vulnerabilidades altas/críticas y firmas npm | Verificadas en runner | Ambos pasos aprobados |

**Medición A/B del run enlazado**, Ubuntu, Node v24.22.3 y PostgreSQL 16,
sin proxy, cliente Flutter ni evaluación masiva de alertas:

| Métrica | Sin caché (TTL 0) | Con caché (TTL 2.000 ms) |
|---|---:|---:|
| Solicitudes de lectura por variante | 2.000 | 2.000 |
| Concurrencia HTTP solicitada | 500 | 500 |
| Consultas SQL de estado público | 2.000 | 2 |
| p95 de lectura | 222,27 ms | 85,84 ms |
| Rendimiento en esta ráfaga | 3.203,58 solicitudes/s | 7.451,51 solicitudes/s |
| Errores HTTP | 0 | 0 |

La reducción de consultas fue **99,9%**; supera el umbral de ≥90% y el p95 con
caché fue inferior al límite de 2 s. Las 100 entradas, en cinco grupos de 20,
terminaron con aforo 100 y cero errores. El ensayo también comprueba que el
cierre aparece inmediatamente en el siguiente GET de la instancia escritora
y en la otra después de expirar el TTL.

El [JSON descargado del artifact](evidencia/ci-3333251/escalabilidad.json)
conserva las mediciones exactas. El run publica
`escalabilidad-3333251b98ed855ca456a117d794db63b2a331c3`; se conserva además
[la medición local](evidencia/escalabilidad-local.json), Windows, Node v24.22.1,
PostgreSQL 17: 400→2 consultas y p95 172,96→46,02 ms con concurrencia 100.
Las versiones de PostgreSQL de ambos entornos están diferenciadas.

En este Windows, el intento de 500 conexiones produjo `ECONNREFUSED`; un
servidor HTTP mínimo sin Express ni base también falló (232 respuestas y 268
fallos). Por eso se redujo solo la concurrencia local; el escenario Linux de CI
mantiene 500 y pasó. El ensayo es breve y secuencial (primero sin caché, después
con caché): el calentamiento puede influir en la latencia. La reducción del
número de SELECT es una medida directa; los RPS no son un SLA ni prueban
10.000 sesiones autenticadas, disponibilidad o capacidad sostenida de Dokploy.

Reproducción contra **una base desechable cuyo nombre incluya `test`**, sin
cargar el entorno de producción:

```powershell
npm ci --ignore-scripts
npm run test:base
npm run test:contrato
npm run test:mensajeria
$env:DATABASE_URL = 'postgresql://USUARIO:CLAVE@127.0.0.1:5432/gimnasio_test'
$env:DATABASE_SSL = 'false'
npm run test:postgres
$env:ESCALA_REPORT_PATH = 'artifacts/escalabilidad.json'
npm run test:escala  # 500 simultáneas por defecto
npm run arch:check
```

`ESCALA_CONCURRENCIA=100` permite reproducir el ensayo local. Cada suite crea
y elimina únicamente su esquema aleatorio; no se prueban datos reales.

## 8 Retrospectiva y lecciones por integrante

Este análisis se redacta a partir del código, documentos y ejecuciones de la
entrega. Las lecciones individuales son **propuestas para revisión por cada
integrante**, no citas ni testimonios personales recibidos.

**Qué funcionó.** El puerto permitió añadir una política de lectura sin tocar
reglas de negocio. Las pruebas de carreras evitaron que una lectura antigua
repoblara la caché tras una escritura. Las integraciones verificaron lo que los
dobles no demuestran: rollback, consumo único de QR, contención y timeouts.
CI con PostgreSQL y artifacts dejó evidencia identificable por commit.

**Qué no funcionó.** La explicación inicial de la arquitectura daba demasiado
peso a las pruebas y no mostraba un cambio operativo como evidencia. La CI
anterior podía quedar verde sin ejecutar PostgreSQL, aunque el producto depende
de su atomicidad. Los documentos mantenían propuestas de caché con versión
como si fueran el único diseño posible y mezclaban objetivos con capacidades
implementadas. La población universitaria no se había traducido a un modelo
de solicitudes medible. El registro inicial no distinguía con claridad al autor de las observaciones
de quienes decidieron aceptarlas o rechazarlas; el equipo aclaró que el autor
fue un estudiante invitado por el profesor y las decisiones fueron de sus integrantes.

**Qué haríamos distinto.** Definir desde el inicio usuarios activos, frecuencia
de sondeo, mezcla de operaciones y presupuesto de latencia; ejecutar PostgreSQL
en CI desde la primera transacción; medir antes/después con carga sostenida y
orden de ejecución alternado; registrar la recomendación con revisor, fecha,
decisión y commit en el momento de recibirla. Probar login y alertas con miles
de preferencias antes de prometer capacidad institucional. Una caché pública
rápida no corrige la contención de alertas dentro de las escrituras.

| Integrante | Lección específica propuesta | Qué haría distinto y cómo comprobarlo |
|---|---|---|
| Sebastián Felipe Caicedo Acosta | Una transacción correcta en pruebas pequeñas puede agotar el pool o esperar demasiado bajo contención; las reglas de consistencia necesitan presupuestos operativos. | Incorporar desde el primer adapter pruebas reales de pool agotado, bloqueo y sentencia lenta; exigir rollback y conexión reutilizable, como el subtest añadido en esta entrega. |
| Pedro Luis Pallares De La Hoz | Un diagrama y un ADR deben declarar la garantía realmente implementada: TTL local no equivale a versión global ni frescura extremo a extremo. | Revisar cada cambio contra arc42, C4 y matriz; separar diseño futuro de estado vigente y conservar artifact/run por SHA. Registrar también el origen preciso de cada observación. |
| Rodrigo Andrés Facio Lince Beltrán | El sondeo de 15 s de Flutter multiplica el tráfico según usuarios activos; ampliar capacidad física del gimnasio no aumenta la capacidad del backend ni reduce la espera visual del cliente. | Medir cliente, proxy y API juntos, incluyendo sesiones y alertas; repetir pruebas sostenidas con cantidades explícitas de usuarios antes de comunicar capacidad institucional. |

Permanece por confirmar con los integrantes la redacción personal de sus
lecciones. La autoría de ambas observaciones y la responsabilidad de las
decisiones ya fueron aclaradas por el equipo y están registradas en la matriz.
