const test = require('node:test');
const assert = require('node:assert/strict');
const { AforoCacheAdapter } = require('../src/modules/aforo/infrastructure/persistence/aforo-cache.adapter');
const { AforoMemoriaAdapter } = require('../src/modules/aforo/infrastructure/persistence/aforo-memoria.adapter');
const { crearOpcionesPoolPostgres } = require('../src/shared/postgres-pool');
const { createApp } = require('../src/server');

function diferida() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fallo) => { resolve = ok; reject = fallo; });
  return { promise, resolve, reject };
}

test('1000 lectores simultáneos comparten una consulta y reciben copias independientes', async () => {
  const lectura = diferida();
  let consultas = 0;
  let reloj = 0;
  const cache = new AforoCacheAdapter({ obtenerEstado: () => { consultas++; return lectura.promise; } }, {
    ahora: () => reloj,
  });
  const lectores = Array.from({ length: 1000 }, () => cache.obtenerEstado());
  lectura.resolve({ aforoActual: 7 });
  const estados = await Promise.all(lectores);
  assert.equal(consultas, 1);
  estados[0].aforoActual = 999;
  assert.equal((await cache.obtenerEstado()).aforoActual, 7);
  reloj = 2000;
  await cache.obtenerEstado();
  assert.equal(consultas, 2, 'el TTL no se renueva con los hits');
});

test('la duración de una consulta lenta se descuenta del TTL', async () => {
  let reloj = 0;
  let consultas = 0;
  const cache = new AforoCacheAdapter({ obtenerEstado: async () => {
    consultas++;
    reloj += 2100;
    return { aforoActual: 0 };
  } }, { ahora: () => reloj });
  await cache.obtenerEstado();
  await cache.obtenerEstado();
  assert.equal(consultas, 2);
});

test('una lectura anterior al COMMIT no repuebla la caché tras invalidarla', async () => {
  const vieja = diferida();
  let consultas = 0;
  const cache = new AforoCacheAdapter({
    obtenerEstado: () => ++consultas === 1 ? vieja.promise : Promise.resolve({ aforoActual: 1 }),
    actualizarAforo: async () => 1,
  });
  const pendiente = cache.obtenerEstado();
  await cache.actualizarAforo(() => 1);
  assert.equal((await cache.obtenerEstado()).aforoActual, 1);
  vieja.resolve({ aforoActual: 0 });
  await pendiente;
  assert.equal((await cache.obtenerEstado()).aforoActual, 1);
  assert.equal(consultas, 2);
});

test('los errores no se cachean y todos los lectores pueden reintentar', async () => {
  let consultas = 0;
  const cache = new AforoCacheAdapter({ obtenerEstado: async () => {
    if (++consultas === 1) throw new Error('DB caída');
    return { aforoActual: 3 };
  } });
  const resultados = await Promise.allSettled(Array.from({ length: 50 }, () => cache.obtenerEstado()));
  assert.ok(resultados.every((r) => r.status === 'rejected'));
  assert.equal((await cache.obtenerEstado()).aforoActual, 3);
  assert.equal(consultas, 2);
});

test('escrituras y cambios de apertura/capacidad invalidan incluso si fallan', async () => {
  const real = new AforoMemoriaAdapter();
  const cache = new AforoCacheAdapter(real);
  await cache.obtenerEstado();
  await cache.actualizarAforo(() => 2);
  assert.equal(await cache.obtenerAforoActual(), 2);
  await cache.modificarEstado(() => ({ abierto: false, capacidadMaxima: 100 }));
  assert.equal((await cache.obtenerEstado()).abierto, false);
  assert.equal((await cache.obtenerEstado()).capacidadMaxima, 100);
  await assert.rejects(cache.actualizarAforo(() => { throw new Error('rechazo'); }), /rechazo/);
  assert.equal(cache.entrada, null);
});

test('TTL cero deshabilita la caché y se rechazan configuraciones fuera de rango', async () => {
  let consultas = 0;
  const cache = new AforoCacheAdapter({ obtenerEstado: async () => ({ aforoActual: ++consultas }) }, { ttlMs: 0 });
  assert.equal(await cache.obtenerAforoActual(), 1);
  assert.equal(await cache.obtenerAforoActual(), 2);
  for (const ttlMs of [-1, 2001, NaN, 1.5]) {
    assert.throws(() => new AforoCacheAdapter({}, { ttlMs }), /TTL/);
  }
});

test('readiness evita la caché y un cierre se valida con el estado transaccional', async (t) => {
  const real = new AforoMemoriaAdapter();
  const server = createApp({ aforoRepository: real, operadorToken: 'x'.repeat(32) }).listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const leer = await fetch(`${base}/api/v1/aforo`);
  assert.equal(leer.headers.get('cache-control'), 'no-store');
  await leer.json();
  // Simula cambio en otra instancia: esta API conserva una lectura pública anterior.
  await real.modificarEstado(() => ({ abierto: false }));
  const respuesta = await fetch(`${base}/api/v1/aforo/acceso`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'x'.repeat(32)}` },
    body: JSON.stringify({ tipoAcceso: 'ENTRADA' }),
  });
  assert.equal(respuesta.status, 409);
  assert.equal((await respuesta.json()).code, 'GIMNASIO_CERRADO');
  await fetch(`${base}/api/v1/aforo`).then((r) => r.json());
  real.obtenerAforoActual = async () => { throw new Error('DB caída'); };
  assert.equal((await fetch(`${base}/ready`)).status, 503);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('pool acota conexiones y esperas, conserva TLS y valida configuración', () => {
  const url = 'postgresql://runtime:prueba@localhost/gym_test';
  const opciones = crearOpcionesPoolPostgres(url, {}, { DATABASE_SSL: 'false' });
  assert.equal(opciones.max, 10);
  assert.equal(opciones.connectionTimeoutMillis, 2000);
  assert.equal(opciones.statement_timeout, 5000);
  assert.equal(opciones.lock_timeout, 1000);
  assert.equal(opciones.idle_in_transaction_session_timeout, 10000);
  assert.equal(opciones.ssl, false);
  assert.equal(crearOpcionesPoolPostgres(url, {}, { PG_POOL_MAX: '5' }).max, 5);
  for (const [nombre, valor] of [['PG_POOL_MAX', '0'], ['PG_POOL_MAX', '101'],
    ['PG_CONNECTION_TIMEOUT_MS', ''], ['PG_STATEMENT_TIMEOUT_MS', 'abc'], ['PG_LOCK_TIMEOUT_MS', '-1']]) {
    assert.throws(() => crearOpcionesPoolPostgres(url, {}, { [nombre]: valor }), /debe ser un entero/);
  }
});
