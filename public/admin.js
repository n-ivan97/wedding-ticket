(function () {
  const $ = (id) => document.getElementById(id);
  let isSuper = false;
  let isProtocol = false;
  let myRole = '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  // Petite notification flottante.
  function flash(text, kind) {
    let t = $('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      document.body.appendChild(t);
    }
    t.className = 'toast ' + (kind === 'err' ? 'err' : 'ok') + ' show';
    t.textContent = text;
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2400);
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
  async function showDash() {
    $('loginCard').classList.add('hidden');
    $('dash').classList.remove('hidden');
    await loadMe();
    if (isProtocol) {
      // Protocole : uniquement Présence, Scanner et son mot de passe.
      showView('presence');
      loadPresence();
      return;
    }
    showView('dash');
    loadSettings();
    loadTables();
    loadStats();
    loadCodes();
  }
  const homeView = () => (isProtocol ? 'presence' : 'dash');

  // --- Bascule Tableau de bord / Paramètres ---
  function showView(which) {
    if (isProtocol && which === 'dash') which = 'presence';
    $('viewDash').classList.toggle('hidden', which !== 'dash');
    $('viewSettings').classList.toggle('hidden', which !== 'settings');
    $('viewPresence').classList.toggle('hidden', which !== 'presence');
    $('viewScan').classList.toggle('hidden', which !== 'scan');
    if (which !== 'scan') stopScan();
    if (which === 'presence') startPresenceAuto(); else stopPresenceAuto();
    document.querySelectorAll('#tabbar [data-tab]').forEach((b) =>
      b.classList.toggle('active', b.dataset.tab === which)
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Barre d'onglets (téléphone) : mêmes actions que les boutons du haut.
  document.querySelectorAll('#tabbar [data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = b.dataset.tab;
      if (t === 'dash') { showView('dash'); loadStats(); loadCodes(); }
      else if (t === 'presence') $('btnPresence').click();
      else if (t === 'scan') $('btnScan').click();
      else if (t === 'settings') $('btnSettings').click();
    })
  );
  $('btnSettings').addEventListener('click', () => {
    if (isProtocol) {
      selectSection('account');
      showView('settings');
      return;
    }
    loadSettings();
    selectSection('event');
    showView('settings');
  });
  $('btnBackDash').addEventListener('click', () => {
    showView(homeView());
    if (isProtocol) loadPresence();
  });
  $('btnBackDash2').addEventListener('click', () => { showView('dash'); loadStats(); loadCodes(); });
  $('btnPresence').addEventListener('click', () => {
    showView('presence');
    loadPresence();
  });

  // --- Présence par table (protocole) ---
  const presOpen = new Set(); // tables dépliées (conservées au rafraîchissement)
  let presData = [];
  let presTimer = null;
  function startPresenceAuto() {
    stopPresenceAuto();
    presTimer = setInterval(() => { if (!document.hidden) loadPresence(); }, 20000);
  }
  function stopPresenceAuto() { if (presTimer) clearInterval(presTimer); presTimer = null; }

  async function loadPresence() {
    try {
      const r = await api('/presence');
      const d = await r.json();
      presData = d.tables || [];
      renderPresence();
    } catch (_e) {}
  }
  const places = (t) => (t.isCouple ? 2 : 1);

  let presOnlyAbsent = false;
  const hhmm = (d) => (d ? new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
  const byWho = (who, at) => (at ? `Validé${who ? ' par ' + esc(who) : ''} à ${hhmm(at)}` : '');

  function renderPresence() {
    const q = $('presSearch').value.trim().toLowerCase();
    let allP = 0, allT = 0;
    presData.forEach((tb) => tb.tickets.forEach((t) => { allT += places(t); if (t.present) allP += places(t); }));
    $('presSummary').innerHTML = `<b>${allP}</b> / ${allT} personne(s) présente(s)`;

    const html = presData.map((tb) => {
      const key = String(tb.id);
      let list = q
        ? tb.tickets.filter((t) => (t.guestName + ' ' + t.label).toLowerCase().includes(q))
        : tb.tickets;
      if (presOnlyAbsent) list = list.filter((t) => !t.present);
      if ((q || presOnlyAbsent) && !list.length) return '';
      const p = tb.tickets.reduce((s, t) => s + (t.present ? places(t) : 0), 0);
      const n = tb.tickets.reduce((s, t) => s + places(t), 0);
      const open = q || presOnlyAbsent ? true : presOpen.has(key);
      const rows = list.length
        ? list.map((t) => `
          <div class="pres-item ${t.present ? 'on' : ''}">
            <div class="who">
              <div class="nm">${t.guestName ? esc(t.guestName) : '<i>✍️ Nom au stylo</i>'}${t.isCouple ? ' <span class="badge cpl">👫 Couple</span>' : ''}</div>
              <div class="lb">${esc(t.label || '—')} · billet n° ${t.seq}</div>
              ${t.present ? `<div class="by">${byWho(t.checkedInBy, t.checkedInAt)}</div>` : ''}
            </div>
            <button class="small ${t.present ? '' : 'ghost'} pres-btn" data-tok="${esc(t.token)}" data-p="${t.present ? '0' : '1'}">
              ${t.present ? '✓ Présent·e' : 'Pointer'}</button>
          </div>`).join('')
        : '<div class="hint" style="padding:10px 4px">Aucun billet à cette table.</div>';
      return `<div class="pres-table ${open ? 'open' : ''}" data-key="${esc(key)}">
          <button class="pres-head" data-key="${esc(key)}">
            <span class="nm">${esc(tb.name)}</span>
            <span class="ct ${n && p >= n ? 'full' : ''}">${p} / ${n} présent(s)</span>
            <span class="chev">▾</span>
          </button>
          <div class="pres-body">${rows}</div>
        </div>`;
    }).join('');
    $('presList').innerHTML = html || `<div class="hint">${presOnlyAbsent && !q ? 'Tout le monde est arrivé 🎉' : 'Aucun résultat.'}</div>`;

    $('presList').querySelectorAll('.pres-head').forEach((b) =>
      b.addEventListener('click', () => {
        const k = b.dataset.key;
        if (presOpen.has(k)) presOpen.delete(k); else presOpen.add(k);
        b.parentElement.classList.toggle('open');
      })
    );
    $('presList').querySelectorAll('.pres-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        b.disabled = true;
        const present = b.dataset.p === '1';
        if (!present && !confirm('Annuler la présence de cet invité ?')) { b.disabled = false; return; }
        try {
          const r = await api('/tickets/' + encodeURIComponent(b.dataset.tok) + '/presence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ present }),
          });
          if (!r.ok) throw new Error();
          const d = await r.json().catch(() => ({}));
          presData.forEach((tb) => tb.tickets.forEach((t) => {
            if (t.token !== b.dataset.tok) return;
            t.present = present;
            t.checkedInAt = present ? d.checked_in_at : null;
            t.checkedInBy = present ? d.checked_in_by || '' : '';
          }));
          renderPresence();
        } catch (_e) {
          flash('Erreur, réessaie.', 'err');
          b.disabled = false;
        }
      })
    );
  }
  $('presSearch').addEventListener('input', renderPresence);
  $('presAbsent').addEventListener('click', () => {
    presOnlyAbsent = !presOnlyAbsent;
    $('presAbsent').classList.toggle('ghost', !presOnlyAbsent);
    $('presAbsent').textContent = presOnlyAbsent ? '✓ Pas encore arrivés' : 'Pas encore arrivés';
    renderPresence();
  });

  // Liste imprimable par table (secours si internet coupe à la salle).
  $('presPrint').addEventListener('click', async () => {
    await loadPresence();
    const ev = $('presSummary').textContent;
    const now = new Date().toLocaleString('fr-FR');
    const tables = presData.map((tb) => {
      const n = tb.tickets.reduce((s, t) => s + places(t), 0);
      const rows = tb.tickets.length
        ? tb.tickets.map((t) => `<tr>
            <td class="box">${t.present ? '☑' : '☐'}</td>
            <td>${t.guestName ? esc(t.guestName) : '<i>Nom au stylo</i>'}${t.isCouple ? ' <b>(couple, 2 pers.)</b>' : ''}</td>
            <td>${esc(t.label || '—')}</td>
            <td>n° ${t.seq}</td></tr>`).join('')
        : '<tr><td colspan="4"><i>Aucun billet</i></td></tr>';
      return `<section class="pt">
          <h2>${esc(tb.name)} <small>${n} personne(s)${tb.seats ? ' · ' + tb.seats + ' places' : ''}</small></h2>
          <table><thead><tr><th></th><th>Invité·e</th><th>Étiquette</th><th>Billet</th></tr></thead><tbody>${rows}</tbody></table>
        </section>`;
    }).join('');
    $('printArea').innerHTML = `<div class="print-head"><h1>Liste des invités par table</h1><p>Imprimée le ${now} · ${esc(ev)} · ☑ = déjà arrivé</p></div>${tables}`;
    document.body.classList.add('printing-list');
    setTimeout(() => {
      window.print();
      document.body.classList.remove('printing-list');
    }, 50);
  });

  // --- Scanner de QR codes (caméra du téléphone) ---
  let scanStream = null;
  let scanRaf = null;
  let scanBusy = false;
  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

  $('btnScan').addEventListener('click', () => { showView('scan'); startScan(); });
  // Quitter le scanner : l'écran peut de nouveau se mettre en veille.
  $('btnPresence').addEventListener('click', () => keepAwake(false));
  $('btnSettings').addEventListener('click', () => keepAwake(false));
  $('btnBackDash3').addEventListener('click', () => { showView('dash'); loadStats(); loadCodes(); });

  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (_e) {}
  }

  async function startScan() {
    keepAwake(true);
    $('scanResult').innerHTML = '';
    $('scanCam').style.display = '';
    scanBusy = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('scanMsg').innerHTML = '<div class="msg err">Caméra indisponible sur ce navigateur. Utilisez l’appareil photo du téléphone pour scanner le QR code.</div>';
      return;
    }
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      const v = $('scanVideo');
      v.srcObject = scanStream;
      await v.play();
      $('scanMsg').textContent = 'Pointez la caméra vers le QR code du billet.';
      scanLoop();
    } catch (_e) {
      $('scanMsg').innerHTML = '<div class="msg err">Accès à la caméra refusé. Autorisez la caméra pour ce site dans le navigateur, puis réessayez.</div>' +
        '<div class="row" style="justify-content:center;margin-top:10px"><button class="small" id="scanRetry">Réessayer</button></div>';
      const b = $('scanRetry');
      if (b) b.addEventListener('click', startScan);
    }
  }

  function stopScan() {
    if (scanRaf) cancelAnimationFrame(scanRaf);
    scanRaf = null;
    if (scanStream) scanStream.getTracks().forEach((t) => t.stop());
    scanStream = null;
  }

  function scanLoop() {
    const v = $('scanVideo');
    if (!scanStream) return;
    if (!scanBusy && v.readyState >= 2 && v.videoWidth) {
      const w = 480;
      const h = Math.round((v.videoHeight / v.videoWidth) * w);
      scanCanvas.width = w;
      scanCanvas.height = h;
      scanCtx.drawImage(v, 0, 0, w, h);
      const img = scanCtx.getImageData(0, 0, w, h);
      const code = window.jsQR ? jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' }) : null;
      if (code && code.data) onScanned(code.data);
    }
    scanRaf = requestAnimationFrame(scanLoop);
  }

  function tokenFromQr(text) {
    const m = String(text).match(/\/verify\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  async function onScanned(text) {
    const token = tokenFromQr(text);
    if (!token) {
      $('scanMsg').innerHTML = '<span style="color:var(--err)">Ce QR code n’est pas un billet du mariage.</span>';
      return;
    }
    scanBusy = true;
    if (navigator.vibrate) navigator.vibrate(80);
    stopScan();
    $('scanCam').style.display = 'none';
    $('scanMsg').textContent = '';
    await showScanTicket(token);
  }

  async function showScanTicket(token, note) {
    const box = $('scanResult');
    box.innerHTML = '<div class="msg info">Vérification…</div>';
    let t;
    try {
      const r = await api('/verify/' + encodeURIComponent(token));
      if (!r.ok) {
        box.innerHTML = '<div class="msg err">Billet introuvable.</div>' + nextBtn();
        bindNext();
        return;
      }
      t = await r.json();
    } catch (_e) {
      box.innerHTML = '<div class="msg err">Erreur réseau. Réessayez.</div>' + nextBtn();
      bindNext();
      return;
    }
    const checked = !!t.checked_in_at;
    box.innerHTML = `
      <div class="scan-res ${checked ? 'already' : 'ok'}">
        <div class="st">${checked ? '⚠️ Déjà validé' : '✓ Billet valide'}</div>
        <div class="nm">${t.guest_name ? esc(t.guest_name) : '✍️ Nom écrit au stylo (voir billet)'}</div>
        <div class="lb">${esc(t.label || '—')} · billet n° ${t.seq}${t.is_couple ? ' · <b>Couple (2 personnes)</b>' : ''}</div>
        <div class="tb">${t.table_name ? '🍽️ Table : <b>' + esc(t.table_name) + '</b>' : '🍽️ Pas de table attribuée'}</div>
        ${checked ? '<div class="when">Entrée déjà validée le ' + new Date(t.checked_in_at).toLocaleString('fr-FR') + (t.checked_in_by ? ' par <b>' + esc(t.checked_in_by) + '</b>' : '') + '</div>' : ''}
      </div>
      ${note || ''}
      <div class="scan-actions">
        ${checked ? '' : '<button id="scanCheckin">✓ Valider l’entrée</button>'}
        <button class="ghost" id="scanNext">📷 Scanner suivant</button>
      </div>`;
    bindNext();
    const ci = $('scanCheckin');
    if (ci) ci.addEventListener('click', async () => {
      ci.disabled = true;
      const r = await api('/verify/' + encodeURIComponent(token) + '/checkin', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (r.ok || d.alreadyCheckedIn) {
        if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
        flash(r.ok ? 'Entrée validée ✓' : 'Déjà validé', r.ok ? 'ok' : 'err');
        showScanTicket(token, r.ok ? '<div class="msg ok">Entrée validée ✓</div>' : '');
      } else {
        flash(d.error || 'Erreur', 'err');
        ci.disabled = false;
      }
    });
  }
  function nextBtn() {
    return '<div class="scan-actions"><button class="ghost" id="scanNext">📷 Scanner suivant</button></div>';
  }
  function bindNext() {
    const b = $('scanNext');
    if (b) b.addEventListener('click', startScan);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopScan();
    else if (!$('viewScan').classList.contains('hidden') && !scanBusy && !scanStream) startScan();
  });
  $('presRefresh').addEventListener('click', loadPresence);

  // --- Navigation interne des paramètres (gauche → droite) ---
  function selectSection(sec) {
    document.querySelectorAll('.settings-nav [data-sec]').forEach((b) =>
      b.classList.toggle('active', b.dataset.sec === sec)
    );
    document.querySelectorAll('.settings-panel').forEach((p) =>
      p.classList.toggle('active', p.dataset.panel === sec)
    );
    if (sec === 'accounts') loadAccounts();
    if (sec === 'tables') loadTables();
  }
  document.querySelectorAll('.settings-nav [data-sec]').forEach((b) =>
    b.addEventListener('click', () => selectSection(b.dataset.sec))
  );

  // --- Plan de table ---
  let tablesCache = [];

  function fillTableSelect(sel, selectedId) {
    if (!sel) return;
    const cur = selectedId == null ? '' : String(selectedId);
    sel.innerHTML =
      '<option value="">— Aucune —</option>' +
      tablesCache
        .map(
          (t) =>
            `<option value="${t.id}" ${String(t.id) === cur ? 'selected' : ''}>${esc(t.name)} (${t.remaining}/${t.seats} libre${t.remaining > 1 ? 's' : ''})</option>`
        )
        .join('');
  }

  async function loadTables() {
    try {
      const r = await api('/tables');
      const { tables } = await r.json();
      tablesCache = tables;
      fillTableSelect($('codeTable'), $('codeTable') ? $('codeTable').value : '');

      const tb = $('tablesTable').querySelector('tbody');
      if (!tables.length) {
        tb.innerHTML = '<tr><td colspan="5" style="color:var(--muted)">Aucune table pour l\'instant.</td></tr>';
        return;
      }
      tb.innerHTML = tables
        .map(
          (t) => `<tr>
            <td><b>${esc(t.name)}</b></td>
            <td>${t.seats}</td>
            <td>${t.reserved}</td>
            <td><span class="badge ${t.remaining > 0 ? 'on' : 'off'}">${t.remaining}</span></td>
            <td style="white-space:nowrap">
              <button class="small ghost mini" data-edittable="${t.id}" data-name="${esc(t.name)}" data-seats="${t.seats}" data-reserved="${t.reserved}">Modifier</button>
              <button class="small danger mini" data-deltable="${t.id}" data-name="${esc(t.name)}">Supprimer</button>
            </td>
          </tr>`
        )
        .join('');

      tb.querySelectorAll('[data-edittable]').forEach((b) =>
        b.addEventListener('click', async () => {
          const name = prompt('Nom de la table :', b.dataset.name);
          if (name == null) return;
          const seats = prompt(
            `Nombre de places (au moins ${b.dataset.reserved} déjà réservées) :`,
            b.dataset.seats
          );
          if (seats == null) return;
          const r = await api('/tables/' + b.dataset.edittable, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name.trim(), seats: Number(seats) }),
          });
          const d = await r.json();
          flash(r.ok ? 'Table mise à jour ✓' : d.error || 'Erreur', r.ok ? 'ok' : 'err');
          loadTables();
          loadCodes();
        })
      );
      tb.querySelectorAll('[data-deltable]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!confirm(`Supprimer la table « ${b.dataset.name} » ? Les codes qui y étaient rattachés seront libérés.`)) return;
          const r = await api('/tables/' + b.dataset.deltable, { method: 'DELETE' });
          if (r.ok) { flash('Table supprimée', 'ok'); loadTables(); loadCodes(); }
          else { const d = await r.json(); flash(d.error || 'Erreur', 'err'); }
        })
      );
    } catch (_e) {}
  }

  $('createTable').addEventListener('click', async () => {
    const name = $('tableName').value.trim();
    const seats = Number($('tableSeats').value);
    $('tableMsg').innerHTML = '';
    if (!$('tableSeats').value || !Number.isInteger(seats) || seats < 1) {
      $('tableMsg').innerHTML = '<div class="msg err">Indique le nombre de places de la table.</div>';
      $('tableSeats').focus();
      return;
    }
    $('createTable').disabled = true;
    try {
      const r = await api('/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, seats }),
      });
      const d = await r.json();
      if (!r.ok) return ($('tableMsg').innerHTML = `<div class="msg err">${esc(d.error)}</div>`);
      $('tableName').value = '';
      $('tableSeats').value = '';
      loadTables();
    } catch (_e) {} finally {
      $('createTable').disabled = false;
    }
  });

  $('applyAllSeats').addEventListener('click', async () => {
    const seats = Number($('allSeats').value);
    $('allSeatsMsg').innerHTML = '';
    if (!$('allSeats').value || !Number.isInteger(seats) || seats < 1) {
      $('allSeatsMsg').innerHTML = '<div class="msg err">Indique un nombre de places.</div>';
      return;
    }
    if (!confirm(`Mettre toutes les tables à ${seats} places ?`)) return;
    const r = await api('/tables-seats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats }),
    });
    const d = await r.json();
    if (!r.ok) return ($('allSeatsMsg').innerHTML = `<div class="msg err">${esc(d.error)}</div>`);
    let html = `<div class="msg ok">${d.updated} table(s) passée(s) à ${seats} places.</div>`;
    if (d.skipped.length) {
      html += `<div class="msg err">Non modifiée(s), déjà plus de ${seats} places réservées : ` +
        d.skipped.map((x) => `${esc(x.name)} (${x.reserved})`).join(', ') + '.</div>';
    }
    $('allSeatsMsg').innerHTML = html;
    $('allSeats').value = '';
    loadTables();
  });

  // --- Qui suis-je (rôle + version) ---
  async function loadMe() {
    try {
      const r = await api('/me');
      const me = await r.json();
      isSuper = me.role === 'super';
      isProtocol = me.role === 'protocol';
      myRole = me.role;
      document.body.classList.toggle('role-protocol', isProtocol);
      $('btnBackDash').textContent = isProtocol ? '← Présence' : '← Tableau de bord';
      $('dashTitle').textContent = isProtocol ? 'Accueil des invités' : 'Tableau de bord';
      document.querySelector('.tab-set-lbl').textContent = isProtocol ? 'Compte' : 'Réglages';
      document.querySelector('.hero .kicker').textContent = isProtocol ? 'Espace protocole' : 'Espace organisateur';
      $('settingsVersion').textContent = 'Billet Wedding · v' + me.appVersion;
      $('whoami').innerHTML =
        `Connecté en tant que <b>${esc(me.username)}</b> — ` +
        (isSuper ? 'super-administrateur.' : isProtocol ? 'protocole (présence et scanner).' : 'organisateur.');
      document.querySelectorAll('.super-only').forEach((el) => {
        el.style.display = isSuper ? '' : 'none';
      });
    } catch (_e) {}
  }

  // --- Charger les réglages ---
  async function loadSettings() {
    try {
      const r = await api('/settings');
      const s = await r.json();
      $('setName').value = s.eventName || '';
      $('setDate').value = s.eventDate || '';
      $('setVenue').value = s.eventVenue || '';
      $('setTime').value = s.eventTime || '';
      if (s.colorPrimary) $('setPrimary').value = s.colorPrimary;
      if (s.colorSecondary) $('setSecondary').value = s.colorSecondary;
      $('wlGroomMsg').value = s.wishlistGroomMsg || '';
      $('wlBrideMsg').value = s.wishlistBrideMsg || '';
      $('wlGroom').value = s.wishlistGroom || '';
      $('wlBride').value = s.wishlistBride || '';
    } catch (_e) {}
  }

  // Aperçu couleurs en direct.
  ['setPrimary', 'setSecondary'].forEach((id) =>
    $(id).addEventListener('input', () =>
      window.applyTheme($('setPrimary').value, $('setSecondary').value)
    )
  );

  // Enregistrement par section.
  document.querySelectorAll('[data-save]').forEach((btn) =>
    btn.addEventListener('click', () => saveSection(btn.dataset.save, btn))
  );
  async function saveSection(section, btn) {
    let body = {};
    if (section === 'event') {
      body = { eventName: $('setName').value.trim(), eventDate: $('setDate').value.trim(), eventVenue: $('setVenue').value.trim(), eventTime: $('setTime').value.trim() };
    } else if (section === 'appearance') {
      body = { colorPrimary: $('setPrimary').value, colorSecondary: $('setSecondary').value };
    } else if (section === 'wishlists') {
      body = {
        wishlistGroomMsg: $('wlGroomMsg').value.trim(),
        wishlistBrideMsg: $('wlBrideMsg').value.trim(),
        wishlistGroom: $('wlGroom').value,
        wishlistBride: $('wlBride').value,
      };
    }
    btn.disabled = true;
    try {
      const r = await api('/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const s = await r.json();
      if (!r.ok) return flash(s.error || 'Erreur', 'err');
      if (section === 'appearance') window.applyTheme(s.colorPrimary, s.colorSecondary);
      flash('Enregistré ✓', 'ok');
    } catch (_e) {} finally {
      btn.disabled = false;
    }
  }

  // --- Changer mon mot de passe ---
  $('savePw').addEventListener('click', async () => {
    const cur = $('pwCurrent').value;
    const n1 = $('pwNew').value;
    const n2 = $('pwNew2').value;
    $('pwMsg').innerHTML = '';
    if (n1.length < 6)
      return ($('pwMsg').innerHTML = '<div class="msg err">Au moins 6 caractères.</div>');
    if (n1 !== n2)
      return ($('pwMsg').innerHTML =
        '<div class="msg err">Les deux mots de passe ne correspondent pas.</div>');
    $('savePw').disabled = true;
    try {
      const r = await api('/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: cur, newPassword: n1 }),
      });
      const d = await r.json();
      if (!r.ok) return ($('pwMsg').innerHTML = `<div class="msg err">${esc(d.error)}</div>`);
      $('pwCurrent').value = $('pwNew').value = $('pwNew2').value = '';
      $('pwMsg').innerHTML = '<div class="msg ok">Mot de passe mis à jour.</div>';
    } catch (_e) {} finally {
      $('savePw').disabled = false;
    }
  });

  // --- Comptes organisateurs (super) ---
  $('createAccount').addEventListener('click', async () => {
    const username = $('newUser').value.trim();
    const password = $('newPass').value;
    $('accountMsg').innerHTML = '';
    $('createAccount').disabled = true;
    try {
      const r = await api('/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role: $('newRole').value }),
      });
      const d = await r.json();
      if (!r.ok) return ($('accountMsg').innerHTML = `<div class="msg err">${esc(d.error)}</div>`);
      $('newUser').value = '';
      $('newPass').value = '';
      $('accountMsg').innerHTML = `<div class="msg ok">Compte « ${esc(d.account.username)} » créé.</div>`;
      loadAccounts();
    } catch (_e) {} finally {
      $('createAccount').disabled = false;
    }
  });

  async function loadAccounts() {
    try {
      const r = await api('/accounts');
      if (!r.ok) return;
      const { accounts } = await r.json();
      const tb = $('accountsTable').querySelector('tbody');
      tb.innerHTML = accounts
        .map((a) => {
          const role =
            a.role === 'super'
              ? '<span class="badge on">Super-admin</span>'
              : a.role === 'protocol'
              ? '<span class="badge cpl">Protocole</span>'
              : '<span class="badge off">Organisateur</span>';
          const actions =
            a.role === 'super'
              ? '<span class="hint" style="margin:0">Compte protégé</span>'
              : `<button class="small ghost mini" data-editacc="${a.id}" data-user="${esc(a.username)}" data-role="${esc(a.role)}">Modifier</button>
                 <button class="small ghost mini" data-resetpw="${a.id}" data-user="${esc(a.username)}">Mot de passe</button>
                 <button class="small danger mini" data-delacc="${a.id}" data-user="${esc(a.username)}">Supprimer</button>`;
          return `<tr>
            <td><b>${esc(a.username)}</b></td>
            <td>${role}</td>
            <td>${new Date(a.created_at).toLocaleDateString('fr-FR')}</td>
            <td style="white-space:nowrap">${actions}</td>
          </tr>`;
        })
        .join('');

      tb.querySelectorAll('[data-delacc]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!confirm(`Supprimer le compte « ${b.dataset.user} » ?`)) return;
          const r = await api('/accounts/' + b.dataset.delacc, { method: 'DELETE' });
          if (r.ok) { flash('Compte supprimé', 'ok'); loadAccounts(); }
          else { const d = await r.json(); flash(d.error || 'Erreur', 'err'); }
        })
      );
      tb.querySelectorAll('[data-editacc]').forEach((b) =>
        b.addEventListener('click', () => {
          const tr = b.closest('tr');
          tr.innerHTML = `
            <td><input class="ea-user" type="text" value="${esc(b.dataset.user)}" autocapitalize="none" spellcheck="false" style="min-width:120px" /></td>
            <td><select class="ea-role" style="width:auto">
              <option value="protocol" ${b.dataset.role === 'protocol' ? 'selected' : ''}>Protocole</option>
              <option value="organizer" ${b.dataset.role === 'organizer' ? 'selected' : ''}>Organisateur</option>
            </select></td>
            <td></td>
            <td style="white-space:nowrap">
              <button class="small mini ea-save">Enregistrer</button>
              <button class="small ghost mini ea-cancel">Annuler</button>
            </td>`;
          tr.querySelector('.ea-cancel').addEventListener('click', loadAccounts);
          tr.querySelector('.ea-save').addEventListener('click', async () => {
            const r = await api('/accounts/' + b.dataset.editacc, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username: tr.querySelector('.ea-user').value.trim(), role: tr.querySelector('.ea-role').value }),
            });
            const d = await r.json();
            if (!r.ok) return flash(d.error || 'Erreur', 'err');
            flash('Compte modifié ✓', 'ok');
            loadAccounts();
          });
        })
      );
      tb.querySelectorAll('[data-resetpw]').forEach((b) =>
        b.addEventListener('click', async () => {
          const np = prompt(`Nouveau mot de passe pour « ${b.dataset.user} » (min. 6 caractères) :`);
          if (!np) return;
          const r = await api('/accounts/' + b.dataset.resetpw + '/password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newPassword: np }),
          });
          const d = await r.json();
          flash(r.ok ? 'Mot de passe réinitialisé ✓' : d.error || 'Erreur', r.ok ? 'ok' : 'err');
        })
      );
    } catch (_e) {}
  }

  // --- Authentification ---
  function login() {
    doLogin();
  }
  async function doLogin() {
    $('loginBtn').disabled = true;
    $('loginMsg').innerHTML = '';
    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('user').value.trim(), password: $('pw').value }),
      });
      if (r.ok) {
        $('pw').value = '';
        showDash();
      } else {
        const d = await r.json().catch(() => ({}));
        $('loginMsg').innerHTML = `<div class="msg err">${esc(d.error || 'Identifiant ou mot de passe incorrect.')}</div>`;
      }
    } finally {
      $('loginBtn').disabled = false;
    }
  }
  $('loginBtn').addEventListener('click', login);
  $('user').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pw').focus(); });
  $('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('logoutBtn2').addEventListener('click', () => $('logoutBtn').click());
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
    $('createMsg').innerHTML = '';
    if (!$('label').value.trim()) {
      $('createMsg').innerHTML = '<div class="msg err">L’étiquette est obligatoire (ex : Famille Dupont).</div>';
      $('label').focus();
      return;
    }
    $('createBtn').disabled = true;
    try {
      const body = {
        maxTickets: Number($('maxTickets').value),
        quantity: Number($('quantity').value),
        label: $('label').value.trim(),
        expiresAt: $('expiresAt').value || null,
        tableId: $('codeTable').value || null,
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
      loadTables();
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
        tbody.innerHTML = '<tr><td colspan="8" style="color:var(--muted)">Aucun code pour l\'instant.</td></tr>';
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
          <td style="white-space:nowrap">${c.label
            ? esc(c.label)
            : '<span class="badge warn">⚠ À renseigner</span>'}
            <button class="small ghost mini" data-editlabel="${c.id}" data-label="${esc(c.label || '')}" title="Modifier l’étiquette">✎</button></td>
          <td>${c.table_name ? esc(c.table_name) : '<span style="color:var(--faint)">—</span>'}</td>
          <td>${c.used_count} / ${c.max_tickets}</td>
          <td>${c.checked_in}</td>
          <td>${c.expires_at ? new Date(c.expires_at).toLocaleString('fr-FR') : '—'}</td>
          <td><span class="badge ${cls}">${state}</span></td>
          <td style="white-space:nowrap">
            <button class="small ghost mini" data-detail="${c.id}" data-code="${esc(c.code)}" data-label="${esc(c.label || '')}" data-tableid="${c.table_id || ''}">Billets</button>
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

      tbody.querySelectorAll('[data-editlabel]').forEach((b) =>
        b.addEventListener('click', async () => {
          const v = prompt('Étiquette du code (obligatoire) — elle s’appliquera aussi aux billets déjà générés :', b.dataset.label);
          if (v == null) return;
          if (!v.trim()) return flash('L’étiquette ne peut pas être vide.', 'err');
          const r = await api('/codes/' + b.dataset.editlabel + '/label', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ label: v.trim() }),
          });
          const d = await r.json();
          if (!r.ok) return flash(d.error || 'Erreur', 'err');
          flash('Étiquette enregistrée ✓', 'ok');
          $('codeDetail').innerHTML = '';
          loadCodes();
        })
      );

      tbody.querySelectorAll('[data-detail]').forEach((b) =>
        b.addEventListener('click', () =>
          loadCodeDetail(b.dataset.detail, b.dataset.code, b.dataset.label, b.dataset.tableid)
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

  // --- Détail d'un code : billets + présences + table ---
  async function loadCodeDetail(id, code, label) {
    try {
      const r = await api('/codes/' + id + '/tickets');
      const { tickets, codeTableId, codeTableName } = await r.json();
      const box = $('codeDetail');
      const present = tickets.filter((t) => t.checked_in_at).length;
      const groupMode = !!codeTableId;

      const assign = `<div class="row" style="margin:2px 0 6px; gap:10px; align-items:center">
          <span class="hint" style="margin:0">Table du groupe (tous les billets) :</span>
          <select class="assign-table" style="max-width:320px; width:auto"></select>
        </div>
        <div class="hint" style="margin:0 0 14px">
          ${groupMode
            ? 'Mode groupe : tous les billets sont à cette table. Choisis « — Aucune — » pour placer les billets un par un.'
            : 'Sans table de groupe, tu peux attribuer une table à chaque billet ci-dessous.'}
        </div>`;

      const head = `<div class="detail-head">
          <span class="t">${esc(code)}${label ? ' — ' + esc(label) : ''}</span>
          ${tickets.length ? `<span class="hint" style="margin:0">${present} / ${tickets.length} présent(s)</span>` : ''}
          <button class="ghost small" data-close>Fermer</button>
        </div>`;

      const body = tickets.length
        ? `<div class="table-scroll"><table><thead><tr>
            <th>Invité·e</th><th>N°</th><th>Table</th><th>Présence</th><th></th>
          </tr></thead><tbody>
          ${tickets.map((t) => {
            const here = !!t.checked_in_at;
            const tableCell = groupMode
              ? `<span class="hint" style="margin:0">↳ ${esc(codeTableName)}</span>`
              : `<select class="ticket-table mini-select" data-token="${esc(t.token)}"></select>`;
            return `<tr class="pres-row">
              <td><span class="dot ${here ? 'here' : 'away'}"></span>${t.guest_name ? esc(t.guest_name) : '<i style="color:var(--muted)">✍️ Nom au stylo</i>'}${t.pen_name && t.guest_name ? ' <span class="hint" style="margin:0" title="Billet « nom au stylo » renommé depuis l’admin">✍️</span>' : ''}${t.is_couple ? ' <span class="badge cpl">👫 Couple</span>' : ''}</td>
              <td>${t.seq}</td>
              <td>${tableCell}</td>
              <td>${here
                ? '<span class="badge on">Présent·e</span>' + (t.checked_in_by ? '<div class="hint" style="margin:4px 0 0">par ' + esc(t.checked_in_by) + ' à ' + new Date(t.checked_in_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '</div>' : '')
                : '<span class="badge off">Attendu·e</span>'}</td>
              <td style="white-space:nowrap">
                <a class="small ghost mini" href="/api/ticket/${esc(t.token)}/pdf" target="_blank">PDF</a>
                ${t.pen_name ? `<button class="small ghost mini" data-rename="${esc(t.token)}" data-name="${esc(t.guest_name || '')}">${t.guest_name ? 'Modifier le nom' : 'Mettre un nom'}</button>` : ''}
                <button class="small ghost mini" data-couple="${esc(t.token)}" data-makecouple="${t.is_couple ? '0' : '1'}">${t.is_couple ? 'Retirer couple' : 'Couple'}</button>
                <button class="small ghost mini" data-pres="${esc(t.token)}" data-present="${here ? '0' : '1'}">
                  ${here ? 'Marquer absent·e' : 'Marquer présent·e'}</button>
                <button class="small danger mini" data-delticket="${esc(t.token)}" data-name="${esc(t.guest_name || 'n° ' + t.seq)}">Supprimer</button>
              </td></tr>`;
          }).join('')}
          </tbody></table></div>`
        : `<div class="hint">Aucun billet édité pour ce code pour l'instant.</div>`;

      box.innerHTML = `<div class="detail">${head}${assign}${body}</div>`;

      // Table du groupe.
      let currentTable = codeTableId ? String(codeTableId) : '';
      const sel = box.querySelector('.assign-table');
      fillTableSelect(sel, currentTable);
      sel.addEventListener('change', async () => {
        const r2 = await api('/codes/' + id + '/table', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tableId: sel.value || null }),
        });
        const d2 = await r2.json();
        if (!r2.ok) {
          flash(d2.error || 'Erreur', 'err');
          sel.value = currentTable;
          return;
        }
        flash('Table mise à jour ✓', 'ok');
        loadCodeDetail(id, code, label);
        loadCodes();
        loadTables();
      });

      // Table par billet (variante).
      box.querySelectorAll('.ticket-table').forEach((s) => {
        fillTableSelect(s, '');
        const tk = tickets.find((t) => t.token === s.dataset.token);
        if (tk && tk.table_id) s.value = String(tk.table_id);
        s.addEventListener('change', async () => {
          const prev = tk && tk.table_id ? String(tk.table_id) : '';
          const r3 = await api('/tickets/' + encodeURIComponent(s.dataset.token) + '/table', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tableId: s.value || null }),
          });
          const d3 = await r3.json();
          if (!r3.ok) {
            flash(d3.error || 'Erreur', 'err');
            s.value = prev;
            return;
          }
          if (tk) tk.table_id = s.value || null;
          flash('Table du billet mise à jour ✓', 'ok');
          loadTables();
        });
      });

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
          loadTables();
        })
      );

      box.querySelectorAll('[data-rename]').forEach((b) =>
        b.addEventListener('click', async () => {
          const v = prompt(
            'Nom à imprimer sur ce billet (ex. « M. & Mme DUPONT »).\nLaisse vide pour revenir à un billet « nom au stylo ».',
            b.dataset.name
          );
          if (v === null) return;
          const r = await api('/tickets/' + encodeURIComponent(b.dataset.rename) + '/name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: v }),
          });
          const d = await r.json();
          if (!r.ok) return flash(d.error || 'Erreur', 'err');
          flash(d.guest_name ? 'Nom enregistré ✓ — retélécharge le PDF' : 'Billet remis en « nom au stylo » ✓', 'ok');
          loadCodeDetail(id, code, label);
          loadPresence && loadPresence().catch(() => {});
        })
      );

      box.querySelectorAll('[data-couple]').forEach((b) =>
        b.addEventListener('click', async () => {
          const r = await api('/tickets/' + encodeURIComponent(b.dataset.couple) + '/couple', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isCouple: b.dataset.makecouple === '1' }),
          });
          const d = await r.json();
          if (!r.ok) return flash(d.error || 'Erreur', 'err');
          flash('Billet mis à jour ✓', 'ok');
          loadCodeDetail(id, code, label);
          loadCodes();
          loadStats();
          loadTables();
        })
      );
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (_e) {}
  }

  // Démarrage : déjà connecté ?
  fetch('/api/admin/me')
    .then((r) => (r.ok ? showDash() : showLogin()))
    .catch(showLogin);
})();
