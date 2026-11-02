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

// Dessine une petite horloge (equivalent de l'emoji 🕗, absent des polices PDF).
function drawClock(doc, x, y, color) {
  doc.save();
  doc.lineWidth(1.1).strokeColor(color);
  doc.circle(x + 5, y + 5.5, 5).stroke();
  doc.moveTo(x + 5, y + 5.5).lineTo(x + 5, y + 2).stroke();
  doc.moveTo(x + 5, y + 5.5).lineTo(x + 8, y + 5.5).stroke();
  doc.restore();
}

// Nettoie un morceau de nom de fichier (caractères interdits sous Windows, espaces multiples).
function cleanPart(v) {
  return String(v || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Nom du PDF téléchargé :
 *  - single         : <nom>_<table>.pdf
 *  - couple         : <nom de la femme>_<table>.pdf
 *  - nom au stylo   : <affinité (étiquette du code)>_<table>.pdf
 */
function ticketFileName(ticket, code) {
  const name = String(ticket.guest_name || '').trim();
  let first = '';
  if (!name) {
    first = (code && code.label) || '';
  } else if (ticket.is_couple) {
    // Format enregistré : "M. <monsieur> & Mme <madame>"
    const m = name.match(/&\s*Mme\s*(.*)$/);
    const wife = m ? m[1].trim() : '';
    const husband = name.replace(/&\s*Mme.*$/, '').replace(/^M\.\s*/, '').trim();
    first = wife || husband || name;
  } else {
    first = name;
  }
  first = cleanPart(first) || `billet-${ticket.seq}`;
  const table = cleanPart(code && code.tableName) || 'sans-table';
  return `${first}_${table}.pdf`;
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
  const fname = ticketFileName(ticket, code);
  const asciiName = fname.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fname)}`
  );
  doc.pipe(res);

  // Polices du site (Cormorant Garamond + Jost) pour une typographie identique.
  const FONT_DIR = path.join(__dirname, 'fonts');
  let DISPLAY = 'Helvetica-Bold';
  let SANS = 'Helvetica';
  let SANS_MED = 'Helvetica-Bold';
  let NOTE_FONT = 'Times-Italic';
  try {
    doc.registerFont('Display', path.join(FONT_DIR, 'CormorantGaramond-SemiBold.ttf'));
    doc.registerFont('Sans', path.join(FONT_DIR, 'Jost-Regular.ttf'));
    doc.registerFont('SansMed', path.join(FONT_DIR, 'Jost-Medium.ttf'));
    DISPLAY = 'Display';
    SANS = 'Sans';
    SANS_MED = 'SansMed';
    doc.registerFont('Note', path.join(FONT_DIR, 'CormorantGaramond-Regular.ttf'));
    NOTE_FONT = 'Note';
  } catch (_e) {}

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
  doc.fill('#ffffff').font(DISPLAY).fontSize(26).text(eventName, 24, 17, {
    width: 300,
    align: 'left',
  });

  // Monogramme du couple (médaillon, en haut à droite du bandeau).
  const ii = coupleInitials(eventName);
  if (ii.length) {
    doc.save();
    doc.lineWidth(1.2).strokeColor('#ffffff').circle(388, 32, 17).stroke();
    doc.fill('#ffffff').font(DISPLAY).fontSize(13)
      .text(ii.join('&'), 371, 26, { width: 34, align: 'center' });
    doc.restore();
  }

  // Texte
  doc.fill('#3a2f1a').font(DISPLAY).fontSize(12);
  doc.text('BILLET D’ENTRÉE', 24, 82, { characterSpacing: 2 });

  // Nom de l'invité : on part de 27 pt et on réduit la police jusqu'à ce que
  // le nom tienne sur une ligne (minimum NAME_MIN pt). S'il est encore trop
  // long, il passe sur deux lignes et tout le bloc d'infos (date, billet n°,
  // lieu, groupe, table) descend d'autant pour ne jamais être chevauché.
  const NAME_X = 24;
  const NAME_Y = 100;
  const NAME_W = 240;
  const NAME_MAX = 27;
  const NAME_MIN = 18;
  const INFO_Y = 150; // position normale de la date
  const displayName = String(ticket.guest_name || '').replace(/\s+/g, ' ').trim();
  let nameBottom = NAME_Y;
  // Nom vide = billet à compléter au stylo : on laisse la zone libre.
  if (displayName) {
    doc.font(DISPLAY);
    let nameSize = NAME_MAX;
    while (nameSize > NAME_MIN && doc.fontSize(nameSize).widthOfString(displayName) > NAME_W) {
      nameSize -= 1;
    }
    doc.fontSize(nameSize).fill('#1f1a10');
    const nameH = doc.heightOfString(displayName, { width: NAME_W });
    doc.text(displayName, NAME_X, NAME_Y, { width: NAME_W });
    nameBottom = NAME_Y + nameH;
  }
  // Décalage vers le bas du bloc d'infos si le nom déborde sur la date.
  const shift = Math.max(0, Math.ceil(nameBottom + 4 - INFO_Y));

  doc.font(SANS).fontSize(10).fill('#6b5c3a');
  if (eventDate) doc.text(eventDate, 24, INFO_Y + shift);
  doc.text(`Billet n° ${ticket.seq}${ticket.is_couple ? '   ·   Couple (2 places)' : ''}`, 24, 168 + shift);
  // Lieu (épingle) et heure (horloge) avec icônes dessinées, sur une seule ligne.
  if (eventVenue || eventTime) {
    doc.font(SANS).fontSize(10).fillColor('#6b5c3a');
    let x = 24;
    const y = 186 + shift;
    if (eventVenue) {
      drawPin(doc, x, y - 1, primary);
      x += 15;
      doc.text(eventVenue, x, y, { lineBreak: false });
      x += doc.widthOfString(eventVenue) + 16;
    }
    if (eventTime) {
      drawClock(doc, x, y - 1, primary);
      x += 15;
      doc.text(eventTime, x, y, { lineBreak: false });
    }
  }
  let ty = 204 + shift;
  if (code && code.label) { doc.text(`Groupe : ${code.label}`, 24, ty); ty += 18; }
  if (code && code.tableName) {
    doc.font(SANS_MED).fontSize(11).fillColor(primary)
      .text(`Table : ${code.tableName}`, 24, ty);
  }

  // QR
  const qr = await qrPngBuffer(qrText);
  doc.image(qr, 280, 100, { width: 116, height: 116 });
  doc.font(SANS).fontSize(8).fill('#8a7a52');
  doc.text('À présenter à l’entrée', 280, 220, { width: 116, align: 'center' });

  // Mot de ponctualité, en italique, en bas du billet (police du site inclinée).
  const NOTE = 'La ponctualité est d’or : les mariés vous accueillent en personne.';
  const noteY = 268;
  doc.save();
  // Cormorant n'a pas de fichier italique ici : on incline la police droite
  // (Times-Italic, police de secours, est déjà italique).
  if (NOTE_FONT === 'Note') doc.transform(1, 0, -0.2, 1, 0.2 * (noteY + 6), 0);
  doc.font(NOTE_FONT)
    .fontSize(12).fillColor('#6b5c3a')
    .text(NOTE, 20, noteY, { width: 380, align: 'center', lineBreak: false });
  doc.restore();

  doc.end();
}

module.exports = { verifyUrl, qrPngBuffer, streamTicketPdf, ticketFileName };
