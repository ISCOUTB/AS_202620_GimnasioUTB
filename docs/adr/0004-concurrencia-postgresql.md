# ADR-0004: Control de concurrencia y consistencia del aforo mediante PostgreSQL

## Estado

Aceptada. Complementada el 30/11/2026 por
[ADR-0013](0013-escalabilidad-lecturas-aforo.md), que agrega caché pública,
pool acotado y timeouts sin cambiar el bloqueo transaccional de las escrituras.

## Contexto

El backend mantiene un contador actual de aforo. Varias operaciones de entrada o salida pueden ocurrir concurrentemente.

Una implementación basada simplemente en leer el contador, modificarlo en memoria y guardar el resultado podría perder actualizaciones si varias operaciones leen simultáneamente el mismo valor. El contador es un estado compartido y debe mantenerse consistente para las transiciones aceptadas.

## Decisión

Se utiliza PostgreSQL como mecanismo de persistencia y consistencia para las actualizaciones concurrentes del contador. `AforoPostgresAdapter` ejecuta las escrituras en una transacción:

```text
BEGIN
-> SELECT ... FOR UPDATE
-> transición del dominio
-> UPDATE
-> COMMIT
```

Ante un error después de iniciar la transacción, el adapter intenta:

```text
ROLLBACK
```

`SELECT ... FOR UPDATE` bloquea la fila de estado seleccionada mientras la transacción está activa. De esta forma, las actualizaciones concurrentes sobre esa fila se serializan. El adapter gestiona la conexión, la transacción, el bloqueo, la actualización y la confirmación o reversión; la transición sigue definida por la función de dominio `aplicarAcceso`.

El dominio no depende directamente de PostgreSQL. El caso de uso solicita `actualizarAforo(transicionar)` mediante `AforoRepositoryPort`, cuya implementación real en el servidor es `AforoPostgresAdapter`.

## Consecuencias positivas

- Evita lost updates en las actualizaciones concurrentes sobre la fila protegida.
- Mantiene la transición y su escritura dentro de una transacción.
- Permite intentar rollback ante errores y conservar el estado anterior cuando la transacción no confirma.
- Mantiene la persistencia real del contador en PostgreSQL.
- Conserva la regla de negocio en el dominio, sin acoplarla al driver.

## Consecuencias y limitaciones

Esta decisión no implica:

- deduplicación de estudiantes;
- identidad de usuario;
- historial de entradas o salidas;
- detección de accesos repetidos de una misma persona;
- garantía de resultados ante cualquier carga imaginable;
- alta disponibilidad;
- despliegue cloud.

La evidencia actual es una prueba de integración PostgreSQL que ejecuta 20 operaciones concurrentes y comprueba que el estado final coincide con esas entradas. **Esta evidencia valida la estrategia de concurrencia del adaptador bajo el escenario probado; no constituye una prueba de carga ni una garantía de comportamiento para cargas arbitrarias.**

## Alternativas consideradas

### Leer, modificar y guardar sin bloqueo

No se eligió porque varias operaciones podrían leer el mismo valor y sobrescribirse entre sí, perdiendo actualizaciones.

### Bloqueo optimista con versión

Podría detectar conflictos mediante una versión del registro y requerir reintentos. No se adoptó para el alcance actual, que protege una única fila centralizada con el bloqueo de PostgreSQL.

### Redis u otro mecanismo externo

No se añadió otra infraestructura. PostgreSQL ya es la persistencia real y `SELECT ... FOR UPDATE` controla directamente las actualizaciones concurrentes de la fila de estado.

## Evidencia

- Implementación: `src/modules/aforo/infrastructure/persistence/aforo-postgres.adapter.js`.
- Pruebas: `tests/postgres/aforo-postgres.integration.test.js`.
- El subtest de concurrencia se denomina `serializa 20 entradas concurrentes sin lost updates`. En ese escenario ejecuta 20 entradas concurrentes y verifica que el valor final sea 20.
- El mismo archivo comprueba persistencia entre instancias, rechazo de salida cuando el aforo está en cero y rollback ante un error producido por PostgreSQL.
- La ampliación de entrega final comprueba agotamiento de pool, `lock_timeout`
  ante una fila retenida por otra transacción y `statement_timeout` con
  `pg_sleep`. Verifica que el contador no cambie tras el rechazo y que la conexión
  se pueda reutilizar. El test usa presupuestos más cortos que los del runtime
  para provocar esos fallos de forma controlada.
- El [ensayo HTTP](../../tests/escala-http.test.js) agrega 100 entradas en grupos
  de 20 entre dos aplicaciones con pools separados, además de 2.000 lecturas
  por variante con concurrencia 500. La [entrega y los runs](../entrega-final/README.md#7-ausencia-de-regresiones)
  distinguen esta prueba breve del rendimiento del deployment completo.

## Relación con otros ADR

- [ADR-0014](0014-ratificar-arquitectura-hexagonal.md) ratifica Ports and Adapters y sustituye la justificación histórica de [ADR-0001](0001-arquitectura-hexagonal.md).
- [ADR-0003](0003-comunicacion-sincrona-asincrona.md) documenta la API REST síncrona y que la persistencia termina antes de responder.
