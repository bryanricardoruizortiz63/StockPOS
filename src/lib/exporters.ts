import { keyFingerprint } from './crypto';
import { verificationCode, verificationUrl } from './docs';
import { appUrl, fmtDateTime } from './util';
import type { SignedDoc } from './types';

export type Block =
  | { type: 'kv'; heading?: string; rows: [string, string][] }
  | { type: 'table'; heading?: string; head: string[]; body: (string | number)[][]; foot?: (string | number)[] }
  | { type: 'text'; heading?: string; text: string };

export interface PdfSpec {
  title: string;
  subtitle?: string;
  storeName?: string;
  blocks: Block[];
  doc?: SignedDoc;
  /** Firmas al final: imagen (si la hay) sobre la línea, nombre y cargo debajo. */
  signers?: { name: string; title?: string; image?: string; label?: string }[];
  /** Protege el PDF: sin esta contraseña (el PIN del empleado) no se abre. */
  password?: string;
}

const INK: [number, number, number] = [29, 36, 51];
const SLATE: [number, number, number] = [43, 58, 82];

type Pdf = InstanceType<typeof import('jspdf').jsPDF>;

/** Logo de StockPOS (el mismo de public/icon.svg) dibujado en vectores para que salga nítido. */
function drawLogo(pdf: Pdf, x: number, y: number, size: number) {
  const k = size / 512;
  pdf.setFillColor(43, 58, 82).roundedRect(x, y, size, size, 96 * k, 96 * k, 'F');
  pdf.setFillColor(246, 244, 239);
  for (const [bx, bw] of [[96, 48], [168, 24], [216, 56], [296, 24], [344, 72]]) pdf.roundedRect(x + bx * k, y + 120 * k, bw * k, 272 * k, 6 * k, 6 * k, 'F');
  pdf.setFillColor(232, 115, 90).roundedRect(x + 96 * k, y + 372 * k, 320 * k, 40 * k, 8 * k, 8 * k, 'F');
  pdf.setDrawColor(246, 244, 239).setLineWidth(0.75).roundedRect(x, y, size, size, 96 * k, 96 * k, 'S');
}

