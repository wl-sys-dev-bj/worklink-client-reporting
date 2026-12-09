import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFDocument } from 'pdf-lib';
import {
  calculateClientBalances,
  DOCUMENT_SLOTS,
  formatFileSize,
  formatPaisaToNpr,
  maskPassportNumber,
  sanitizeDisplayFilename,
  type DocumentCategory,
  type DocumentReviewStatus,
} from './domain';
import type { ClientDocumentRecord, ClientRecord, PaymentRecord } from './firestoreApi';

const SLOT_ORDER: Record<DocumentCategory, number> = {
  passport: 0,
  citizenship_front: 1,
  citizenship_back: 2,
  passport_size: 3,
  other: 4,
};

export function getDocumentSlotLabel(category: DocumentCategory): string {
  return DOCUMENT_SLOTS.find((s) => s.category === category)?.label || category;
}

export function sortDocumentsForBundle(docs: ClientDocumentRecord[]): ClientDocumentRecord[] {
  return [...docs].sort((a, b) => {
    const orderDiff = (SLOT_ORDER[a.category] ?? 99) - (SLOT_ORDER[b.category] ?? 99);
    if (orderDiff !== 0) return orderDiff;
    return a.displayName.localeCompare(b.displayName);
  });
}

function formatReviewStatusLabel(status: DocumentReviewStatus): string {
  if (status === 'verified') return 'Verified';
  if (status === 'needs_reupload') return 'Needs Re-upload';
  return 'Pending Review';
}

function formatPaymentStatusLabel(status: 'unpaid' | 'partially_paid' | 'fully_paid'): string {
  if (status === 'fully_paid') return 'Fully Paid';
  if (status === 'partially_paid') return 'Partially Paid';
  return 'Unpaid';
}

