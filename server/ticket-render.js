'use strict';

const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const { shadeHex } = require('./color');
const { coupleInitials } = require('./util');

// Chemin du filigrane (image dans public/) si configuré et présent.
function watermarkPath(watermarkUrl) {
  const wm = String(watermarkUrl || '').trim().replace(/^\/+/, '');
  if (!wm) return null;
  const p = path.join(__dirname, '..', 'public', wm);
  return fs.existsSync(p) ? p : null;
}

/**
 * URL encodée dans le QR : pointe vers la page de vérification/check-in.
 */
function verifyUrl(req, token) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}/verify/${token}`;
}

async function qrPngBuffer(text) {
  return QRCode.toBuffer(text, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 600,
  });
}

/**
 * Génère un PDF billet (A6 paysage) et l'écrit dans le flux de réponse.
 */
// Dessine une petite épingle de localisation (📍) en vecteur : les polices
// PDF standard ne contiennent pas d'emoji, on la trace donc à la main.
function drawPin(doc, x, y, color) {
  doc.save();
  doc.fillColor(color);
  doc.circle(x + 4.5, y + 4.5, 4.5).fill();
  doc.moveTo(x + 0.6, y + 6).lineTo(x + 8.4, y + 6).lineTo(x + 4.5, y + 13).fill();
  doc.fillColor('#ffffff').circle(x + 4.5, y + 4.5, 1.7).fill();
  doc.restore();
}

async function streamTicketPdf(res, { ticket, code, qrText, settings }) {
  const s = settings || {};
  const eventName = s.eventName || 'Notre Mariage';
  const eventDate = s.eventDate || '';
  const eventVenue = s.eventVenue || '';
  const eventTime = s.eventTime || '';
  const primary = s.colorPrimary || '#e07a2d';
  const secondary = s.colorSecondary || '#b58f4f';

  const doc = new PDFDocument({ size: [420, 300], margin: 0 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="billet-${ticket.token.slice(0, 8)}.pdf"`
  );
  doc.pipe(res);

  // Fond
  doc.rect(0, 0, 420, 300).fill('#fbf9f4');

  // Filigrane (photo du couple) — discret, derrière le contenu.
  const wm = watermarkPath(s.watermarkUrl);
  if (wm) {
    doc.save();
    doc.rect(0, 64, 420, 236).clip();
    doc.opacity(0.08);
    try {
      doc.image(wm, 0, 64, { cover: [420, 236], align: 'center', valign: 'center' });
    } catch (_e) {}
    doc.opacity(1);
    doc.restore();
  }

  // Bandeau haut (dégradé aux couleurs du mariage)
  const grad = doc.linearGradient(0, 0, 420, 0);
  grad.stop(0, shadeHex(primary, -0.18)).stop(0.65, primary).stop(1, secondary);
  doc.rect(0, 0, 420, 64).fill(grad);
  doc.fill('#ffffff').font('Helvetica-Bold').fontSize(20).text(eventName, 24, 20, {
    width: 300,
    align: 'left',
  });

  // Monogramme du couple (médaillon, en haut à droite du bandeau).
  const ii = coupleInitials(eventName);
  if (ii.length) {
    doc.save();
    doc.lineWidth(1.2).strokeColor('#ffffff').circle(388, 32, 17).stroke();
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(11)
      .text(ii.join('&'), 371, 27, { width: 34, align: 'center' });
    doc.restore();
  }

  // Texte
  doc.fill('#3a2f1a').font('Helvetica').fontSize(11);
  doc.text('BILLET D’ENTRÉE', 24, 82);

  doc.font('Helvetica-Bold').fontSize(18).fill('#1f1a10');
  doc.text(ticket.guest_name, 24, 100, { width: 240 });

  doc.font('Helvetica').fontSize(10).fill('#6b5c3a');
  if (eventDate) doc.text(eventDate, 24, 150);
  doc.text(`Billet n° ${ticket.seq}`, 24, 168);
  const venueLine = [eventVenue, eventTime].filter(Boolean).join('   ·   ');
  if (venueLine) {
    if (eventVenue) drawPin(doc, 24, 185, primary);
    doc.fillColor('#6b5c3a').text(venueLine, eventVenue ? 40 : 24, 186, { width: eventVenue ? 224 : 240 });
  }
  let ty = 204;
  if (code && code.label) { doc.text(`Groupe : ${code.label}`, 24, ty); ty += 18; }
  if (code && code.tableName) {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(primary)
      .text(`Table : ${code.tableName}`, 24, ty);
  }

  // QR
  const qr = await qrPngBuffer(qrText);
  doc.image(qr, 280, 100, { width: 116, height: 116 });
  doc.font('Helvetica').fontSize(8).fill('#8a7a52');
  doc.text('À présenter à l’entrée', 280, 220, { width: 116, align: 'center' });

  doc.end();
}

module.exports = { verifyUrl, qrPngBuffer, streamTicketPdf };