export async function buildPdf(spec: PdfSpec): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }, QR] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), import('qrcode'),
  ]);
  const pdf = new jsPDF({
    unit: 'pt', format: 'letter',
    ...(spec.password ? { encryption: { userPassword: spec.password, ownerPassword: crypto.randomUUID(), userPermissions: ['print', 'copy'] as ('print' | 'copy')[] } } : {}),
  });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 48;
  // Espacio reservado al fondo de cada página para el pie de verificación.
  const FOOT = spec.doc ? 116 : 56;
  const LIMIT = H - FOOT;

  pdf.setFillColor(...SLATE);
  pdf.rect(0, 0, W, 64, 'F');
  pdf.setTextColor(246, 244, 239);
  drawLogo(pdf, M, 16, 32);
  pdf.setFont('helvetica', 'bold').setFontSize(16).text('StockPOS', M + 42, 38);
  if (spec.storeName) pdf.setFont('helvetica', 'normal').setFontSize(11).text(spec.storeName, W - M, 40, { align: 'right' });

  pdf.setTextColor(...INK);
  pdf.setFont('helvetica', 'bold').setFontSize(18).text(spec.title, M, 104);
  let y = 104;
  if (spec.subtitle) { y += 20; pdf.setFont('helvetica', 'normal').setFontSize(11).text(spec.subtitle, M, y); }
  y += 24;

  for (const b of spec.blocks) {
    if (b.heading) {
      if (y > LIMIT - 40) { pdf.addPage(); y = M; }
      pdf.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...SLATE).text(b.heading, M, y);
      pdf.setTextColor(...INK);
      y += 8;
    }
    if (b.type === 'text') {
      pdf.setFont('helvetica', 'normal').setFontSize(11);
      const lines = pdf.splitTextToSize(b.text, W - 2 * M);
      for (const line of lines) {
        if (y > LIMIT - 16) { pdf.addPage(); y = M + 4; }
        y += 16;
        pdf.text(line, M, y);
      }
      y += 18;
      continue;
    }
    const isKv = b.type === 'kv';
    autoTable(pdf, {
      startY: y + 4,
      margin: { left: M, right: M, top: M, bottom: FOOT + 8 },
      head: isKv ? undefined : [b.head],
      body: isKv ? b.rows : b.body.map((r) => r.map(String)),
      foot: !isKv && b.foot ? [b.foot.map(String)] : undefined,
      theme: isKv ? 'plain' : 'striped',
      styles: { fontSize: 10, cellPadding: 5, textColor: INK },
      headStyles: { fillColor: SLATE, textColor: [246, 244, 239] },
      footStyles: { fillColor: [232, 229, 221], textColor: INK, fontStyle: 'bold' },
      columnStyles: isKv ? { 0: { fontStyle: 'bold', cellWidth: 190 } } : undefined,
    });
    y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;
  }

  if (spec.signers?.length) {
    const need = 110;
    if (y + need > LIMIT) { pdf.addPage(); y = M; }
    y += 20;
    for (const sg of spec.signers) {
      if (y + need > LIMIT) { pdf.addPage(); y = M + 20; }
      const lineY = y + 60;
      if (sg.image) {
        try {
          const p = pdf.getImageProperties(sg.image);
          const h = 52, w = Math.min(220, (p.width / p.height) * h);
          pdf.addImage(sg.image, 'PNG', M + 4, lineY - h - 2, w, h);
        } catch { /* imagen dañada: queda la línea en blanco */ }
      }
      pdf.setDrawColor(...INK).setLineWidth(0.75).line(M, lineY, M + 240, lineY);
      pdf.setTextColor(...INK).setFont('helvetica', 'bold').setFontSize(10).text(sg.name, M, lineY + 14);
      const sub = [sg.title, sg.label].filter(Boolean).join(' · ');
      if (sub) pdf.setFont('helvetica', 'normal').setFontSize(9).text(sub, M, lineY + 27);
      y = lineY + 44;
    }
  }

  if (spec.doc) {
    const code = verificationCode(spec.doc);
    const qr = await QR.toDataURL(verificationUrl(spec.doc), { margin: 0, width: 200 });
    const pages = pdf.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      pdf.setPage(i);
      const top = H - FOOT + 10;
      pdf.setDrawColor(200, 196, 186).line(M, top, W - M, top);
      pdf.addImage(qr, 'PNG', M, top + 12, 60, 60);
      const x = M + 76;
      pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90, 98, 112).text('Código de verificación', x, top + 26);
      pdf.setFont('courier', 'bold').setFontSize(20).setTextColor(...INK).text(code, x, top + 50);
      pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90, 98, 112)
        .text(`Verifica en ${appUrl('verificar')}  ·  Página ${i} de ${pages}`, x, top + 70);
    }
  } else {
    const pages = pdf.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      pdf.setPage(i);
      pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90, 98, 112).text(`Página ${i} de ${pages}`, W - M, H - 28, { align: 'right' });
    }
  }
  return pdf.output('blob');
}

export interface Sheet { name: string; head: string[]; rows: (string | number | null)[][] }

export async function buildXlsx(sheets: Sheet[], doc?: SignedDoc): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'StockPOS';
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.addRow(s.head).font = { bold: true, color: { argb: 'FFF6F4EF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B3A52' } };
    for (const r of s.rows) ws.addRow(r);
    ws.columns.forEach((c) => { c.width = Math.min(40, Math.max(12, (c.header?.toString().length ?? 10) + 4)); });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  if (doc) {
    const ws = wb.addWorksheet('Verificación');
    ws.addRows([
      ['Documento', doc.title],
      ['Código de verificación', verificationCode(doc)],
      ['Verificar en', verificationUrl(doc)],
      ['SHA-256', doc.hash],
      ['Firma (ECDSA P-256)', doc.signature],
      ['Llave', await keyFingerprint()],
      ['Emitido', fmtDateTime(doc.createdAt)],
    ]);
    ws.getColumn(1).font = { bold: true };
    ws.getColumn(1).width = 26;
    ws.getColumn(2).width = 90;
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
