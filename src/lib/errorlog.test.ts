import { describe, expect, it } from 'vitest';
import { ignorable, isStaleChunk, scrub } from './errorlog';

describe('registro de errores', () => {
  it('borra correos, teléfonos, montos, tokens, llaves e ids', () => {
    const s = scrub('juan.perez@gmail.com 787-555-1234 $1,234.56 eyJhbGc.eyJzdWIi.abc sb_secret_abcdefgh123 7e3859d2-0a8f-462a-b901-5786094a7843 https://x.co/a?pin=1234');
    expect(s).toBe('[correo] [número] [número] [token] [llave] :id https://x.co/a');
  });
  it('deja las líneas de la pila', () => {
    expect(scrub('at f (https://x.github.io/StockPOS/assets/index-B3x.js:1:23456)')).toContain('index-B3x.js:1:23456');
  });
  it('ignora fallas de internet y extensiones', () => {
    expect(ignorable('TypeError: Failed to fetch')).toBe(true);
    expect(ignorable('Load failed')).toBe(true);
    expect(ignorable('x is undefined', 'at chrome-extension://abc/y.js')).toBe(true);
    expect(ignorable("Cannot read properties of undefined (reading 'price')")).toBe(false);
  });
  it('reconoce pantallas viejas después de publicar', () => {
    expect(isStaleChunk('Failed to fetch dynamically imported module: https://x/assets/Inventory-abc.js')).toBe(true);
  });
});
