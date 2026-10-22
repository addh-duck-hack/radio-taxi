import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = { MONGODB_URI: 'mongodb://localhost/test', JWT_SECRET: 'secreto-de-16-caracteres' };

describe('config', () => {
  it('acepta PUBLIC_API_URL vacía como no definida', () => {
    expect(loadConfig({ ...base, PUBLIC_API_URL: '' }).PUBLIC_API_URL).toBeUndefined();
  });

  it('lee los dominios del servidor', () => {
    const config = loadConfig({
      ...base,
      PANEL_ORIGIN: 'https://taxi-panel.duck-hack.cloud',
      PUBLIC_API_URL: 'https://taxi-api.duck-hack.cloud',
    });
    expect(config.PANEL_ORIGIN).toBe('https://taxi-panel.duck-hack.cloud');
    expect(config.PUBLIC_API_URL).toBe('https://taxi-api.duck-hack.cloud');
  });

  it('rechaza un PANEL_ORIGIN que no es URL', () => {
    expect(() => loadConfig({ ...base, PANEL_ORIGIN: 'taxi-panel' })).toThrow();
  });
});