async function fetchAuthorizedDocumentBlob(
  clientId: string,
  documentId: string,
  displayName: string,
  token: string,
): Promise<Blob> {
  const resp = await fetch(
    `/api/documents/download?clientId=${encodeURIComponent(clientId)}&documentId=${encodeURIComponent(
      documentId,
    )}&disposition=inline`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Unable to download "${displayName}" for PDF export.`);
  }
  return resp.blob();
}

async function rasterizeImageBlobToJpeg(blob: Blob): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image document.'));
      el.src = objectUrl;
    });
    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable in this browser.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.92),
      width: targetW,
      height: targetH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function drawFittedImageInBox(
  pdf: jsPDF,
  dataUrl: string,
  imgW: number,
  imgH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
) {
  const ratio = Math.min(boxW / imgW, boxH / imgH);
  const drawW = imgW * ratio;
  const drawH = imgH * ratio;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;

  pdf.addImage(dataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
}

function appendClientCoverSummary(
  pdf: jsPDF,
  client: ClientRecord,
  selectedDocs: ClientDocumentRecord[],
  payments: PaymentRecord[],
  includeUnmaskedPassport: boolean,
) {
  const balances = calculateClientBalances(
    client.totalCollectionPaisa,
    client.confirmedPaidPaisa,
    client.approvedAdjustmentPaisa,
  );
  const passportText = includeUnmaskedPassport
    ? client.passportNumber
    : maskPassportNumber(client.passportNumber);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  pdf.text('WORK LINK INTERNATIONAL PVT. LTD.', 14, 16);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Client Collection & Identity Document Portfolio', 14, 22);

  pdf.setFontSize(8.5);
  pdf.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, 196, 16, { align: 'right' });

  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.4);
  pdf.line(14, 25.5, 196, 25.5);

  autoTable(pdf, {
    startY: 30,
    theme: 'grid',
    head: [['Client & Collection File Details', '']],
    body: [
      ['Client Full Name', client.clientName],
      ['File Registration Date', client.fileDate],
      ['Passport Number', passportText],
      ['Phone Number', client.phoneNumber],
      ['Email Address', client.email || 'Not supplied'],
      ['Collected By Employee', `${client.employeeId} — ${client.employeeName}`],
      ['Total Collection Amount', formatPaisaToNpr(balances.totalCollectionPaisa)],
      ['Net Paid Amount', formatPaisaToNpr(balances.netPaidPaisa)],
      ['Pending Balance', formatPaisaToNpr(balances.pendingPaisa)],
      ['Payment Status', formatPaymentStatusLabel(balances.paymentStatus)],
      ['Required Documents', `${client.requiredDocsCount} / 4 Uploaded (${client.documentStatus})`],
    ],
    styles: { fontSize: 8.5, cellPadding: 2.2 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 58, fillColor: [248, 250, 252] },
      1: { cellWidth: 124 },
    },
    margin: { left: 14, right: 14 },
  });

  let nextY = ((pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 6;

  if (payments.length > 0) {
    autoTable(pdf, {
      startY: nextY,
      head: [['Date', 'Reference Code', 'Method', 'Account Holder', 'Amount (NPR)']],
      body: payments.map((p) => [
        p.paymentDate,
        p.referenceCode,
        p.paymentMethod.replace('_', ' '),
        p.accountHolderName || '—',
        formatPaisaToNpr(p.amountPaisa, false),
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      margin: { left: 14, right: 14 },
    });
    nextY = ((pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY + 30) + 6;
  }

  autoTable(pdf, {
    startY: nextY,
    head: [['Included Document Slot', 'File Name', 'Format', 'Size', 'Review Status']],
    body: selectedDocs.map((d) => [
      getDocumentSlotLabel(d.category),
      d.displayName,
      d.contentType.split('/')[1]?.toUpperCase() || d.contentType,
      formatFileSize(d.sizeBytes),
      formatReviewStatusLabel(d.reviewStatus),
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    margin: { left: 14, right: 14 },
  });
}

export interface ExportClientBundleOptions {
  client: ClientRecord;
  documents: ClientDocumentRecord[];
  payments?: PaymentRecord[];
  includeCoverSummary: boolean;
  pairCitizenshipSides: boolean;
  includeUnmaskedPassportOnCover: boolean;
  token: string;
  onProgress?: (message: string) => void;
}

/**
 * Generates a single combined PDF bytes array containing the client's optional
 * summary cover sheet plus all selected documents (images and uploaded PDFs).
 */
export async function buildClientBundlePdfBytes(
  options: ExportClientBundleOptions,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const orderedDocs = sortDocumentsForBundle(options.documents);
  if (orderedDocs.length === 0 && !options.includeCoverSummary) {
    throw new Error('Select at least one document or include the summary page before exporting.');
  }

  // Download all selected documents first with progress feedback
  const fetchedEntries: Array<{
    doc: ClientDocumentRecord;
    blob: Blob;
    isPdf: boolean;
  }> = [];

  for (let i = 0; i < orderedDocs.length; i++) {
    const d = orderedDocs[i];
    options.onProgress?.(
      `Fetching ${getDocumentSlotLabel(d.category)} (${i + 1}/${orderedDocs.length})...`,
    );
    const blob = await fetchAuthorizedDocumentBlob(options.client.id, d.id, d.displayName, options.token);
    const isPdf =
      d.contentType === 'application/pdf' ||
      blob.type === 'application/pdf' ||
      d.displayName.toLowerCase().endsWith('.pdf');
    fetchedEntries.push({ doc: d, blob, isPdf });
  }

  const citzFrontEntry = fetchedEntries.find(
    (e) => e.doc.category === 'citizenship_front' && !e.isPdf,
  );
  const citzBackEntry = fetchedEntries.find(
    (e) => e.doc.category === 'citizenship_back' && !e.isPdf,
  );
  const canPairCitizenship = Boolean(options.pairCitizenshipSides && citzFrontEntry && citzBackEntry);

  const imagePagesNeeded =
    options.includeCoverSummary || fetchedEntries.some((e) => !e.isPdf);

  const mergedPdf = await PDFDocument.create();

  if (imagePagesNeeded) {
    const jsPdfDoc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    let hasFirstPageUsed = false;

    const ensureFreshPage = () => {
      if (!hasFirstPageUsed) {
        hasFirstPageUsed = true;
      } else {
        jsPdfDoc.addPage('a4', 'portrait');
      }
    };

    if (options.includeCoverSummary) {
      options.onProgress?.('Building client collection summary page...');
      ensureFreshPage();
      appendClientCoverSummary(
        jsPdfDoc,
        options.client,
        orderedDocs,
        options.payments || [],
        options.includeUnmaskedPassportOnCover,
      );
    }

    let pairedRendered = false;

    for (const entry of fetchedEntries) {
      if (entry.isPdf) continue;

      if (
        canPairCitizenship &&
        (entry.doc.category === 'citizenship_front' || entry.doc.category === 'citizenship_back')
      ) {
        if (pairedRendered) continue;
        pairedRendered = true;

        options.onProgress?.('Rendering Citizenship Front & Back page...');
        ensureFreshPage();

        const frontImg = await rasterizeImageBlobToJpeg(citzFrontEntry!.blob);
        const backImg = await rasterizeImageBlobToJpeg(citzBackEntry!.blob);

        drawFittedImageInBox(jsPdfDoc, frontImg.dataUrl, frontImg.width, frontImg.height, 14, 14, 182, 130);
        drawFittedImageInBox(jsPdfDoc, backImg.dataUrl, backImg.width, backImg.height, 14, 153, 182, 130);
        continue;
      }

      options.onProgress?.(`Rendering ${getDocumentSlotLabel(entry.doc.category)}...`);
      ensureFreshPage();

      const raster = await rasterizeImageBlobToJpeg(entry.blob);
      drawFittedImageInBox(jsPdfDoc, raster.dataUrl, raster.width, raster.height, 12, 12, 186, 273);
    }

    if (hasFirstPageUsed) {
      const baseBytes = jsPdfDoc.output('arraybuffer');
      const basePdf = await PDFDocument.load(baseBytes);
      const copied = await mergedPdf.copyPages(basePdf, basePdf.getPageIndices());
      for (const page of copied) {
        mergedPdf.addPage(page);
      }
    }
  }

  // Append uploaded PDF documents verbatim at full fidelity
  const pdfEntries = fetchedEntries.filter((e) => e.isPdf);
  for (const entry of pdfEntries) {
    options.onProgress?.(`Merging PDF: ${entry.doc.displayName}...`);
    const rawBytes = await entry.blob.arrayBuffer();
    const srcPdf = await PDFDocument.load(rawBytes);
    const copiedPages = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
    for (const page of copiedPages) {
      mergedPdf.addPage(page);
    }
  }

  options.onProgress?.('Finalizing combined PDF...');
  const finalBytes = await mergedPdf.save();
  const safeClient = sanitizeDisplayFilename(options.client.clientName).replace(/[^a-zA-Z0-9_\-]/g, '_');
  const filename = `${safeClient}_${options.client.fileDate}_documents.pdf`;

  return { bytes: finalBytes, filename };
}

export function triggerPdfDownload(bytes: Uint8Array, filename: string) {
  const safeArray = new Uint8Array(bytes.byteLength);
  safeArray.set(bytes);
  const blob = new Blob([safeArray], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Merges multiple clients' bundles (summary + all uploaded documents) into one PDF for employee-level export.
 */
export async function buildBatchClientsBundlePdfBytes(params: {
  clients: Array<{
    client: ClientRecord;
    documents: ClientDocumentRecord[];
    payments: PaymentRecord[];
  }>;
  includeUnmaskedPassportOnCover: boolean;
  pairCitizenshipSides: boolean;
  token: string;
  labelPrefix: string;
  onProgress?: (message: string) => void;
}): Promise<{ bytes: Uint8Array; filename: string }> {
  if (params.clients.length === 0) {
    throw new Error('No clients available to export.');
  }
  const masterPdf = await PDFDocument.create();

  for (let i = 0; i < params.clients.length; i++) {
    const item = params.clients[i];
    params.onProgress?.(
      `Processing client ${i + 1}/${params.clients.length}: ${item.client.clientName}...`,
    );
    const { bytes } = await buildClientBundlePdfBytes({
      client: item.client,
      documents: item.documents,
      payments: item.payments,
      includeCoverSummary: true,
      pairCitizenshipSides: params.pairCitizenshipSides,
      includeUnmaskedPassportOnCover: params.includeUnmaskedPassportOnCover,
      token: params.token,
      onProgress: (msg) =>
        params.onProgress?.(`[${i + 1}/${params.clients.length}] ${item.client.clientName}: ${msg}`),
    });
    const subPdf = await PDFDocument.load(bytes);
    const copied = await masterPdf.copyPages(subPdf, subPdf.getPageIndices());
    for (const p of copied) {
      masterPdf.addPage(p);
    }
  }

  const finalBytes = await masterPdf.save();
  const stamp = new Date().toISOString().slice(0, 10);
  const safePrefix = sanitizeDisplayFilename(params.labelPrefix).replace(/[^a-zA-Z0-9_\-]/g, '_');
  return {
    bytes: finalBytes,
    filename: `${safePrefix}_all_client_documents_${stamp}.pdf`,
  };
}
