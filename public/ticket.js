// Rendu partagé d'un billet (utilisé côté invité et sur la page /t/:token).
function renderTicket({ token, guestName, seq, eventName, eventDate, eventVenue, eventTime, codeLabel, tableName, checkedIn, watermarkUrl }) {
  const el = document.createElement('div');
  el.className = 'ticket' + (checkedIn ? ' checked' : '');
  const ref = token.slice(0, 8).toUpperCase();
  const wm = watermarkUrl
    ? `<div class="wm" style="background-image:url('${encodeURI(watermarkUrl)}')"></div>`
    : '';
  const ii = window.coupleInitials ? window.coupleInitials(eventName) : [];
  const rightTop = ii.length
    ? `<span class="mono">${escapeHtml(ii.join('&'))}</span>`
    : `<span class="tag">Billet</span>`;
  el.innerHTML = `
    ${wm}
    <div class="top">
      <span class="ev">${escapeHtml(eventName || 'Notre Mariage')}</span>
      ${rightTop}
    </div>
    <div class="body">
      <div class="info">
        <div class="eyebrow">Admis·e</div>
        <div class="name">${escapeHtml(guestName)}</div>
        <div class="meta">
          ${eventDate ? escapeHtml(eventDate) + ' &nbsp;·&nbsp; ' : ''}Billet n° ${seq}<br/>
          ${eventVenue ? '📍 ' + escapeHtml(eventVenue) : ''}${eventVenue && eventTime ? ' &nbsp;·&nbsp; ' : ''}${eventTime ? '🕗 ' + escapeHtml(eventTime) : ''}
          ${tableName ? '<br/><span class="table-tag">🍽️ Table : ' + escapeHtml(tableName) + '</span>' : ''}
          ${checkedIn ? '<br/><span class="badge on" style="margin-top:6px">✓ Entrée validée</span>' : ''}
        </div>
      </div>
      <img class="qr" alt="QR code" src="/api/ticket/${encodeURIComponent(token)}/qr.png" />
    </div>
    <div class="actions no-print">
      <a class="btn gold small" href="/api/ticket/${encodeURIComponent(token)}/pdf">Télécharger le PDF</a>
      <a class="btn ghost small" href="/t/${encodeURIComponent(token)}" target="_blank">Voir / imprimer</a>
    </div>`;
  return el;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
