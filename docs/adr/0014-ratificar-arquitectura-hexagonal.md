# ADR 0014 Ratificar la arquitectura hexagonal y su justificación

## Estado

Aceptada por los integrantes del equipo el 30 de noviembre de 2026.
Sustituye (**supersedes**) la justificación
de [ADR-0001](0001-arquitectura-hexagonal.md), conservando el estilo y sus reglas
de dependencias. Se relaciona con RF-02 de la
[matriz de retroalimentación](../entrega-final/README.md#1-matriz-de-retroalimentación).

## Observación y decisión

Un estudiante invitado por el profesor señaló que el motivo de la arquitectura
debía justificarse mejor y no limitarse a facilitar las pruebas. Los integrantes
del proyecto evaluaron la observación y decidieron **rechazarla**. La decisión
corresponde al equipo, no al estudiante invitado ni al profesor.
Se rechaza la premisa de que la facilidad de pruebas sea la única
razón para adoptar el estilo; no se atribuye al revisor una petición de cambiar
de arquitectura. Se reconoce que la explicación anterior daba demasiado peso a
las pruebas y se aclara aquí la motivación. Esta mejora de redacción no cambia
el rechazo decidido por los integrantes para RF-02.

Se mantiene un **monolito modular con puertos y adaptadores** por estos motivos
verificables en el código actual:

1. **Reglas compartidas entre canales de acceso.** Entrada manual, QR y cédula
   pasan por los casos de uso y aplican las reglas de apertura, capacidad y
   transición del mismo dominio. Tener SQL y reglas duplicadas en controladores
   permitiría que un canal aceptara una entrada que otro rechaza.
2. **Aislar el cambio operativo de las reglas.** La mejora de escalabilidad de
   [ADR-0013](0013-escalabilidad-lecturas-aforo.md) agrega un decorador de
   infraestructura e inyección en el composition root sin modificar los casos
   de uso ni el dominio. El TTL, el pool y Express no se convierten en reglas
   de negocio. Este cambio aplicado es evidencia de modificabilidad, además
   de las pruebas de sustitución del repositorio.
3. **Atomicidad local explícita.** El puerto ofrece una operación de transición
   atómica. El adapter PostgreSQL protege la fila y ejecuta los callbacks de
   identidad y alertas dentro de la misma transacción; el router recibe el
   resultado confirmado. Conservar un solo despliegue y una base evita tener
   que coordinar ese invariante con sagas o transacciones distribuidas.
4. **Control de dependencias verificable.** `npm run arch:check` impide importar
   infraestructura desde dominio/aplicación, dependencia entre módulos y ciclos.
   La separación tiene un control automático en cada push.

Las pruebas aisladas son una consecuencia útil de esos límites, y las
integraciones PostgreSQL son necesarias para comprobar lo que los dobles no
demuestran. La arquitectura por sí sola no mejora throughput: eso depende de
la caché, las consultas, las transacciones y el dimensionamiento medidos.

## Alternativas y costos asumidos

**Capas con inversión de dependencias:** también pueden aislar el dominio y
mantener transacciones. No son técnicamente inferiores por definición. Adoptar
ahora otra convención exige mover componentes y revisar contratos sin resolver
un cuello de botella adicional al que ya aborda ADR-0013.

**Controladores con SQL directo:** reducen archivos en una aplicación pequeña,
pero mezclan transporte, errores de infraestructura y reglas reutilizadas por
tres canales. Aumentan los puntos que se deben modificar al cambiar una regla.

**Servicios independientes:** permiten despliegues separados, pero separar
aforo e identidad rompe la transacción local del QR y exige diseñar recuperación
ante fallos parciales. La observación recibida no demuestra que se necesite esa
independencia de despliegue.

El estilo actual cuesta más archivos, funciones inyectadas y disciplina. El
composition root acumula responsabilidades y los callbacks comparten un cliente
transaccional concreto: no se promete cambiar de motor SQL ni extraer módulos
sin trabajo adicional. La estructura no corrige el token de operador compartido,
el único PostgreSQL ni la evaluación de alertas bajo el bloqueo del aforo.

## Cuándo revisar la decisión

Reabrir si un módulo necesita despliegue independiente demostrado por métricas,
si la orquestación entre módulos concentra reglas en el composition root, o si
las dependencias impiden cambiar una regla sin tocar varios canales. Medir costo
de cambios y contención antes de añadir capas o servicios.

## Evidencia

- [Composición](../../src/server.js) y [puerto atómico](../../src/modules/aforo/application/ports/aforo-repository.port.js).
- [Reglas de aforo](../../src/modules/aforo/domain/aforo.js) y [adapter transaccional](../../src/modules/aforo/infrastructure/persistence/aforo-postgres.adapter.js).
- [Decorador aplicado](../../src/modules/aforo/infrastructure/persistence/aforo-cache.adapter.js).
- [Reglas automáticas](../../.dependency-cruiser.cjs) e [integraciones](../../tests/postgres/aforo-postgres.integration.test.js).
