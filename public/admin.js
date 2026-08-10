(function () {
  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  async function api(path, opts) {
    const r = await fetch('/api/admin' + path, opts);
    if (r.status === 401) {
      showLogin();
      throw new Error('unauthorized');
    }
    return r;
  }

  function showLogin() {
    $('loginCard').classList.remove('hidden');
    $('dash').classList.add('hidden');
  }
  function showDash() {
    $('loginCard').classList.add('hidden');
    $('dash').classList.remove('hidden');
    showView('dash');
    loadSettings();
    loadStats();
    loadCodes();
  }

  // --- Bascule entre Tableau de bord et Paramètres ---
  function showView(which) {
    $('viewDash').classList.toggle('hidden', which !== 'dash');
    $('viewSettings').classList.toggle('hidden', which !== 'settings');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $('btnSettings').addEventListener('click', () => {
    loadSettings();
    showView('settings');
  });
  $('btnBackDash').addEventListener('click', () => showView('dash'));

  // --- Réglages de l'événement ---
  async function loadSettings() {
    try {
      const r = await api('/settings');
      const s = await r.json();
      $('setName').value = s.eventName || '';
      $('setDate').value = s.eventDate || '';
      if (s.colorPrimary) $('setPrimary').value = s.colorPrimary;
      if (s.colorSecondary) $('setSecondary').value = s.colorSecondary;
      $('wlGroomMsg').value = s.wishlistGroomMsg || '';
      $('wlBrideMsg').value = s.wishlistBrideMsg || '';
      $('wlGroom').value = s.wishlistGroom || '';
      $('wlBride').value = s.wishlistBride || '';
    } catch (_e) {}
  }

  // Aperçu en direct des couleurs pendant la sélection.
  ['setPrimary', 'setSecondary'].forEach((id) =>
    $(id).addEventListener('input', () =>
      window.applyTheme($('setPrimary').value, $('setSecondary').value)
    )
  );

  $('saveSettings').addEventListener('click', async () => {
    $('saveSettings').disabled = true;
    $('settingsMsg').innerHTML = '';
    try {
      const r = await api('/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: $('setName').value.trim(),
          eventDate: $('setDate').value.trim(),
          colorPrimary: $('setPrimary').value,
          colorSecondary: $('setSecondary').value,
          wishlistGroomMsg: $('wlGroomMsg').value.trim(),
          wishlistBrideMsg: $('wlBrideMsg').value.trim(),
          wishlistGroom: $('wlGroom').value,
          wishlistBride: $('wlBride').value,
        }),
      });
      const s = await r.json();
      if (!r.ok) {
        $('settingsMsg').innerHTML = `<div class="msg err">${esc(s.error)}</div>`;
        return;
      }
      window.applyTheme(s.colorPrimary, s.colorSecondary);
      $('settingsMsg').innerHTML =
        '<div class="msg ok">Réglages enregistrés. Le site des invités est à jour.</div>';
    } catch (_e) {} finally {
      $('saveSettings').disabled = false;
    }
  });

  // --- Auth ---
  $('loginBtn').addEventListener('click', login);
  $('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  async function login() {
    $('loginBtn').disabled = true;
    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: $('pw').value }),
      });
      if (r.ok) { $('pw').value = ''; showDash(); }
      else $('loginMsg').innerHTML = '<div class="msg err">Mot de passe incorrect.</div>';
    } finally {
      $('loginBtn').disabled = false;
    }
  }
  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    showLogin();
  });

  // --- Stats ---
  async function loadStats() {
    try {
      const r = await api('/stats');
      const s = await r.json();
      $('stats').innerHTML = [
        ['Billets générés', s.billets_generes],
        ['Présents (scannés)', s.billets_valides],
        ['Capacité totale', s.capacite_totale],
        ['Codes émis', s.total_codes],
        ['Codes actifs', s.codes_actifs],
      ].map(([lbl, num]) =>
        `<div class="stat"><div class="num">${num}</div><div class="lbl">${lbl}</div></div>`
      ).join('');
    } catch (_e) {}
  }

  // --- Création de codes ---
  $('createBtn').addEventListener('click', async () => {
    $('createBtn').disabled = true;
    $('createMsg').innerHTML = '';
    try {
      const body = {
        maxTickets: Number($('maxTickets').value),
        quantity: Number($('quantity').value),
        label: $('label').value.trim(),
        expiresAt: $('expiresAt').value || null,
      };
      const r = await api('/codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) {
        $('createMsg').innerHTML = `<div class="msg err">${esc(d.error)}</div>`;
        return;
      }
      $('createdList').innerHTML =
        `<div class="msg ok">${d.created.length} code(s) créé(s) :</div>` +
        '<div class="row">' +
        d.created.map((c) => `<span class="chip">${esc(c.code)}</span>`).join(' ') +
        '</div>';
      $('label').value = '';
      loadStats();
      loadCodes();
    } catch (_e) {} finally {
      $('createBtn').disabled = false;
    }
  });

  // --- Liste des codes ---
  $('refreshBtn').addEventListener('click', () => { loadStats(); loadCodes(); });

  async function loadCodes() {
    try {
      const r = await api('/codes');
      const { codes } = await r.json();
      const tbody = $('codesTable').querySelector('tbody');
      if (!codes.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="color:var(--muted)">Aucun code pour l\'instant.</td></tr>';
        return;
      }
      tbody.innerHTML = codes.map((c) => {
        const expired = c.expires_at && new Date(c.expires_at) < new Date();
        const full = c.used_count >= c.max_tickets;
        let state, cls;
        if (!c.active || full) { state = full ? 'Épuisé' : 'Désactivé'; cls = 'off'; }
        else if (expired) { state = 'Expiré'; cls = 'warn'; }
        else { state = 'Actif'; cls = 'on'; }
        return `<tr>
          <td><code>${esc(c.code)}</code></td>
          <td>${esc(c.label) || '—'}</td>
          <td>${c.used_count} / ${c.max_tickets}</td>
          <td>${c.checked_in}</td>
          <td>${c.expires_at ? new Date(c.expires_at).toLocaleString('fr-FR') : '—'}</td>
          <td><span class="badge ${cls}">${state}</span></td>
          <td style="white-space:nowrap">
            <button class="small ghost mini" data-detail="${c.id}" data-code="${esc(c.code)}" data-label="${esc(c.label || '')}">Billets</button>
            <button class="small ghost mini" data-toggle="${c.id}">${c.active ? 'Désactiver' : 'Activer'}</button>
            <button class="small danger mini" data-delcode="${c.id}" data-code="${esc(c.code)}">Supprimer</button>
          </td>
        </tr>`;
      }).join('');

      tbody.querySelectorAll('[data-toggle]').forEach((b) =>
        b.addEventListener('click', async () => {
          await api('/codes/' + b.dataset.toggle + '/toggle', { method: 'POST' });
          loadCodes();
          loadStats();
        })
      );

      tbody.querySelectorAll('[data-detail]').forEach((b) =>
        b.addEventListener('click', () =>
          loadCodeDetail(b.dataset.detail, b.dataset.code, b.dataset.label)
        )
      );

      tbody.querySelectorAll('[data-delcode]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!confirm(`Supprimer le code ${b.dataset.code} et TOUS ses billets ? Cette action est définitive.`)) return;
          await api('/codes/' + b.dataset.delcode, { method: 'DELETE' });
          $('codeDetail').innerHTML = '';
          loadCodes();
          loadStats();
        })
      );
    } catch (_e) {}
  }

  // --- Détail d'un code : liste des billets + présences ---
  async function loadCodeDetail(id, code, label) {
    try {
      const r = await api('/codes/' + id + '/tickets');
      const { tickets } = await r.json();
      const box = $('codeDetail');
      if (!tickets.length) {
        box.innerHTML = `<div class="detail"><div class="detail-head"><span class="t">${esc(code)}</span>
          <button class="ghost small" data-close>Fermer</button></div>
          <div class="hint">Aucun billet édité pour ce code pour l'instant.</div></div>`;
      } else {
        const present = tickets.filter((t) => t.checked_in_at).length;
        box.innerHTML = `<div class="detail">
          <div class="detail-head">
            <span class="t">${esc(code)}${label ? ' — ' + esc(label) : ''}</span>
            <span class="hint" style="margin:0">${present} / ${tickets.length} présent(s)</span>
            <button class="ghost small" data-close>Fermer</button>
          </div>
          <div class="table-scroll"><table><thead><tr>
            <th>Invité·e</th><th>N°</th><th>Présence</th><th></th>
          </tr></thead><tbody>
          ${tickets.map((t) => {
            const here = !!t.checked_in_at;
            return `<tr class="pres-row">
              <td><span class="dot ${here ? 'here' : 'away'}"></span>${esc(t.guest_name)}</td>
              <td>${t.seq}</td>
              <td>${here
                ? '<span class="badge on">Présent·e</span>'
                : '<span class="badge off">Attendu·e</span>'}</td>
              <td style="white-space:nowrap">
                <button class="small ghost mini" data-pres="${esc(t.token)}" data-present="${here ? '0' : '1'}">
                  ${here ? 'Marquer absent·e' : 'Marquer présent·e'}</button>
                <button class="small danger mini" data-delticket="${esc(t.token)}" data-name="${esc(t.guest_name)}">Supprimer</button>
              </td></tr>`;
          }).join('')}
          </tbody></table></div>
        </div>`;
      }

      box.querySelector('[data-close]').addEventListener('click', () => (box.innerHTML = ''));

      box.querySelectorAll('[data-pres]').forEach((b) =>
        b.addEventListener('click', async () => {
          await api('/tickets/' + encodeURIComponent(b.dataset.pres) + '/presence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ present: b.dataset.present === '1' }),
          });
          loadCodeDetail(id, code, label);
          loadCodes();
          loadStats();
        })
      );

      box.querySelectorAll('[data-delticket]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!confirm(`Supprimer le billet de ${b.dataset.name} ?`)) return;
          await api('/tickets/' + encodeURIComponent(b.dataset.delticket), { method: 'DELETE' });
          loadCodeDetail(id, code, label);
          loadCodes();
          loadStats();
        })
      );
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (_e) {}
  }

  // Démarrage : vérifie si déjà connecté.
  fetch('/api/admin/me')
    .then((r) => (r.ok ? showDash() : showLogin()))
    .catch(showLogin);
})();
