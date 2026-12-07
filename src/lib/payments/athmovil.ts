/**
 * ATH Móvil: el cliente paga a la cuenta ATH Business de la tienda y el cajero
 * escribe el número de referencia que aparece en la confirmación.
 */
export function validAthReference(ref: string) {
  return /^[A-Za-z0-9-]{6,40}$/.test(ref.trim());
}
