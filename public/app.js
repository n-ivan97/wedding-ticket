(function () {
  const $ = (id) => document.getElementById(id);
  let maxRemaining = 0;
  let eventName = 'Notre Mariage';
  let eventDate = '';
  let eventVenue = '';
  let eventTime = '';
  let watermarkUrl = '';

  const codeInput = $('code');
  const namesBox = $('names');

  function setMsg(el, text, kind) {
    el.innerHTML = text ? `<div class="msg ${kind}">${text}</div>` : '';
  }

  function addNameLine() {
    const line = document.createElement('div');
    line.className = 'name-line';
    line.innerHTML = `
      <div class="name-fields">
        <input type="text" class="n1" maxlength="80" placeholder="Prénom Nom" />
        <input type="text" class="n2" maxlength="80" placeholder="Madame (prénom nom)" style="display:none" />
      </div>
      <div class="tog-col">
        <label class="cpl-tog"><input type="checkbox" class="cpl" /> 👫 Couple</label>
        <label class="cpl-tog" title="Le nom sera laissé vide sur le billet pour être écrit au stylo"><input type="checkbox" class="blank" /> ✍️ Nom au stylo</label>
      </div>
      <button type="button" class="del small" title="Retirer">✕</button>`;
    const n1 = line.querySelector('.n1');
    const n2 = line.querySelector('.n2');
    const cpl = line.querySelector('.cpl');
    const blank = line.querySelector('.blank');
    const fields = line.querySelector('.name-fields');
    const hint = document.createElement('div');
    hint.className = 'blank-hint';
    hint.textContent = 'Nom laissé vide sur le billet (à écrire au stylo)';
    hint.style.display = 'none';
    fields.appendChild(hint);
    blank.addEventListener('change', () => {
      const on = blank.checked;
      n1.style.display = on ? 'none' : '';
      n2.style.display = on || !cpl.checked ? 'none' : '';
      hint.style.display = on ? '' : 'none';
    });
    cpl.addEventListener('change', () => {
      if (cpl.checked && weightExcluding(line) + 2 > maxRemaining) {
        cpl.checked = false;
        setMsg($('genMsg'), `Pas assez de places pour un couple (max ${maxRemaining}).`, 'err');
        return;
      }
      setMsg($('genMsg'), '', '');
      n2.style.display = cpl.checked && !blank.checked ? '' : 'none';
      n1.placeholder = cpl.checked ? 'Monsieur (prénom)' : 'Prénom Nom';
      enforceLimit();
    });
    line.querySelector('.del').addEventListener('click', () => {
      line.remove();
      enforceLimit();
    });
    namesBox.appendChild(line);
    enforceLimit();
  }

  function nameLines() {
    return Array.from(namesBox.querySelectorAll('.name-line'));
  }
  function lineWeight(line) {
    return line.querySelector('.cpl').checked ? 2 : 1;
  }
  function weightExcluding(exclude) {
    return nameLines().reduce((sum, l) => sum + (l === exclude ? 0 : lineWeight(l)), 0);
  }
  function totalWeight() {
    return nameLines().reduce((sum, l) => sum + lineWeight(l), 0);
  }

  function enforceLimit() {
    const w = totalWeight();
    $('addName').disabled = w >= maxRemaining;
    $('addName').textContent =
      w >= maxRemaining
        ? `Maximum atteint (${maxRemaining} place(s))`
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
    const entries = nameLines().map((l) => {
      const cpl = l.querySelector('.cpl').checked;
      // Nom au stylo : aucun nom ni titre (M./Mme), le billet garde le reste.
      if (l.querySelector('.blank').checked) return { name: '', isCouple: cpl, blank: true };
      const v1 = l.querySelector('.n1').value.trim();
      const v2 = l.querySelector('.n2').value.trim();
      if (cpl) {
        if (!v1 && !v2) return null;
        return { name: 'M. ' + v1 + ' & Mme ' + v2, isCouple: true };
      }
      if (!v1) return null;
      return { name: v1, isCouple: false };
    }).filter(Boolean);
    if (entries.length === 0)
      return setMsg($('genMsg'), 'Indiquez au moins un nom.', 'err');
    const code = codeInput.value.trim();
    $('genBtn').disabled = true;
    setMsg($('genMsg'), 'Génération…', 'info');
    try {
      const r = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, entries }),
      });
      const data = await r.json();
      if (!r.ok) {
        setMsg($('genMsg'), data.error || 'Échec de la génération.', 'err');
        if (typeof data.remaining === 'number') maxRemaining = data.remaining;
        return;
      }
      const list = $('ticketList');
      list.innerHTML = '';
      data.tickets.forEach((t) => {
        const wrap = document.createElement('div');
        wrap.className = 'ticket-wrap';
        wrap.appendChild(
          renderTicket({
            token: t.token,
            guestName: t.guest_name,
            seq: t.seq,
            isCouple: t.is_couple,
            eventName,
            eventDate,
            eventVenue,
            eventTime,
            watermarkUrl,
            codeLabel: data.label,
            tableName: data.tableName,
            checkedIn: false,
          })
        );
        const bar = document.createElement('div');
        bar.className = 'dl-bar no-print';
        bar.innerHTML =
          `<a class="btn gold small" href="/api/ticket/${encodeURIComponent(t.token)}/pdf">⤓ Télécharger le PDF</a>` +
          `<a class="btn ghost small" href="/t/${encodeURIComponent(t.token)}" target="_blank">Voir / imprimer</a>`;
        wrap.appendChild(bar);
        list.appendChild(wrap);
      });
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
    eventVenue = d.eventVenue || '';
    eventTime = d.eventTime || '';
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

  // Détecte une icône adaptée à chaque cadeau (par mots-clés).
  function normalizeStr(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  function detectGiftIcon(text) {
    const t = normalizeStr(text);
    const map = [
      [/(bague|alliance|bijou|collier|boucle|diamant|joaillerie)/, '💍'],
      [/(montre|horloge|smartwatch|apple watch)/, '⌚'],
      [/(champagne|vin|cave|alcool|whisky|bouteille|spiritueux)/, '🍷'],
      [/(enceinte|jbl|casque|ecouteur|audio|hifi|bluetooth|\bson\b)/, '🔊'],
      [/(lune de miel|voyage|week-?end|sejour|\bvol\b|avion|rome|paris|venise|croisiere)/, '✈️'],
      [/(hotel|nuitee|\bnuit\b)/, '🏨'],
      [/(spa|massage|bien-?etre|hammam|sauna)/, '💆'],
      [/(decathlon|sport|fitness|\bgym\b|running|musculation)/, '🏅'],
      [/(velo|bicyclette)/, '🚲'],
      [/(\bski\b|montagne)/, '⛷️'],
      [/(plage|\bmer\b|bateau|voilier|paddle)/, '⛵'],
      [/(table|vaisselle|service|assiette|couvert|verre)/, '🍽️'],
      [/(robot|patissier|mixeur|cookeo|thermomix|casserole|poele|cuisine)/, '🍳'],
      [/(barbecue|\bbbq\b|plancha)/, '🍖'],
      [/(nespresso|cafetiere|cafe|expresso)/, '☕'],
      [/(parfum|cologne)/, '🌸'],
      [/(maquillage|cosmetique|beaute|creme|\bsoin\b)/, '💄'],
      [/(appareil photo|polaroid|camera|\bphoto\b|objectif)/, '📷'],
      [/(televiseur|television|\btele\b|ecran|moniteur|\btv\b)/, '📺'],
      [/(refrigerateur|frigo|congelateur|lave-linge|lave-vaisselle|electromenager)/, '🧊'],
      [/(meuble|armoire|commode|etagere|buffet|canape|fauteuil)/, '🪑'],
      [/(verrerie|carafe|\bverre\b|flute)/, '🥂'],
      [/(diner|\brepas\b|gastronomi|restaurant|brunch)/, '🍽️'],
      [/(ustensile|batterie de cuisine)/, '🍳'],
      [/(ordinateur|laptop|macbook|\bpc\b|tablette|ipad)/, '💻'],
      [/(telephone|smartphone|iphone|portable)/, '📱'],
      [/(console|playstation|xbox|nintendo|switch|manette|jeu video)/, '🎮'],
      [/(livre|bouquin|roman|\bbd\b)/, '📚'],
      [/(bouquet|fleur|rose)/, '💐'],
      [/(plante|jardin|jardinage)/, '🪴'],
      [/(bougie|\bdeco\b|decoration|cadre|\bvase\b|tableau)/, '🕯️'],
      [/(\bdrap\b|serviette|couette|oreiller|literie|linge)/, '🛏️'],
      [/(valise|bagage|trolley)/, '🧳'],
      [/(\bsac\b|maroquinerie|portefeuille|pochette)/, '👜'],
      [/(chaussure|basket|sneaker|escarpin)/, '👟'],
      [/(\brobe\b|costume|vetement|manteau|habit)/, '👗'],
      [/(guitare|piano|musique|instrument|vinyle)/, '🎸'],
      [/(voiture|\bauto\b|scooter)/, '🚗'],
      [/(outil|bricolage|perceuse|visseuse)/, '🛠️'],
      [/(chocolat|gourmandise|patisserie|gateau|confiserie)/, '🍫'],
      [/(\bbon\b|carte cadeau|cheque|enveloppe|argent|cash|cagnotte|contribution|participation|\bdon\b)/, '💶'],
      [/(\bthe\b|theiere|infusion)/, '🍵'],
    ];
    for (const [re, ic] of map) if (re.test(t)) return ic;
    return '🎁';
  }

  // Construit les deux bandeaux défilants (marié / mariée) à partir des réglages.
  function buildWishbar(ev) {
    const bar = $('wishbar');
    if (!bar || bar.dataset.built) return;
    const wl = ev && ev.wishlist;
    if (!wl) return;

    const segOf = (items) => {
      const gifts = items
        .map(
          (it) =>
            `<span class="gift"><span class="ic">${detectGiftIcon(it)}</span>${escapeHtml(it)}</span>`
        )
        .join('');
      return `<span class="seg">${gifts}</span>`;
    };
    const rowOf = (cls, dir, personIcon, data) => {
      if (!data || !data.items || !data.items.length) return '';
      const len = (data.message || '').length + data.items.join(' ').length;
      const dur = Math.max(24, Math.round(len * 0.45));
      const track = segOf(data.items).repeat(2);
      return `<div class="wishrow ${cls}">
        <div class="lead"><span class="ic">${personIcon}</span><span>${escapeHtml(data.message)}</span></div>
        <div class="wishviewport">
          <div class="wishtrack ${dir}" style="--wl-dur:${dur}s">${track}</div>
        </div>
      </div>`;
    };

    const groom = rowOf('groom', 'right', '🤵', wl.groom);
    const bride = rowOf('bride', 'left', '👰', wl.bride);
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
