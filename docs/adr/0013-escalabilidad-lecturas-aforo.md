# ADR 0013 Escalabilidad de las consultas de aforo

## Estado

Aceptada por los integrantes del equipo e implementada el 30 de noviembre de 2026. Responde a RF-01 de la
[matriz de entrega](../entrega-final/README.md#1-matriz-de-retroalimentación).
Complementa [ADR-0004](0004-concurrencia-postgresql.md) sin sustituir su bloqueo
transaccional. Sustituye el diseño de caché de arc42 §8.6 y S12 §4: se usa
invalidación local, sin requerir una columna `version` ni implementar write-through.

## Contexto y objetivo verificable

La población de una universidad consulta el aforo desde fuera del gimnasio.
Su capacidad física, predeterminada en 30, no determina el número de usuarios
de la API. Una consulta SQL por cada sondeo del cliente consume conexiones y
CPU que también necesitan los accesos y las sesiones.

Hipótesis de dimensionamiento, no matrícula verificada: 10.000 usuarios
consultando cada 15 s equivalen a unas 667 consultas/s en promedio. Las ráfagas
y los logins requieren mediciones distintas. El escenario de aceptación en CI
es 500 solicitudes HTTP simultáneas en cuatro rondas, 2.000 consultas por
variante, usando dos aplicaciones Express y PostgreSQL real. Se exige cero
errores, p95 de lectura con caché < 2 s y reducción de SELECT públicos ≥ 90%.
Esto es una prueba breve de componente; no certifica 10.000 usuarios en producción.

## Decisión implementada

- Decorar `AforoRepositoryPort` con `AforoCacheAdapter` en el composition root.
  Solo las lecturas públicas reutilizan el estado. Agrupar las lecturas
  simultáneas pendientes en una promesa por instancia (single-flight).
- TTL predeterminado de 2.000 ms, contado desde antes de iniciar la consulta
  con reloj monótono. `AFORO_CACHE_TTL_MS=0` deshabilita la caché; rango 0–2.000.
  Una consulta que tarda más que su TTL no se almacena. No servir entradas vencidas
  cuando falla la base; una entrada todavía vigente puede seguir respondiendo.
- Invalidar después de toda escritura o cambio de configuración, incluso ante
  error, por la posibilidad de un COMMIT de resultado incierto. Una generación
  impide que una lectura pendiente anterior a la invalidación repueble la caché.
  Devolver copias para que los consumidores no modifiquen el valor almacenado.
- Las escrituras, callbacks de identidad y alertas siguen dentro de la
  transacción PostgreSQL. No validar capacidad, apertura ni consumo de QR contra
  una lectura cacheada. `/ready` consulta directamente el repositorio real.
- `Cache-Control: no-store` evita añadir una segunda caché HTTP al TTL interno.
- Acotar cada pool: 10 conexiones por defecto, 2.000 ms para obtener conexión,
  5.000 ms por sentencia, 1.000 ms de espera por bloqueo, 10.000 ms de transacción
  inactiva y 30.000 ms de conexión ociosa. Los cuatro primeros presupuestos se
  configuran con `PG_POOL_MAX`, `PG_CONNECTION_TIMEOUT_MS`,
  `PG_STATEMENT_TIMEOUT_MS` y `PG_LOCK_TIMEOUT_MS`. No son un timeout HTTP total
  ni un límite de tamaño de la cola del pool.
- Aprovisionar PostgreSQL 16 en CI y ejecutar integraciones y carga en cada push.
  Conservar el informe JSON como artifact del run.

## Alternativas y consecuencias

**Consultar siempre PostgreSQL:** consistencia de lectura más inmediata, pero
el trabajo SQL crece con cada sondeo. Permanece disponible con TTL cero.

**Redis compartido:** permitiría coordinar invalidaciones entre réplicas, con
operación, credenciales y fallos adicionales. Una caché de un solo estado y TTL
corto resuelve primero la presión de lectura sin añadir otro servicio.

**Microservicios o fragmentar el contador:** no eliminan por sí solos el punto
de serialización; dividir las escrituras complica el invariante de aforo y la
atomicidad QR/estudiante/alerta. No se requieren para este cambio.

**Write-through con versión:** permitiría comprobar orden de versiones, pero
requiere migración y ampliar respuestas del puerto. La invalidación evita
repoblar con lecturas locales anteriores y no necesita esa migración. No ofrece
lecturas monótonas entre réplicas: una segunda instancia puede mostrar un valor
anterior hasta expirar su TTL.

La antigüedad de reutilización de la caché se limita a 2 s desde el inicio del
SELECT. El tiempo de consulta, transporte y entrega al usuario se añade a la
latencia; el polling Flutter de 15 s tampoco se reduce con este cambio. No se
afirma frescura extremo a extremo de 2 s. El cliente que escribe recibe el
resultado confirmado; el siguiente GET local vuelve a la base.

El Compose conserva una API y un PostgreSQL. Las dos APIs del ensayo tienen
cachés y pools separados pero viven en un proceso de pruebas: no acreditan un
balanceador, failover ni despliegue horizontal en producción. Antes de aumentar
réplicas debe cumplirse `réplicas × PG_POOL_MAX + conexiones administrativas <
max_connections`, reservando margen y midiendo login, alertas y escrituras.

## Evidencia y revisión

- [Caché y composición](../../src/modules/aforo/infrastructure/persistence/aforo-cache.adapter.js).
- [Regresiones y carreras de caché](../../tests/aforo-cache.test.js).
- [Ensayo HTTP A/B](../../tests/escala-http.test.js).
- [Resultados y runs de entrega](../entrega-final/README.md).

Revisar si el p95 supera 2 s, aparecen errores de pool/bloqueo, se necesita
lectura monótona entre réplicas o el costo de evaluar alertas dentro de cada
transacción domina la latencia. El siguiente paso debe medir esos componentes
antes de aumentar conexiones o introducir Redis.
