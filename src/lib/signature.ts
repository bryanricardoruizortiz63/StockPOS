import { db } from './db';
import type { SignedBy, User } from './types';

/** Guarda (o cambia) la firma del administrador. */
export async function saveSignature(user: User, image: string, title?: string) {
  if (!image.startsWith('data:image/png')) throw new Error('La firma debe ser una imagen PNG.');
  if (image.length > 400_000) throw new Error('La imagen de la firma es demasiado grande.');
  await db.signatures.put({ id: user.id, userId: user.id, image, name: user.name, title: title?.trim() || undefined, updatedAt: Date.now() });
}

/** Lo que va dentro del documento al aprobarlo: nombre, cargo y firma (si la tiene guardada). */
export async function signedByFor(user: User): Promise<SignedBy> {
  const sig = await db.signatures.get(user.id);
  return { userId: user.id, name: user.name, title: sig?.title ?? user.position, image: sig?.image, at: Date.now() };
}

/**
 * Firma que se pinta en el PDF. Si el documento se emitió sin imagen (antes de guardar la firma,
 * o desde un equipo que todavía no la tenía), usa la firma guardada de quien lo firmó; si no se
 * sabe quién, la del administrador más reciente. El documento sellado no cambia: solo el dibujo.
 */
export async function signerFor(signedBy?: SignedBy): Promise<SignedBy | undefined> {
  if (signedBy?.image) return signedBy;
  let sig = signedBy?.userId ? await db.signatures.get(signedBy.userId) : undefined;
  if (!sig) sig = (await db.signatures.toArray()).filter((x) => x.image).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!sig) return signedBy;
  const same = !signedBy || signedBy.userId === sig.userId;
  return {
    userId: sig.userId, image: sig.image, at: signedBy?.at ?? Date.now(),
    name: same ? (signedBy?.name ?? sig.name) : sig.name,
    title: same ? (signedBy?.title ?? sig.title) : sig.title,
  };
}

/**
 * Firma subida como foto: pasa a escala de grises, vuelve transparente el papel
 * y deja el trazo en tinta oscura. Devuelve un PNG recortado al trazo.
 */
export async function cleanSignaturePhoto(file: Blob): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 900 / img.width);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  // Umbral: el papel es lo más claro; el trazo, bastante más oscuro que el promedio.
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
  const avg = sum / (px.length / 4);
  const cut = avg * 0.72;
  for (let i = 0; i < px.length; i += 4) {
    const g = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
    const a = g < cut ? Math.min(255, Math.round(((cut - g) / cut) * 255 * 2.2)) : 0;
    px[i] = 20; px[i + 1] = 28; px[i + 2] = 48; px[i + 3] = a;
  }
  ctx.putImageData(data, 0, 0);
  return trimCanvas(c);
}

/** Recorta el espacio vacío alrededor del trazo y devuelve PNG. */
export function trimCanvas(c: HTMLCanvasElement): string {
  const ctx = c.getContext('2d')!;
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    if (data[(y * c.width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) throw new Error('No se ve ninguna firma. Firma de nuevo o usa una foto con más contraste.');
  const pad = 8;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
