(function () {
  const $ = (id) => document.getElementById(id);
  let maxRemaining = 0;
  let eventName = 'Notre Mariage';
  let eventDate = '';
  let watermarkUrl = '';

  const codeInput = $('code');
  const namesBox = $('names');

  function setMsg(el, text, kind) {
    el.innerHTML = text ? `<div class="msg ${kind}">${text}</div>` : '';
  }

  function addNameLine(value = '') {
    const line = document.createElement('div');
    line.className = 'name-line';
    line.innerHTML = `
      <input type="text" maxlength="80" placeholder="Prénom Nom" value="${value.replace(/"/g, '&quot;')}" />
      <button type="button" class="del small" title="Retirer">✕</button>`;
    line.querySelector('.del').addEventListener('click', () => {
      line.remove();
      enforceLimit();
    });
    namesBox.appendChild(line);
    enforceLimit();
  }

  function nameInputs() {
    return Array.from(namesBox.querySelectorAll('input'));
  }

  function enforceLimit() {
    const count = nameInputs().length;
    $('addName').disabled = count >= maxRemaining;
    $('addName').textContent =
      count >= maxRemaining
        ? `Maximum atteint (${maxRemaining})`
        : '+ Ajouter un nom';
  }

  // Formatage auto du code (XXXX-XXXX)
  codeInput.addEventListener('input', () => {
    let v = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (v.length > 4) v = v.slice(0, 4) + '-' + v.slice(4, 8);
    codeInput.value = v;
  });

  $('verifyBtn').addEventListener('click', verifyCode);
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') verifyCode();
  });

  async function verifyCode() {
    const code = codeInput.value.trim();
    if (!code) return setMsg($('codeMsg'), 'Entrez votre code.', 'err');
    $('verifyBtn').disabled = true;
    setMsg($('codeMsg'), 'Vérification…', 'info');
    try {
      const r = await fetch('/api/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await r.json();
      if (!r.ok || !data.valid) {
        setMsg($('codeMsg'), data.reason || data.error || 'Code invalide.', 'err');
        return;
      }
      maxRemaining = data.remaining;
      showWishbar();
      setMsg($('codeMsg'), '', '');
      $('codeInfo').innerHTML =
        `Code valide ✓ — vous pouvez générer <b>${data.remaining}</b> billet(s)` +
        (data.label ? ` (${escapeHtml(data.label)})` : '') +
        (data.expiresAt ? `.<br/>Valable jusqu'au ${new Date(data.expiresAt).toLocaleString('fr-FR')}.` : '.');
      namesBox.innerHTML = '';
      addNameLine();
      $('stepCode').classList.add('hidden');
      $('stepNames').classList.remove('hidden');
    } catch (_e) {
      setMsg($('codeMsg'), 'Erreur réseau. Réessayez.', 'err');
    } finally {
      $('verifyBtn').disabled = false;
    }
  }

  $('addName').addEventListener('click', () => addNameLine());
  $('backBtn').addEventListener('click', () => {
    $('stepNames').classList.add('hidden');
    $('stepCode').classList.remove('hidden');
  });
  $('restart').addEventListener('click', () => location.reload());
  $('printAll').addEventListener('click', () => window.print());

  $('genBtn').addEventListener('click', generate);

  async function generate() {
    const names = nameInputs().map((i) => i.value.trim()).filter(Boolean);
    if (names.length === 0)
      return setMsg($('genMsg'), 'Indiquez au moins un nom.', 'err');
    const code = codeInput.value.trim();
    $('genBtn').disabled = true;
    setMsg($('genMsg'), 'Génération…', 'info');
    try {
      const r = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, names }),
      });
      const data = await r.json();
      if (!r.ok) {
        setMsg($('genMsg'), data.error || 'Échec de la génération.', 'err');
        if (typeof data.remaining === 'number') maxRemaining = data.remaining;
        return;
      }
      const list = $('ticketList');
      list.innerHTML = '';
      data.tickets.forEach((t) =>
        list.appendChild(
          renderTicket({
            token: t.token,
            guestName: t.guest_name,
            seq: t.seq,
            eventName,
            eventDate,
            watermarkUrl,
            codeLabel: data.label,
            checkedIn: false,
          })
        )
      );
      $('stepNames').classList.add('hidden');
      $('stepTickets').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (_e) {
      setMsg($('genMsg'), 'Erreur réseau. Réessayez.', 'err');
    } finally {
      $('genBtn').disabled = false;
    }
  }

  // En-tête : infos de l'événement (chargées par theme.js).
  (window.eventReady || Promise.resolve({})).then((d) => {
    if (!d) return;
    eventName = d.eventName || eventName;
    eventDate = d.eventDate || '';
    watermarkUrl = d.watermarkUrl || '';
    $('eventName').textContent = eventName;
    $('eventDate').textContent = eventDate;
    document.title = 'Billets — ' + eventName;
    const mono = $('monogram');
    const ii = window.coupleInitials ? window.coupleInitials(eventName) : [];
    if (mono && ii.length) {
      mono.textContent = ii.join(' & ');
      mono.style.display = 'flex';
    }
    buildWishbar(d);
  });

  // Construit les deux bandeaux défilants (marié / mariée) à partir des réglages.
  function buildWishbar(ev) {
    const bar = $('wishbar');
    if (!bar || bar.dataset.built) return;
    const wl = ev && ev.wishlist;
    if (!wl) return;

    const segOf = (msg, items) => {
      const list = items && items.length ? items.join(' · ') : '';
      const inner = list
        ? `<b>${escapeHtml(msg)}</b> — ${escapeHtml(list)}`
        : `<b>${escapeHtml(msg)}</b>`;
      return `<span class="seg">${inner}</span>`;
    };
    const rowOf = (cls, dir, label, data) => {
      if (!data || !data.items || !data.items.length) return '';
      const len = (data.message || '').length + data.items.join(' · ').length;
      const dur = Math.max(22, Math.round(len * 0.32));
      const track = segOf(data.message, data.items).repeat(2);
      return `<div class="wishrow ${cls}">
        <div class="lead">${label}</div>
        <div class="wishviewport">
          <div class="wishtrack ${dir}" style="--wl-dur:${dur}s">${track}</div>
        </div>
      </div>`;
    };

    const groom = rowOf('groom', 'right', '🤵 Marié', wl.groom);
    const bride = rowOf('bride', 'left', '👰 Mariée', wl.bride);
    if (!groom && !bride) return;
    bar.innerHTML = groom + bride;
    bar.dataset.built = '1';
  }

  function showWishbar() {
    const bar = $('wishbar');
    if (bar && bar.dataset.built) {
      bar.style.display = 'block';
      document.body.classList.add('has-wishbar');
    }
  }
})();
