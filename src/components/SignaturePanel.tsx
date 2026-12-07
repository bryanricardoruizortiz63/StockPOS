import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Eraser, ImageUp, PenLine } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { cleanSignaturePhoto, saveSignature, trimCanvas } from '../lib/signature';
import { fmtDate } from '../lib/util';
import { Button, Field, Input, Panel } from './ui';
import { errMsg, useToast } from './toast';

/**
 * Mi firma: se dibuja con el dedo, Apple Pencil o ratón (pointer events), o se sube una foto.
 * Se pone sola en certificaciones y talonarios que apruebe este administrador.
 */
export function SignaturePanel() {
  const { user } = useActive();
  const toast = useToast();
  const sig = useLiveQuery(() => db.signatures.get(user.id), [user.id]);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => { setTitle(sig?.title ?? user.position ?? ''); }, [sig?.title, user.position]);

  // Lienzo nítido en pantallas retina; el trazo sigue la presión del lápiz si la hay.
  useEffect(() => {
    if (!editing || preview) return;
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    c.width = rect.width * ratio; c.height = rect.height * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#141c30';
    drawn.current = false;
    let last: { x: number; y: number } | null = null;
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => { e.preventDefault(); c.setPointerCapture(e.pointerId); last = pos(e); };
    const move = (e: PointerEvent) => {
      if (!last) return;
      e.preventDefault();
      const p = pos(e);
      ctx.lineWidth = e.pointerType === 'pen' && e.pressure > 0 ? 1.2 + e.pressure * 2.6 : 2.4;
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; drawn.current = true;
    };
    const up = () => { last = null; };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); };
  }, [editing, preview]);

  function clear() {
    setPreview(null);
    const c = canvas.current;
    if (c) { c.getContext('2d')!.clearRect(0, 0, c.width, c.height); drawn.current = false; }
  }

  async function onFile(f?: File) {
    if (!f) return;
    try { setPreview(await cleanSignaturePhoto(f)); } catch (e) { toast(errMsg(e), 'bad'); }
  }

  async function save() {
    setBusy(true);
    try {
      let image = preview;
      if (!image) {
        if (!drawn.current) throw new Error('Firma en el recuadro o sube una foto de tu firma.');
        image = trimCanvas(canvas.current!);
      }
      await saveSignature(user, image, title);
      toast('Firma guardada');
      setEditing(false); setPreview(null);
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }

  return (
    <Panel className="mt-5" title="Mi firma">
      <div className="flex flex-col gap-4 px-5 py-4">
        <p className="text-sm text-ink-2">Se pone sola en las certificaciones de empleo y los talonarios que apruebes. La autenticidad la sigue dando el código QR de cada documento.</p>
        {!editing ? (
          sig ? (
            <div className="flex flex-wrap items-end gap-4">
              <div className="rounded-xl bg-white px-4 pt-3 pb-2 ring-1 ring-line">
                <img src={sig.image} alt="Tu firma guardada" className="h-16 max-w-64 object-contain" />
                <div className="mt-1 border-t border-ink pt-1 text-sm"><b>{sig.name}</b>{sig.title && <span className="text-ink-2"> · {sig.title}</span>}</div>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs text-ink-3">Guardada el {fmtDate(sig.updatedAt)}</p>
                <Button variant="secondary" onClick={() => setEditing(true)} icon={<PenLine className="size-4" />}>Cambiar firma</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-wash px-4 py-3 text-sm font-medium text-warn">
              <span className="flex-1">Aún no tienes firma. Los documentos salen con la línea en blanco.</span>
              <Button size="sm" onClick={() => setEditing(true)} icon={<PenLine className="size-4" />}>Crear firma</Button>
            </div>
          )
        ) : (
          <>
            {preview ? (
              <div className="grid h-44 place-items-center rounded-xl bg-white ring-1 ring-line"><img src={preview} alt="Vista previa de la firma" className="max-h-36 max-w-full object-contain" /></div>
            ) : (
              <div className="relative">
                <canvas ref={canvas} aria-label="Recuadro para firmar" className="h-44 w-full touch-none rounded-xl bg-white ring-1 ring-line" />
                <span className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-dashed border-ink-3" />
                <span className="pointer-events-none absolute bottom-3 left-6 text-xs text-ink-3">Firma sobre la línea con el dedo, el lápiz o el ratón</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={clear} icon={<Eraser className="size-4" />}>Borrar</Button>
              <Button variant="secondary" onClick={() => file.current?.click()} icon={<ImageUp className="size-4" />}>Subir foto de mi firma</Button>
              <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            <Field label="Cargo" htmlFor="sigt" optional hint="Sale debajo de tu nombre: Gerente, Dueño, Administrador…">
              <Input id="sigt" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} />
            </Field>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => { setEditing(false); setPreview(null); }}>Cancelar</Button>
              <Button className="flex-1" busy={busy} onClick={save}>Guardar firma</Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
