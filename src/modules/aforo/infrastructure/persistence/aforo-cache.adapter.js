const { performance } = require('node:perf_hooks');
const { AforoRepositoryPort } = require('../../application/ports/aforo-repository.port');

/** Caché por proceso; las escrituras siempre usan el repositorio transaccional. */
class AforoCacheAdapter extends AforoRepositoryPort {
  constructor(repository, { ttlMs = 2000, ahora = () => performance.now() } = {}) {
    super();
    if (!Number.isInteger(ttlMs) || ttlMs < 0 || ttlMs > 2000) {
      throw new RangeError('AFORO_CACHE_TTL_MS debe ser un entero entre 0 y 2000');
    }
    this.repository = repository;
    this.ttlMs = ttlMs;
    this.ahora = ahora;
    this.generacion = 0;
    this.entrada = null;
    this.pendiente = null;
  }

  invalidar() {
    this.generacion += 1;
    this.entrada = null;
    this.pendiente = null;
  }

  async obtenerEstado() {
    if (this.ttlMs === 0) return this.repository.obtenerEstado();
    if (this.entrada && this.ahora() < this.entrada.vence) {
      return { ...this.entrada.estado };
    }
    if (!this.pendiente) {
      const generacion = this.generacion;
      // El TTL empieza antes del SELECT: una consulta lenta no extiende la frescura.
      const vence = this.ahora() + this.ttlMs;
      const carga = Promise.resolve().then(() => this.repository.obtenerEstado());
      this.pendiente = carga;
      carga.then((estado) => {
        if (generacion === this.generacion && this.ahora() < vence) {
          this.entrada = { estado: { ...estado }, vence };
        }
      }).finally(() => {
        if (this.pendiente === carga) this.pendiente = null;
      }).catch(() => {}); // El error original se propaga a todos los lectores.
    }
    return { ...await this.pendiente };
  }

  async obtenerAforoActual() {
    return (await this.obtenerEstado()).aforoActual;
  }

  async actualizarAforo(...args) {
    try {
      return await this.repository.actualizarAforo(...args);
    } finally {
      // También invalida ante un COMMIT de resultado incierto.
      this.invalidar();
    }
  }

  async modificarEstado(...args) {
    try {
      return await this.repository.modificarEstado(...args);
    } finally {
      this.invalidar();
    }
  }
}

module.exports = { AforoCacheAdapter };
