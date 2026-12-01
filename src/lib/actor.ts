/** Usuario que está usando la app ahora (para registrar quién hizo cada movimiento). */
let current = 'system';
export const setActor = (userId: string | undefined) => { current = userId ?? 'system'; };
export const actor = () => current;
