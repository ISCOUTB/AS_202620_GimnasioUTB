const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const http = require('node:http');
const { setTimeout: esperar } = require('node:timers/promises');
const { Pool } = require('pg');
const { crearOpcionesPoolPostgres } = require('../src/shared/postgres-pool');
const { AforoPostgresAdapter } = require('../src/modules/aforo/infrastructure/persistence/aforo-postgres.adapter');
const { createApp } = require('../src/server');

const TOKEN = 'operador-sintetico-prueba-escala-2026';
const CONCURRENCIA = Number(process.env.ESCALA_CONCURRENCIA || 500);
assert.ok(Number.isInteger(CONCURRENCIA) && CONCURRENCIA >= 2 && CONCURRENCIA <= 1000);
const RONDAS = 4;

async function cargaLecturas(bases) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: Math.ceil(CONCURRENCIA / bases.length) });
  const latencias = [];
  const inicio = performance.now();
  try {
  for (let ronda = 0; ronda < RONDAS; ronda++) {
    await Promise.all(Array.from({ length: CONCURRENCIA }, async (_, i) => {
      const antes = performance.now();
      const estado = await new Promise((resolve, reject) => {
        const req = http.get(`${bases[i % bases.length]}/api/v1/aforo`, { agent }, (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { body += chunk; });
          res.on('error', reject);
          res.on('end', () => {
            try { assert.equal(res.statusCode, 200); resolve(JSON.parse(body)); } catch (error) { reject(error); }
          });
        });
        req.setTimeout(10000, () => req.destroy(new Error('Timeout HTTP de carga')));
        req.on('error', reject);
      });
      assert.equal(estado.data.aforoActual, 0);
      latencias.push(performance.now() - antes);
    }));
  }
  latencias.sort((a, b) => a - b);
  const duracionMs = performance.now() - inicio;
  return {
    solicitudes: latencias.length, concurrencia: CONCURRENCIA,
    duracionMs, solicitudesPorSegundo: latencias.length / (duracionMs / 1000),
    p95Ms: latencias[Math.ceil(latencias.length * 0.95) - 1], errores: 0,
  };
  } finally {
    agent.destroy();
  }
}

test(`escala HTTP: ${CONCURRENCIA} lectores, comparación sin/con caché y escrituras entre dos APIs`, { timeout: 60000 }, async () => {
  const url = process.env.DATABASE_URL;
  assert.ok(url, 'test:escala requiere DATABASE_URL de pruebas; no se omite silenciosamente');
  assert.match(decodeURIComponent(new URL(url).pathname), /test/i);
  const schema = `escala_test_${randomUUID().replace(/-/g, '')}`;
  const admin = new Pool(crearOpcionesPoolPostgres(url));
  const adapters = [];
  const servers = [];
  let creado = false;
  const informe = { fecha: new Date().toISOString(), node: process.version, instanciasHttp: 2,
    entorno: 'Dos aplicaciones Express en un proceso de pruebas y PostgreSQL real; sin proxy ni Flutter' };
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    creado = true;
    for (let i = 0; i < 2; i++) adapters.push(new AforoPostgresAdapter({ connectionString: url, schema }));
    await adapters[0].pool.query(await fs.readFile(path.join(__dirname,
      '../src/modules/aforo/infrastructure/persistence/schema.sql'), 'utf8'));
    let consultas = 0;
    const repos = adapters.map((adapter) => ({
      obtenerEstado: () => { consultas++; return adapter.obtenerEstado(); },
      obtenerAforoActual: () => adapter.obtenerAforoActual(),
      actualizarAforo: (...args) => adapter.actualizarAforo(...args),
      modificarEstado: (...args) => adapter.modificarEstado(...args),
    }));
    const levantar = (ttl) => repos.map((aforoRepository) => {
      const server = createApp({ aforoRepository, operadorToken: TOKEN, aforoCacheTtlMs: ttl })
        .listen({ port: 0, host: '127.0.0.1', backlog: 2048 });
      servers.push(server);
      return server;
    });
    const basesDe = async (apps) => Promise.all(apps.map(async (server) => {
      if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${server.address().port}`;
      assert.equal((await fetch(`${base}/health`)).status, 200);
      return base;
    }));
    const sinCache = await basesDe(levantar(0));
    informe.sinCache = { ...await cargaLecturas(sinCache), consultasPostgres: consultas };
    consultas = 0;
    const conCache = await basesDe(levantar(2000));
    informe.conCache = { ...await cargaLecturas(conCache), consultasPostgres: consultas };
    informe.reduccionConsultas = 1 - informe.conCache.consultasPostgres / informe.sinCache.consultasPostgres;
    assert.equal(informe.sinCache.consultasPostgres, CONCURRENCIA * RONDAS);
    assert.ok(informe.reduccionConsultas >= 0.9, 'reducir al menos 90% las lecturas SQL');
    assert.ok(informe.conCache.p95Ms < 2000, 'p95 de lectura menor a 2 s en este escenario');

    await adapters[0].pool.query('UPDATE aforo_estado SET capacidad_maxima = 10000 WHERE id = 1');
    const inicioEscrituras = performance.now();
    for (let ronda = 0; ronda < 5; ronda++) {
      await Promise.all(Array.from({ length: 20 }, async (_, i) => {
        const respuesta = await fetch(`${conCache[i % 2]}/api/v1/aforo/acceso`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify({ tipoAcceso: 'ENTRADA' }),
        });
        assert.equal(respuesta.status, 201);
        await respuesta.json();
      }));
    }
    assert.equal(await adapters[0].obtenerAforoActual(), 100, 'sin pérdida de actualizaciones');
    informe.escrituras = { solicitudes: 100, concurrencia: 20, aforoFinal: 100,
      errores: 0, duracionMs: performance.now() - inicioEscrituras };
    // Ambas APIs llenan su caché. Un COMMIT en la primera no invalida la segunda.
    for (const base of conCache) await fetch(`${base}/api/v1/aforo`).then((r) => r.json());
    const cierre = await fetch(`${conCache[0]}/api/v1/aforo/estado`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ abierto: false }),
    });
    assert.equal(cierre.status, 200);
    await cierre.json();
    assert.equal((await fetch(`${conCache[0]}/api/v1/aforo`).then((r) => r.json())).data.abierto, false);
    await esperar(2050);
    assert.equal((await fetch(`${conCache[1]}/api/v1/aforo`).then((r) => r.json())).data.abierto, false);
    informe.convergencia = 'Cierre visible inmediatamente en API escritora y en la otra tras expirar TTL de 2000 ms';
    console.log(`RESULTADO_ESCALA ${JSON.stringify(informe)}`);
    if (process.env.ESCALA_REPORT_PATH) {
      await fs.mkdir(path.dirname(process.env.ESCALA_REPORT_PATH), { recursive: true });
      await fs.writeFile(process.env.ESCALA_REPORT_PATH, JSON.stringify(informe, null, 2) + '\n');
    }
  } finally {
    for (const server of servers) {
      server.closeIdleConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await Promise.all(adapters.map((adapter) => adapter.cerrar()));
    if (creado) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
