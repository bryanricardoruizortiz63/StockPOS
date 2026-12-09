import { describe, expect, test } from 'vitest';
import { db } from './db';
import { signerFor } from './signature';

describe('firma del patrono en documentos', () => {
  test('documento emitido sin imagen usa la firma guardada de quien lo firmó', async () => {
    await db.signatures.put({ id: 'adm1', userId: 'adm1', image: 'data:image/png;base64,AAA', name: 'Ana', title: 'Dueña', updatedAt: 1 });
    const s = await signerFor({ userId: 'adm1', name: 'Ana', title: 'Gerente', at: 5 });
    expect(s?.image).toBe('data:image/png;base64,AAA');
    expect(s?.title).toBe('Gerente'); // lo que dice el documento se respeta
  });
  test('documento sin firmante usa la firma de administrador más reciente', async () => {
    await db.signatures.put({ id: 'adm2', userId: 'adm2', image: 'data:image/png;base64,BBB', name: 'Bryan', title: 'Administrador', updatedAt: 9 });
    const s = await signerFor(undefined);
    expect(s?.name).toBe('Bryan');
    expect(s?.image).toBe('data:image/png;base64,BBB');
  });
  test('si el documento ya trae firma, no se toca', async () => {
    const orig = { userId: 'x', name: 'X', image: 'data:image/png;base64,CCC', at: 1 };
    expect(await signerFor(orig)).toBe(orig);
  });
});
