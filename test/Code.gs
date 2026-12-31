/**
 * Sonicod Scan Guard → Google Sheet  (script v2.2.0)
 *
 * 2.2.2 : onglet « À rescanner » : chaque colis refusé pendant un blocage (ou scanné dans « Recherche »), avec sa date,
 *    et « Rescanné le » quand il est scanné à nouveau.
 * 2.2.1 : un colis « Erreur livreur » scanné juste sur un autre PC débloque aussi le PC où il était (« faits »).
 * 2.2.0 : l’application Android « Scan Guard » du superviseur (clé superviseur) : bons ouverts (Fermer, Expédier),
 *    pages bloquées « Erreur livreur » (Débloquer), historique du jour, Réglages de tous les PC (avec le son
 *    « Erreur livreur » et les pages sans blocage). « Débloquer » (application ou case du Sheet) sonne le PC : la page
 *    s’ouvre en quelques secondes (Scan Guard 1.8.9.4).
 * 1.9.9 : l’application téléphone (Android, iPhone) : l’URL de l’application Web + « ?app=1 » montre les bons
 *    ouverts de tous les PC et les erreurs du jour, avec la clé superviseur. À ajouter sur l’écran d’accueil.
 * 1.9.8 : « Expédier Tout Colis » / « Fermer » (panneau du superviseur, cases du Sheet, fermeture automatique,
 *    « Expédier tous les bons ») arrivent au PC de l’agent en quelques secondes, même fenêtre réduite : le Sheet
 *    « sonne » ce PC (cache d’Apps Script, sans lire la feuille, sans file d’attente) et Scan Guard (v1.7.9.3) écoute
 *    la sonnette toutes les 3 s tant que ce PC a des bons ouverts. Le Sheet reste le juge (les cases, l’historique).
 * 1.9.7 : à l’heure de la fermeture automatique, chaque bon part tout de suite, même si l’agent scanne encore
 *    (avant : il attendait 10 min sans scan). Ce que l’agent scanne après reste ouvert jusqu’à la prochaine fermeture.
 * 1.9.6 : beaucoup de fenêtres Sonicod ouvertes sur chaque PC (une par livreur) = beaucoup plus de messages pour le
 *    Sheet. Chaque message lit moins la feuille (les titres et les lignes une seule fois), et ce qu’il écrit est
 *    enregistré avant que le message suivant lise : deux bons envoyés en même temps ne prennent plus la même ligne.
 *
 * 1. « Historique » : reçoit l’historique envoyé par l’extension de chaque PC (erreurs, Doubles, Fermer, bons expédiés…).
 *    Colonne K « Impressions » : combien de fois le ticket du colis a été imprimé (nb_print de Sonicod).
 * 2. « Bons ouverts » : chaque PC y montre ses bons en cours, même vides (livreur, colis, erreurs pas fermées).
 *    Cochez « Fermer les erreurs » : le PC ferme ces erreurs tout seul (comme « Fermer »), le scan se débloque.
 *    Cochez « Expédier Tout Colis » : le PC du dri appuie sur le bouton tout seul (dans quelques secondes).
 *    Si une erreur n’est pas fermée, il attend qu’elle le soit (« Fermer » sur le PC, ou « Fermer les erreurs » ici).
 * 3. Le PC du superviseur voit aussi ces bons dans Scan Guard (Paramètres › « Bons ouverts · tous les PC »), avec
 *    « Fermer » sur chaque erreur et « Expédier Tout Colis » : il faut la clé superviseur (onglet Installation, B16,
 *    plage nommée CLE_SUPERVISEUR), à coller seulement sur ce PC-là.
 * 4. Fermeture automatique : à l’heure écrite dans Installation (B19, ex. 22:00 ou 13:00, 22:00), chaque bon encore
 *    ouvert part tout seul (« Expédier Tout Colis »), même si l’agent scanne encore. Un bon ouvert après l’heure
 *    n’est pas touché. B20 dit quoi faire d’un bon qui a des erreurs pas fermées.
 * 5. « Réglages » : les règles de tous les PC (erreurs avant blocage, comptage, sons…), changées depuis Scan Guard
 *    (PC du superviseur) ou dans cet onglet. Chaque PC les prend dans la minute et ne peut plus les changer lui-même.
 *
 * Après avoir collé ce code (Enregistrer) :
 *   Déployer › Gérer les déploiements › ✏️ (Modifier) › Version : « Nouvelle version » › Déployer.
 *   L’URL /exec ne change pas : rien à refaire sur les PC.
 *
 * @OnlyCurrentDoc
 */

var SCRIPT = '2.4.4';
var ONGLET = 'Historique';
var COLONNE_ID = 10; // colonne J
var COLONNE_IMPR = 11; // colonne K « Impressions »
var TYPES = {
  error: 'Erreur', double: 'Double', repeat: 'Rescanné', close: 'Fermée', block: 'Blocage', unlock: 'Déblocage',
  blocked_scan: 'Scan refusé', reset: 'Remise à 0', auto_reset: 'Remise à 0 auto', settings: 'Paramètres',
  pin: 'Code', test: 'Test', bon: 'Bon', bon_refuse: 'Expédier refusé', warn: 'Alerte', rescan_ok: 'Rescanné ✓', mika_bad: 'Mika ghalta ⛔'
};
var RESC = 'À rescanner';
var RESC_TITRES = ['Date', 'Tracking', 'Pourquoi', 'Livreur / page', 'Poste', 'Rescanné le', 'ID'];

var BONS = 'Bons ouverts';
var BON_ENTETE = 5;        // ligne des titres
var BON_L1 = 6;            // première ligne d’un bon
// Les colonnes sont trouvées par leur titre (ligne 5) : une feuille faite avant « Fermer les erreurs » (8 colonnes)
// marche toujours, et elle reçoit les nouvelles colonnes au premier bon envoyé par un PC.
var BON_TITRES = ['Poste', 'Livreur', 'Colis', 'Vu à', 'Fermer les erreurs', 'Expédier Tout Colis', 'État', 'PC', 'Onglet', 'Erreurs', 'À fermer', 'Auto'];
var BON_CLES = {
  'Poste': 'poste', 'Livreur': 'livreur', 'Colis': 'colis', 'Vu à': 'vu', 'Fermer les erreurs': 'fermer',
  'Expédier Tout Colis': 'exp', 'État': 'etat', 'PC': 'pc', 'Onglet': 'onglet', 'Erreurs': 'erreurs', 'À fermer': 'afermer',
  'Auto': 'auto'
};
var BON_TITRE = 'Bons ouverts : cochez « Fermer les erreurs » ou « Expédier Tout Colis » et le PC du dri le fait tout seul';
var BON_VIDE = 'Aucun bon ouvert pour le moment.';
var BON_MUET_S = 90;       // pas de nouvelles du PC depuis 90 s : « ⏸ »
var BON_PERIME_MIN = 10;   // pas de nouvelles depuis 10 min : la ligne part
var BON_FAIT_MIN = 5;      // « ✅ Expédié » / « ❌ » restent 5 min
var BON_NOTE_S = 120;      // « ✅ 2 erreurs fermées d’ici » reste 2 min dans l’État

// Fermeture automatique (Installation : B19 les heures, B20 quoi faire d’un bon qui a des erreurs ; plage AUTO_FERMETURE)
var AUTO_CALME_MIN = 0;    // 0 : à l’heure, le bon part même si l’agent scanne encore (10 : il attend 10 min sans scan)
var AUTO_JOUR_MIN = 300;   // la journée commence à 5 h (une heure avant 5 h, ex. 01:00, est la nuit de cette journée)
var AUTO_TITRE = 'Fermeture automatique des bons';
var AUTO_ERR = { fermer: 'Fermer les erreurs puis expédier', laisser: 'Laisser ces bons ouverts', attendre: 'Attendre « Fermer »' };

// « Réglages » : les règles de tous les PC (B4:B11), la version (B13), et chaque PC (ligne 16 et après)
var REG = 'Réglages';
var REG_L1 = 4;
var REG_PC_NOTE_MIN = 10; // « Vu à » d’un PC réécrit au plus toutes les 10 min (sauf s’il change de version)
var REG_CHAMPS = [
  ['threshold', 'Erreurs avant blocage'],
  ['mode', 'Comptage (Total ou Consécutives)'],
  ['sound', 'Sons forts (bips, sirène)'],
  ['voice', 'Message vocal en français'],
  ['reminder', 'Rappel sonore toutes les 20 s pendant le blocage'],
  ['countServerErrors', 'Compter aussi les erreurs serveur / réseau'],
  ['keywords', 'Mots qui signalent une erreur (un par ligne)'],
  ['pages', 'Pages surveillées (un morceau d’adresse par ligne ; vide = toutes les pages Sonicod)'],
  ['regions', 'Villes de chaque page « Erreur livreur » (une ligne par page : RABAT = Rabat, Kénitra, Temara ; vide = chaque PC garde les siennes)'],
  ['misSound', 'Son « Erreur livreur » (critique, pro, annonce, alarme, sirene, urgence, klaxon, cloche, bips, erreur ; vide = chaque PC garde le sien)'],
  ['noMisPages', 'Pages sans blocage « Erreur livreur » (une par ligne ; vide = aucune)'],
  ['mika', 'Scanner le code de la mika en entrant dans une fenêtre de scan'],
  ['blockSound', 'Son du blocage — 3 erreurs (sirene, pinpon, yelp, whoop, klaxonfort, bipsforts, tuut, bip3, klaxon, alarme, sonnerie, toot, toot2, gong, carillon, buzzer ; vide = chaque PC garde le sien)'],
  ['voixPages', 'Voix des fenêtres (code OUVRIR) — une par ligne : « Ibex Sud = Sahra » ; vide = le nom de la ville']
];
// La version et le tableau des PC viennent après les règles (un onglet fait avant 2.2.0 reçoit 2 lignes : regMigre_).
var REG_VER = REG_L1 + REG_CHAMPS.length;
var REG_PC_TITRE = REG_VER + 2;
var REG_PC_L1 = REG_VER + 3;
var REG_VER_TXT = 'Version (ne pas toucher)';
var SONS_BLOCK = ['sirene', 'toot', 'toot2', 'gong', 'carillon', 'buzzer', 'tuut', 'bip3', 'klaxon', 'alarme', 'sonnerie', 'pinpon', 'yelp', 'whoop', 'klaxonfort', 'bipsforts'];
var SONS_MIS = ['annonce', 'pro', 'critique', 'alarme', 'sirene', 'urgence', 'klaxon', 'cloche', 'bips', 'erreur'];
var BON_VIEUX_PC = '⚠️ Ce PC a une ancienne version de Scan Guard : « Fermer les erreurs » ne marche pas d’ici (il faut la v1.7.8.5).';

/** L’extension envoie ici les nouvelles lignes d’historique, et l’état du bon de chaque onglet Sonicod (POST). */
function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  COLS_MEMO_ = null;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    // La sonnette (toutes les 3 s par PC) : sans verrou, sans lire la feuille.
    if (body.action === 'cmd') return reponse_(sonnette_(ss, body));
    if ((body.action === 'impr' || body.action === 'imprGet') && !cleOk_(ss, body)) return reponse_({ ok: false, error: 'Clé secrète incorrecte' });
    if (body.action === 'impr') return reponse_(imprLog_(ss, body)); // v2.2.9 : étiquettes imprimées
    if (body.action === 'imprGet') return reponse_(impressionsLire_(ss, body)); // v2.2.9 : l’historique de tous les PC
    // 2.3.0 : le PC du bureau (compte manager) fait les changements de livreur demandés par l’application (sans verrou)
    if (body.action === 'livPoll' || body.action === 'livFait' || body.action === 'livData') return reponse_(livBureau_(ss, body));
    sansRescanner_(ss);
    var cle = ss.getRangeByName('CLE_SECRETE');
    var attendue = cle ? String(cle.getValue()).trim() : '';
    if (attendue && String(body.key || '').trim() !== attendue) {
      return reponse_({ ok: false, error: 'Clé secrète incorrecte' });
    }

    if (body.action === 'bon') {
      lock.waitLock(20000);
      locked = true;
      return reponse_(bon_(ss, body));
    }

    // Pages bloquées par une « Erreur livreur » : chaque PC les écrit ici, le superviseur coche « Débloquer ».
    if (body.action === 'blocages') {
      lock.waitLock(20000);
      locked = true;
      return reponse_(blocages_(ss, body));
    }

    // Chaque PC demande les règles communes (onglet « Réglages ») une fois par minute.
    if (body.action === 'bonListe') { lock.waitLock(20000); locked = true; return reponse_(bonListeAjout_(ss, body)); } // 2.3.0 : les colis d’un bon expédié
    if (body.action === 'listes') { lock.waitLock(20000); locked = true; return reponse_(listesSet_(body)); } // 2.2.9 (clé vérifiée)
    if (body.action === 'reglages') {
      lock.waitLock(20000);
      locked = true;
      return reponse_(reglagesPc_(ss, body));
    }

    // L’application Android du superviseur (2.2.0) : il faut aussi la clé superviseur.
    if (body.action === 'app') {
      var refusApp = superviseur_(ss, body, attendue);
      if (refusApp) return reponse_(refusApp);
      lock.waitLock(20000);
      locked = true;
      return reponse_(appAction_(ss, body.act || {}));
    }

    // Le panneau « Bons ouverts · tous les PC » de Scan Guard (PC du superviseur) : il faut aussi la clé superviseur.
    if (body.action === 'superBons' || body.action === 'superAction') {
      var refus = superviseur_(ss, body, attendue);
      if (refus) return reponse_(refus);
      lock.waitLock(20000);
      locked = true;
      return reponse_(body.action === 'superBons' ? superBons_(ss) : superAction_(ss, body.act || {}));
    }

    var events = Array.isArray(body.events) ? body.events.slice(0, 500) : [];
    if (!events.length) return reponse_({ ok: true, added: 0 });

    lock.waitLock(20000);
    locked = true;
    var sh = ss.getSheetByName(ONGLET);
    if (!sh) return reponse_({ ok: false, error: 'Onglet « ' + ONGLET + ' » introuvable' });
    colonneImpressions_(sh);

    // Une ligne déjà reçue (même ID) n’est jamais ajoutée deux fois.
    var connus = {};
    var last = sh.getLastRow();
    if (last > 1) {
      var n = Math.min(5000, last - 1);
      var ids = sh.getRange(last - n + 1, COLONNE_ID, n, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (ids[i][0]) connus[String(ids[i][0])] = true;
    }

    var poste = texte_(body.poste, 80) || 'Poste sans nom';
    var lignes = [];
    for (var j = 0; j < events.length; j++) {
      var ev = events[j] || {};
      var id = texte_(ev.id, 60);
      if (id && connus[id]) continue;
      if (id) connus[id] = true;
      lignes.push([
        new Date(Number(ev.t) || Date.now()),
        type_(ev),
        texte_(ev.code, 40),
        texte_(ev.msg, 300),
        texte_(ev.livreur, 80),
        texte_(ev.page, 80),
        texte_(ev.city, 60),
        poste,
        texte_(ev.url, 300),
        id,
        impressions_(ev.nb_print)
      ]);
    }
    if (lignes.length) sh.getRange(sh.getLastRow() + 1, 1, lignes.length, lignes[0].length).setValues(lignes);
    try { historiqueNettoyer_(sh); } catch (e) { /* le nettoyage ne bloque jamais l’envoi */ }
    // 2.2.7 : plus d’onglet « À rescanner » (les colis refusés sont déjà dans l’Historique, « Scan refusé »)
    try { rsPartage_(lignes); } catch (e) { /* jamais bloquant */ }
    return reponse_({ ok: true, added: lignes.length, skipped: events.length - lignes.length });
  } catch (err) {
    return reponse_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    if (locked) {
      // Ce qui vient d’être écrit est enregistré avant de laisser passer le message suivant (sinon il peut lire la
      // feuille d’avant : deux nouveaux bons sur la même ligne, une ligne effacée deux fois…).
      try { SpreadsheetApp.flush(); } catch (x) { /* rien */ }
      try { lock.releaseLock(); } catch (x) { /* déjà libéré */ }
    }
  }
}

/** 2.2.7 : l’onglet « À rescanner » n’est plus utilisé (les colis refusés sont dans l’Historique) : supprimé une fois. */
function sansRescanner_(ss) {
  try {
    var p = PropertiesService.getScriptProperties();
    if (p.getProperty('sansRescanner') === '1') return;
    var sh = ss.getSheetByName(RESC);
    if (sh && ss.getSheets().length > 1) ss.deleteSheet(sh);
    p.setProperty('sansRescanner', '1');
  } catch (e) { /* on réessaiera */ }
}

/** Onglet « À rescanner » (2.2.2) : une ligne par colis refusé (« Scan refusé »), « Rescanné le » rempli quand il revient. */
function aRescanner_(ss, lignes, events, poste) {
  var nouveaux = [];
  var faits = [];
  var ids = {};
  for (var i = 0; i < lignes.length; i++) ids[lignes[i][9]] = lignes[i];
  for (var j = 0; j < lignes.length; j++) {
    var l = lignes[j];
    if (l[1] === TYPES.blocked_scan && l[2]) nouveaux.push([l[0], l[2], String(l[3] || '').replace(/^Scan refusé\s*:?\s*/, ''), l[4] || l[5] || '', poste, '', l[9]]);
    if (l[1] === TYPES.rescan_ok && l[2]) faits.push(l);
  }
  if (!nouveaux.length && !faits.length) return;
  var sh = ss.getSheetByName(RESC);
  if (!sh) {
    sh = ss.insertSheet(RESC);
    sh.getRange(1, 1, 1, RESC_TITRES.length).setValues([RESC_TITRES]).setFontWeight('bold').setBackground('#ffe0b2');
    sh.setFrozenRows(1);
    sh.setColumnWidth(3, 380);
    sh.getRange(2, 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
    sh.getRange(2, 6, sh.getMaxRows() - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
  if (nouveaux.length) sh.getRange(sh.getLastRow() + 1, 1, nouveaux.length, RESC_TITRES.length).setValues(nouveaux);
  if (!faits.length) return;
  var last = sh.getLastRow();
  if (last < 2) return;
  var n = Math.min(3000, last - 1);
  var v = sh.getRange(last - n + 1, 2, n, 5).getValues(); // Tracking … Rescanné le
  for (var f = 0; f < faits.length; f++) {
    for (var r = v.length - 1; r >= 0; r--) {
      if (String(v[r][0]) !== String(faits[f][2]) || v[r][4]) continue;
      sh.getRange(last - n + 1 + r, 6).setValue(faits[f][0]);
      v[r][4] = faits[f][0];
      break;
    }
  }
}

/** Ouvrir l’URL /exec dans le navigateur affiche ceci : le déploiement fonctionne. */
function doGet(e) {
  if (e && e.parameter && (e.parameter.app || e.parameter.application)) return appPage_();
  if (e && e.parameter && e.parameter.gone) return extensionSupprimee_(e.parameter);
  return reponse_({ ok: true, service: 'Sonicod Scan Guard', script: SCRIPT, feuille: SpreadsheetApp.getActiveSpreadsheet().getName() });
}

/** Chrome ouvre cette adresse quand Scan Guard est supprimé d’un PC : une ligne « Alerte » dans l’Historique.
 *  tk = preuve que l’adresse vient bien d’un PC qui a la clé secrète (la clé elle-même n’est jamais dans l’adresse). */
function extensionSupprimee_(p) {
  var page = function (ok) {
    return HtmlService.createHtmlOutput(
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:60px auto;padding:28px;border-radius:18px;' +
      'background:#b0001e;color:#fff;text-align:center"><div style="font-size:54px">⚠️</div>' +
      '<h1 style="margin:8px 0">Sonicod Scan Guard a été supprimé</h1>' +
      '<p style="font-size:18px">' + (ok ? 'Le superviseur a été prévenu (Google Sheet).' : 'Ce PC n’est plus protégé.') +
      '<br>Réinstallez l’extension avant de scanner.</p></div>').setTitle('Scan Guard supprimé');
  };
  var lock = LockService.getScriptLock();
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var cle = ss.getRangeByName('CLE_SECRETE');
    var attendue = cle ? String(cle.getValue()).trim() : '';
    var poste = texte_(p.poste, 80) || 'Poste sans nom';
    if (attendue && String(p.tk || '') !== jetonSuppression_(attendue, poste)) return page(false);
    lock.waitLock(20000);
    var sh = ss.getSheetByName(ONGLET);
    if (!sh) return page(false);
    var id = texte_('gone-' + (p.i || '') , 60);
    var last = sh.getLastRow();
    if (last > 1) { // la même suppression ouverte deux fois = une seule ligne
      var n = Math.min(300, last - 1);
      var ids = sh.getRange(last - n + 1, COLONNE_ID, n, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return page(true);
    }
    var ligne = [new Date(), TYPES.warn, '', '🚨 Extension Scan Guard SUPPRIMÉE de ce PC (version ' + texte_(p.v, 20) + ')', '', '', '', poste, '', id];
    while (ligne.length < sh.getLastColumn() && ligne.length < COLONNE_IMPR) ligne.push('');
    sh.getRange(sh.getLastRow() + 1, 1, 1, ligne.length).setValues([ligne]);
    SpreadsheetApp.flush();
    return page(true);
  } catch (err) {
    return page(false);
  } finally {
    try { lock.releaseLock(); } catch (x) { /* rien */ }
  }
}
function jetonSuppression_(cle, poste) {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cle + '|gone|' + poste, Utilities.Charset.UTF_8);
  var h = '';
  for (var i = 0; i < b.length; i++) h += ('0' + ((b[i] + 256) % 256).toString(16)).slice(-2);
  return h.slice(0, 24);
}

/** À lancer depuis l’éditeur (bouton Exécuter) pour vérifier : ajoute une ligne « Test ». */
function testerAjout() {
  var cle = SpreadsheetApp.getActiveSpreadsheet().getRangeByName('CLE_SECRETE');
  var r = doPost({ postData: { contents: JSON.stringify({
    key: cle ? String(cle.getValue()).trim() : '',
    poste: 'Éditeur Apps Script',
    events: [{ id: 'test-' + Date.now(), t: Date.now(), type: 'test', msg: 'Test depuis l’éditeur Apps Script' }]
  }) } });
  Logger.log(r.getContent());
}

// ---------------------------------------------------------------- « Bons ouverts »

/** Un onglet Sonicod donne l’état de son bon ; la réponse dit si « Expédier Tout Colis » est coché pour lui, et
 *  quelles erreurs fermer si « Fermer les erreurs » est coché. */
function bon_(ss, body) {
  var b = body.bon || {};
  var pc = id_(b.pc);
  var onglet = id_(b.tab);
  if (!pc || !onglet) return { ok: false, error: 'Bon sans PC ou sans onglet' };
  var sh = ongletBons_(ss, true);
  var c = colsBons_(sh);
  var tz = ss.getSpreadsheetTimeZone();
  var now = new Date();
  var lignes = nettoyerBons_(sh, now, tz, c); // les lignes, lues une fois
  var l = trouverDans_(lignes, pc, onglet, c);
  // Fermeture automatique : ce que ce bon dit maintenant (l’agent scanne-t-il encore ?), puis les bons dont l’heure
  // est passée reçoivent « Expédier Tout Colis » (et « Fermer les erreurs » si B20 le dit).
  var cfg = c.auto ? autoConfig_(ss) : null;
  var slot = cfg ? slotActuel_(cfg, now, tz) : null;
  if (l && c.auto && !b.done && b.ouvert !== false) activite_(sh, l, c, b, now);
  if (slot && autoBons_(sh, c, cfg, slot, now, false, null, lignes)) l = trouverBon_(sh, pc, onglet, c);
  var auto = l && c.auto ? jsonOu_(v_(l, c, 'auto')) : null;
  var coche = !!(l && v_(l, c, 'exp') === true);
  var cocheF = !!(l && c.fermer && v_(l, c, 'fermer') === true);
  var colis = b.colis === null || b.colis === undefined || b.colis === '' ? null : Math.max(0, Number(b.colis) || 0);
  var n = Math.max(0, Number(b.erreurs) || 0);
  var peut = b.peutFermer === true; // ce PC sait fermer ses erreurs quand le Sheet le demande (v1.7.8.5+)
  var vide = b.vide === true;       // bon ouvert mais vide : rien de scanné (v1.7.8.7+)
  var ouvertes = peut ? listeErreurs_(b.ouvertes) : [];
  // Une case cochée pendant que le PC ne répondait plus (veille, coupure) ne doit rien faire plus tard.
  var muet = !!l && age_(v_(l, c, 'vu'), now) > BON_MUET_S;
  var perime = !b.done && coche && muet;
  if (perime) { sh.getRange(l.row, c.exp).setValue(false); coche = false; }
  var perimeF = !b.done && !b.fermees && cocheF && muet;
  if (perimeF) { sh.getRange(l.row, c.fermer).setValue(false); if (c.afermer) sh.getRange(l.row, c.afermer).setValue(''); cocheF = false; }

  // Le PC vient d’appuyer (ou n’a pas pu) : la case se décoche, l’État le dit.
  if (b.done) {
    if (l) {
      var parAuto = parAuto_(auto, now);
      sh.getRange(l.row, c.vu).setValue(now);
      sh.getRange(l.row, c.exp).setValue(false);
      sh.getRange(l.row, c.etat).setValue(etatFait_(b.done, now, tz, parAuto));
      // expédié : le bon est vide maintenant (la page de Sonicod peut montrer l’ancien nombre un instant)
      if (b.done.ok && !b.done.unsure) colis = 0;
      if (colis !== null) sh.getRange(l.row, c.colis).setValue(colis);
      if (parAuto) { auto.r = b.done.ok ? 'ok' : 'rate'; sh.getRange(l.row, c.auto).setValue(JSON.stringify(auto)); }
    }
    return { ok: true, bons: true, bonsV: 2, expedier: false, fermer: [] };
  }

  // Le PC vient de fermer les erreurs demandées : la case se décoche, l’État le dit 2 min.
  var note = l && c.afermer ? jsonOu_(v_(l, c, 'afermer')) : null;
  if (b.fermees && l) {
    if (c.fermer) sh.getRange(l.row, c.fermer).setValue(false);
    cocheF = false;
    // reste : les erreurs encore ouvertes à ce moment-là ; une nouvelle erreur après fait partir la note.
    // (La page et le PC peuvent le dire tous les deux : un « 0 fermée » juste après ne fait pas partir la note.)
    var nf = Math.max(0, Number(b.fermees.n) || 0);
    var recente = note && note.ok && now.getTime() - Number(note.ok) < BON_NOTE_S * 1000 && Number(note.n) > 0;
    if (nf > 0 || !recente) {
      note = { ok: now.getTime(), n: nf, reste: ouvertes.map(function (x) { return x[0]; }) };
      if (c.afermer) sh.getRange(l.row, c.afermer).setValue(JSON.stringify(note));
    }
  }

  // Bon vide (expédié, ou plus rien de scanné) : sa ligne part, sauf un « ✅ » récent. Un PC qui sait fermer ses
  // erreurs d’ici garde sa ligne tant qu’il a des erreurs ouvertes (même bon vide), pour que le superviseur les voie.
  var ouvert = peut && b.ouvert === false ? false : vide || colis === null || colis > 0 || (peut && (n > 0 || !!b.bloque));
  if (!ouvert) {
    if (l && !(fait_(v_(l, c, 'etat')) && age_(v_(l, c, 'vu'), now) < BON_FAIT_MIN * 60)) supprimerBon_(sh, l.row, c);
    return { ok: true, bons: true, bonsV: 2, expedier: false, fermer: [] };
  }

  var poste = (texte_(body.poste, 60) || 'Poste sans nom') + (b.test ? ' (TEST)' : '');
  var row = l ? l.row : ligneLibre_(sh, c);
  ecrireBon_(sh, row, c, { poste: poste, livreur: texte_(b.livreur, 80) || '—', colis: colis === null ? (vide ? 0 : '?') : colis, vu: now });
  if (!l) {
    sh.getRange(row, c.vu).setNumberFormat('HH:mm:ss');
    sh.getRange(row, c.exp).insertCheckboxes(); // décochée
    if (c.fermer) sh.getRange(row, c.fermer).insertCheckboxes();
    if (c.auto) sh.getRange(row, c.auto).setValue(JSON.stringify(activiteNeuve_(b, now)));
  }
  // « Expédier Tout Colis » coché sur un bon vide : rien à expédier, la case se décoche.
  var rienA = coche && vide && n === 0 && !b.bloque;
  if (rienA) { sh.getRange(row, c.exp).setValue(false); coche = false; }
  // Les cases ne sont jamais cochées ici (seulement décochées) : le superviseur peut les cocher à tout moment.
  var fermer = [];
  var vieux = false;
  if (cocheF) {
    if (!peut) {
      vieux = true;
      sh.getRange(row, c.fermer).setValue(false);
      if (c.afermer) sh.getRange(row, c.afermer).setValue('');
    } else {
      // seulement les erreurs que le superviseur avait sous les yeux quand il a coché, et encore ouvertes sur le PC
      var demande = jsonOu_(v_(l, c, 'afermer'));
      var encore = {};
      for (var i = 0; i < ouvertes.length; i++) encore[ouvertes[i][0]] = true;
      if (demande && Array.isArray(demande.ids)) {
        for (var j = 0; j < demande.ids.length && fermer.length < 50; j++) {
          var x = id_(demande.ids[j]);
          if (x && encore[x] && fermer.indexOf(x) < 0) fermer.push(x);
        }
      }
      if (!fermer.length) { // déjà fermées sur le PC (le dri a cliqué « Fermer ») : plus rien à faire
        sh.getRange(row, c.fermer).setValue(false);
        if (c.afermer) sh.getRange(row, c.afermer).setValue('');
      }
    }
  }
  var avant = l ? String(v_(l, c, 'etat') || '') : '';
  b.dort = b.dort === true; // l’onglet Sonicod de ce bon dort (Chrome l’a mis en veille) : c’est le PC qui parle pour lui
  var etat = vieux ? BON_VIEUX_PC
    : perime ? 'Annulé : le PC ne répondait plus quand la case a été cochée. Recochez si besoin.'
      : perimeF ? 'Annulé : le PC ne répondait plus quand « Fermer les erreurs » a été cochée. Recochez si besoin.'
        : rienA ? 'Rien à expédier : ce bon est vide.'
          // bon vidé par « Expédier Tout Colis » : « ✅ Expédié … » reste jusqu’au prochain colis
          : vide && n === 0 && !b.bloque && !coche && !fermer.length && fait_(avant) ? avant
            : etatBon_(b, coche, fermer.length, peut) + noteFermees_(note, now, tz, ouvertes) + noteAuto_(auto, slot, coche);
  ecrireBon_(sh, row, c, { etat: etat, pc: pc, onglet: onglet, erreurs: peut ? JSON.stringify({ v: 1, e: ouvertes }) : '' });
  // « auto » : cette demande vient de la fermeture automatique (le PC l’écrit ainsi dans son historique)
  return { ok: true, bons: true, bonsV: 2, expedier: coche, fermer: fermer, auto: coche ? parAuto_(auto, now) : '' };
}

/** Le superviseur coche « Fermer les erreurs », « Expédier Tout Colis » (ou « Actualiser ») : l’État change tout de suite. */
function onEdit(e) {
  COLS_MEMO_ = null;
  try {
    if (!e || !e.range) return;
    var r = e.range;
    var sh = r.getSheet();
    if (sh.getName() === REG) { // une règle changée dans l’onglet : tous les PC la prennent
      if (r.getColumn() <= 2 && r.getLastColumn() >= 2 && r.getRow() <= REG_L1 + REG_CHAMPS.length - 1 && r.getLastRow() >= REG_L1) {
        if (String(sh.getRange(REG_L1, 2).getValue()) !== '') {
          sh.getRange(REG_VER, 2).setValue(versionSuivante_(sh));
          sh.getRange(2, 1).setValue('Changés dans le Sheet le ' + Utilities.formatDate(new Date(), sh.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm') + '. Chaque PC les prend dans la minute.');
        }
      }
      return;
    }
    if (sh.getName() === BLQ) { // « Débloquer » coché : le PC de cette ligne l’apprend dans les 3 s
      if (r.getColumn() === 1 && r.getLastRow() > BLQ_ENTETE) {
        for (var rb = Math.max(r.getRow(), BLQ_ENTETE + 1); rb <= r.getLastRow(); rb++) {
          if (sh.getRange(rb, 1).getValue() === true) sonner_(sh.getRange(rb, 9).getValue(), 'mis');
        }
      }
      return;
    }
    if (sh.getName() !== BONS) return;
    if (r.getRow() === 3 && r.getColumn() === 2 && r.getNumRows() === 1 && r.getNumColumns() === 1) {
      if (r.getValue() === true) {
        nettoyerBons_(sh, new Date(), sh.getParent().getSpreadsheetTimeZone());
        r.setValue(false);
      }
      return;
    }
    var c = colsBons_(sh);
    var dans = function (col) { return !!col && col >= r.getColumn() && col <= r.getLastColumn(); };
    var surE = dans(c.exp);
    var surF = dans(c.fermer);
    if ((!surE && !surF) || r.getLastRow() < BON_L1) return;
    var now = new Date();
    for (var row = Math.max(r.getRow(), BON_L1); row <= r.getLastRow(); row++) caseBon_(sh, c, row, surE, surF, now, null);
  } catch (err) { /* jamais bloquer une modification de la feuille */ }
}

/** Une case « Fermer les erreurs » / « Expédier Tout Colis » vient de changer sur cette ligne (dans la feuille, ou
 *  depuis le panneau du superviseur dans Scan Guard) : l’État le dit tout de suite, la demande attend le PC.
 *  choisis : fermer seulement ces erreurs (null : toutes les erreurs ouvertes de la ligne).
 *  Réponse : { ok, etat, error? } (ok false : rien ne part). */
function caseBon_(sh, c, row, surE, surF, now, choisis) {
  var v = sh.getRange(row, 1, 1, c.n).getValues()[0];
  if (!v[c.pc - 1] || !v[c.onglet - 1]) return { ok: false, error: 'Pas une ligne de bon' };
  var etat = String(v[c.etat - 1] || '');
  var ecrire = function (t) { sh.getRange(row, c.etat).setValue(t); etat = t; };
  var exp = v[c.exp - 1] === true;
  var fer = !!c.fermer && v[c.fermer - 1] === true;
  if ((exp || fer) && age_(v[c.vu - 1], now) > BON_MUET_S) { // ce PC ne répond plus : rien ne part
    if (exp) sh.getRange(row, c.exp).setValue(false);
    if (fer) { sh.getRange(row, c.fermer).setValue(false); if (c.afermer) sh.getRange(row, c.afermer).setValue(''); }
    ecrire('⏸ Le PC ne répond pas (page fermée ou PC éteint) : rien n’est envoyé.');
    return { ok: false, muet: true, etat: etat, error: 'Le PC de ce bon ne répond pas (page fermée ou PC éteint) : rien n’est envoyé.' };
  }
  var info = c.erreurs ? jsonOu_(v[c.erreurs - 1]) : null; // { v: 1, e: [[id, tracking], …] } : PC v1.7.8.5+
  var peut = !!(info && info.v);
  var demande = c.afermer ? jsonOu_(v[c.afermer - 1]) : null;
  var nF = fer && demande && Array.isArray(demande.ids) ? demande.ids.length : 0;
  if (surF) {
    if (fer) {
      if (!peut) {
        sh.getRange(row, c.fermer).setValue(false);
        ecrire(BON_VIEUX_PC);
        return { ok: false, vieux: true, etat: etat, error: 'Ce PC a une ancienne version de Scan Guard : « Fermer » ne marche pas d’ici (il faut la v1.7.8.5 ou plus).' };
      }
      var ids = [];
      if (Array.isArray(info.e)) {
        for (var i = 0; i < info.e.length; i++) {
          var x = id_(info.e[i] && info.e[i][0]);
          if (x && (!choisis || choisis.indexOf(x) >= 0) && ids.indexOf(x) < 0) ids.push(x);
        }
      }
      if (!ids.length) {
        sh.getRange(row, c.fermer).setValue(false);
        if (c.afermer) sh.getRange(row, c.afermer).setValue('');
        if (!exp) {
          ecrire(choisis ? 'Rien à fermer : ' + (choisis.length > 1 ? 'ces erreurs sont déjà fermées.' : 'cette erreur est déjà fermée.')
            : 'Rien à fermer : ce PC n’a plus d’erreur ouverte.');
          return { ok: true, rien: true, etat: etat };
        }
        nF = 0;
      } else {
        if (c.afermer) sh.getRange(row, c.afermer).setValue(JSON.stringify({ ids: ids, t: now.getTime() }));
        nF = ids.length;
      }
    } else if (demande && demande.ids) {
      sh.getRange(row, c.afermer).setValue('');
      nF = 0;
      if (!exp && etat.indexOf('⏳ Fermeture') === 0) { ecrire('Annulé : les erreurs restent ouvertes.'); return { ok: true, etat: etat }; }
    }
  }
  if (nF) {
    ecrire('⏳ Fermeture de ' + (nF > 1 ? nF + ' erreurs' : 'l’erreur') + ' envoyée au PC…' + (exp ? ' Le bon partira juste après.' : ''));
  } else if (exp && surE && etat.indexOf('⚪') === 0) {
    sh.getRange(row, c.exp).setValue(false);
    ecrire('Rien à expédier : ce bon est vide.');
    return { ok: true, rien: true, etat: etat };
  } else if (exp) {
    var err = erreursDe_(etat);
    ecrire(err
      ? '⏳ Attend « Fermer » : ' + err + '. Le bon partira tout seul après.' + (peut ? ' Ou cochez « Fermer les erreurs ».' : '')
      : '⏳ Envoyé au PC… il appuie dans quelques secondes.');
  } else if (surE && (etat.indexOf('⏳') === 0 || etat.indexOf('💤') === 0)) {
    ecrire('Annulé : le bon reste ouvert.');
  }
  if (nF || exp) sonner_(v[c.pc - 1], v[c.onglet - 1]); // le PC de ce bon l’apprend dans les 3 s
  return { ok: true, etat: etat };
}

// ---------------------------------------------------------------- « Blocages livreur » (2.1.0)
// Une page de scan est bloquée tant que son colis « Erreur livreur » n’est pas scanné dans sa bonne page.
// Chaque PC envoie ses pages bloquées (toutes les ~10 s tant qu’il y en a) ; une case « Débloquer » cochée ici
// ouvre la page sur le PC (le colis reste hors du sac) et la ligne part. Une ligne résolue sur le PC part aussi.
var BLQ = 'Blocages livreur';
var BLQ_ENTETE = 3;
var BLQ_TITRES = ['Débloquer', 'Poste', 'Page bloquée', 'Tracking', 'Va à', 'City', 'Depuis', 'Vu à', 'PC', 'ID'];
var BLQ_VIEUX_H = 12; // une ligne d’un PC muet depuis 12 h part

function ongletBlocages_(ss) {
  var sh = ss.getSheetByName(BLQ);
  if (sh) return sh;
  sh = ss.insertSheet(BLQ);
  sh.getRange(1, 1).setValue('Pages bloquées par une « Erreur livreur » : cochez « Débloquer » pour ouvrir la page sur le PC (seulement si le colis n’a pas de page).').setFontWeight('bold');
  sh.getRange(BLQ_ENTETE, 1, 1, BLQ_TITRES.length).setValues([BLQ_TITRES]).setFontWeight('bold').setBackground('#b0001e').setFontColor('#ffffff');
  sh.setFrozenRows(BLQ_ENTETE);
  sh.setColumnWidth(1, 90); sh.setColumnWidth(3, 170); sh.setColumnWidth(4, 130); sh.setColumnWidth(5, 170); sh.setColumnWidth(6, 150);
  sh.hideColumns(9, 2);
  return sh;
}

function blocages_(ss, body) {
  var pc = id_(body.pc);
  if (!pc) return { ok: false, error: 'PC inconnu' };
  var sh = ongletBlocages_(ss);
  var now = new Date();
  var tz = ss.getSpreadsheetTimeZone();
  var poste = texte_(body.poste, 60) || 'Poste sans nom';
  var liste = (Array.isArray(body.list) ? body.list : []).slice(0, 100);
  var voulu = {};
  for (var i = 0; i < liste.length; i++) { var x = id_(liste[i] && liste[i].id); if (x) voulu[x] = liste[i]; }
  var last = sh.getLastRow();
  var rows = last > BLQ_ENTETE ? sh.getRange(BLQ_ENTETE + 1, 1, last - BLQ_ENTETE, BLQ_TITRES.length).getValues() : [];
  var debloquer = [];
  var vus = {};
  var supprimer = [];
  // « faits » : colis bloqués ailleurs que ce PC vient de scanner juste (gardés 6 h) ; leurs PC sont sonnés
  var cache = CacheService.getScriptCache();
  var faitsMap = {};
  try { faitsMap = JSON.parse(cache.get('sgfaits') || '{}') || {}; } catch (e) { faitsMap = {}; }
  var nouveauxFaits = (Array.isArray(body.faits) ? body.faits : []).slice(0, 100).map(function (c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40); }).filter(Boolean);
  for (var nf = 0; nf < nouveauxFaits.length; nf++) faitsMap[nouveauxFaits[nf]] = now.getTime();
  for (var fk in faitsMap) if (now.getTime() - faitsMap[fk] > 6 * 3600000) delete faitsMap[fk];
  var faits = [];
  var watch = [];
  var sonnes = {};
  for (var r = 0; r < rows.length; r++) {
    var row = BLQ_ENTETE + 1 + r;
    var rpc = String(rows[r][8] || '');
    var rid = String(rows[r][9] || '');
    if (!rid) continue;
    var rcode = String(rows[r][3] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rpc !== pc) { // une ligne d’un autre PC : elle part seulement s’il ne dit plus rien depuis longtemps
      var vu = rows[r][7] instanceof Date ? rows[r][7].getTime() : 0;
      if (vu && now.getTime() - vu > BLQ_VIEUX_H * 3600000) { supprimer.push(row); continue; }
      if (rcode && watch.indexOf(rcode) < 0) watch.push(rcode);
      if (rcode && nouveauxFaits.indexOf(rcode) >= 0 && !sonnes[rpc]) { sonnes[rpc] = true; sonner_(rpc, 'mis'); }
      continue;
    }
    if (!voulu[rid]) { supprimer.push(row); continue; } // résolu sur le PC (ou débloqué)
    vus[rid] = true;
    var depuis = rows[r][6] instanceof Date ? rows[r][6].getTime() : 0;
    if (rcode && faitsMap[rcode] && faitsMap[rcode] >= depuis - 15 * 60000) faits.push(rid); // scanné juste APRÈS l’erreur (heure des PC : ±15 min)
    else if (rows[r][0] === true) debloquer.push(rid);
    sh.getRange(row, 8).setValue(now);
  }
  for (var k = supprimer.length - 1; k >= 0; k--) sh.deleteRow(supprimer[k]);
  var neuves = [];
  for (var id in voulu) {
    if (vus[id]) continue;
    var m = voulu[id];
    neuves.push([false, poste, texte_(m.livreur, 80), texte_(m.code, 40), texte_(m.target, 80), texte_(m.city, 60),
      m.t ? new Date(Number(m.t)) : now, now, pc, id]);
  }
  if (neuves.length) {
    var r0 = Math.max(sh.getLastRow(), BLQ_ENTETE) + 1;
    sh.getRange(r0, 1, neuves.length, BLQ_TITRES.length).setValues(neuves);
    sh.getRange(r0, 1, neuves.length, 1).insertCheckboxes();
    sh.getRange(r0, 7, neuves.length, 2).setNumberFormat('dd/MM HH:mm:ss');
  }
  try { cache.put('sgfaits', JSON.stringify(faitsMap), 21600); } catch (e) { /* trop gros : tant pis */ }
  return { ok: true, blocages: 1, debloquer: debloquer, faits: faits, watch: watch.slice(0, 500) };
}

// ---------------------------------------------------------------- l’application Android du superviseur (2.2.0)

/** a.quoi : 'etat' (tout ce que l’application montre), 'debloquer' (a.id), 'fermer' / 'expedier' (a.pc, a.onglet,
 *  a.ids), 'tous' (expédier tous les bons), 'reglages' (a.r, ou a.off). */
function appAction_(ss, a) {
  var now = new Date();
  var tz = ss.getSpreadsheetTimeZone();
  var q = String(a.quoi || 'etat');
  if (q === 'debloquer') return appDebloquer_(ss, a, now);
  if (q === 'livEtat' || q === 'livChanger' || q === 'livSans' || q === 'livOubli') { var rl = livApp_(a, now); rl.app = 1; return rl; } // 2.3.0
  if (q === 'bonsExp') { var be = bonsExpLire_(ss, a, now, tz); be.app = 1; return be; } // 2.3.0
  if (q === 'pcDev') { // 2.4.0 : pour UN appareil (PC ou iPhone) : mika, mis (erreur livreur), tit, rs (rappel), hist, print — true / false / null (= comme tous)
    var all = devGet_(), id = id_(a.pc);
    if (!id) return { ok: false, error: 'Appareil inconnu' };
    var d = all[id] || {};
    ['mika', 'mis', 'tit', 'rs', 'hist', 'print'].forEach(function (k) { if (a.dev && k in a.dev) { if (a.dev[k] === true || a.dev[k] === false) d[k] = a.dev[k]; else delete d[k]; } });
    if (Object.keys(d).length) all[id] = d; else delete all[id];
    var nk = devNameKey_(a.poste); // 2.4.4 : aussi par NOM — une 2ᵉ copie / une réinstallation du même PC suit les mêmes réglages
    if (nk) { if (Object.keys(d).length) all[nk] = d; else delete all[nk]; }
    PropertiesService.getScriptProperties().setProperty('sgDevices', JSON.stringify(all));
    return { ok: true, app: 1, pc: id, dev: d };
  }
  if (q === 'pcListes') { // 2.3.1 : délai du block orange, bouton Imprimer, son Tit / erreurs (tous les PC)
    var pl = JSON.parse(PropertiesService.getScriptProperties().getProperty('sgListes') || 'null') || {};
    var nl = JSON.parse(JSON.stringify(pl));
    if (typeof a.misDelay === 'number') nl.misDelay = a.misDelay;
    if (typeof a.printOff === 'boolean') nl.printOff = a.printOff;
    if (typeof a.histOff === 'boolean') nl.histOff = a.histOff;
    if (a.son) nl.son = a.son; else delete nl.son;
    if (a.rs) nl.rs = a.rs;
    var rp = listesSet_({ listes: nl }); rp.app = 1;
    if (rp.ok) rp.listes = pcListes_();
    return rp;
  }
  if (q === 'bonListe') { var bl = bonListeLire_(ss, a); bl.app = 1; return bl; }
  if (q === 'fermer' || q === 'expedier' || q === 'tous') {
    var r = superAction_(ss, { quoi: q, pc: a.pc, onglet: a.onglet, valeur: a.valeur !== false, ids: a.ids });
    r.app = 1;
    return r;
  }
  if (q === 'reglages') {
    var rr = reglagesSet_(ss, { r: a.r || {}, off: !!a.off, poste: 'Application téléphone' }, now, tz);
    rr.app = 1;
    if (rr.ok) rr.pcs = reglagesPcs_(ss, rr.reglages, now);
    return rr;
  }
  var bons = superBons_(ss);
  return {
    ok: true, app: 1, script: SCRIPT, t: now.getTime(), heure: Utilities.formatDate(now, tz, 'HH:mm:ss'),
    bons: bons.bons, fermerOk: bons.fermerOk, expedies: bons.expedies, auto: bons.auto,
    reglages: bons.reglages, pcs: bons.pcs, blocages: appBlocages_(ss, now), jour: journee_(ss, now, tz), listes: pcListes_()
  };
}

/** 2.3.1 : ce que l’application montre des listes communes (pas les étiquettes ni les Hubs). */
function pcListes_() {
  var l = JSON.parse(PropertiesService.getScriptProperties().getProperty('sgListes') || 'null') || {};
  return { misDelay: l.misDelay == null ? null : l.misDelay, printOff: l.printOff === true, histOff: l.histOff === true, son: l.son || null, rs: l.rs || null };
}

/** Les lignes de « Blocages livreur » (les pages bloquées de tous les PC). */
function appBlocages_(ss, now) {
  var sh = ss.getSheetByName(BLQ);
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last <= BLQ_ENTETE) return [];
  var v = sh.getRange(BLQ_ENTETE + 1, 1, last - BLQ_ENTETE, BLQ_TITRES.length).getValues();
  var out = [];
  for (var i = 0; i < v.length && out.length < 200; i++) {
    if (!v[i][9]) continue;
    var depuis = v[i][6] instanceof Date ? v[i][6].getTime() : null;
    var vu = v[i][7] instanceof Date ? v[i][7].getTime() : null;
    out.push({
      id: String(v[i][9]), pc: String(v[i][8] || ''), debloquer: v[i][0] === true, poste: String(v[i][1] || ''),
      page: String(v[i][2] || ''), code: String(v[i][3] || ''), va: String(v[i][4] || ''), city: String(v[i][5] || ''),
      depuis: depuis, vu: vu, age: vu ? Math.round((now.getTime() - vu) / 1000) : null
    });
  }
  return out;
}

/** « Débloquer » depuis l’application : la case de la ligne est cochée et le PC est sonné (page ouverte dans les 3 s). */
function appDebloquer_(ss, a, now) {
  var id = id_(a.id);
  var sh = ss.getSheetByName(BLQ);
  if (!id || !sh) return { ok: false, app: 1, parti: true, error: 'Cette page n’est plus bloquée.' };
  var last = sh.getLastRow();
  var v = last > BLQ_ENTETE ? sh.getRange(BLQ_ENTETE + 1, 1, last - BLQ_ENTETE, BLQ_TITRES.length).getValues() : [];
  for (var i = 0; i < v.length; i++) {
    if (String(v[i][9]) !== id) continue;
    sh.getRange(BLQ_ENTETE + 1 + i, 1).setValue(true);
    sonner_(v[i][8], 'mis');
    return { ok: true, app: 1, id: id };
  }
  return { ok: false, app: 1, parti: true, error: 'Cette page n’est plus bloquée (colis déjà scanné, ou déjà débloquée).' };
}

// ---------------------------------------------------------------- l’application téléphone (1.9.9)
// <URL de l’application Web>?app=1 (Android, iPhone) : les bons ouverts de tous les PC et les erreurs du jour.
// Lecture seulement, sans verrou ; la page demande toutes les 15 s, seulement quand elle est à l’écran.

function appPage_() {
  return HtmlService.createHtmlOutput(APP_HTML_)
    .setTitle('Scan Guard')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .addMetaTag('apple-mobile-web-app-title', 'Scan Guard');
}

/** Appelée par la page du téléphone (google.script.run). La clé superviseur (Installation!B16) est obligatoire. */
function appDonnees(cle) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var r = ss.getRangeByName('CLE_SUPERVISEUR');
  var attendue = r ? String(r.getValue()).trim() : '';
  if (!attendue) return { ok: false, error: 'Le Google Sheet n’a pas de clé superviseur (onglet Installation, cellule B16).' };
  if (String(cle || '').trim() !== attendue) return { ok: false, cle: 1, error: 'Clé superviseur incorrecte (onglet Installation, cellule B16).' };
  var now = new Date();
  var tz = ss.getSpreadsheetTimeZone();
  var bons = [];
  var sh = ss.getSheetByName(BONS);
  if (sh) {
    var c = colsBons_(sh);
    var cfg = c.auto ? autoConfig_(ss) : null;
    var slot = cfg ? slotActuel_(cfg, now, tz) : null;
    var l = lignesBons_(sh, c);
    for (var i = 0; i < l.length; i++) {
      var b = ligneSup_(l[i], c, now, slot);
      b.vuH = b.vu ? Utilities.formatDate(new Date(b.vu), tz, 'HH:mm:ss') : '';
      delete b.afermer;
      bons.push(b);
    }
  }
  return { ok: true, script: SCRIPT, heure: Utilities.formatDate(now, tz, 'HH:mm:ss'), bons: bons, jour: journee_(ss, now, tz) };
}

/** Les erreurs et doubles d’aujourd’hui (onglet Historique) : les nombres, par livreur, et la liste (fermée ou pas). */
function journee_(ss, now, tz) {
  var out = { date: Utilities.formatDate(now, tz, 'dd/MM/yyyy'), erreurs: 0, doubles: 0, blocages: 0, livreurs: [], liste: [] };
  var sh = ss.getSheetByName(ONGLET);
  if (!sh) return out;
  var last = sh.getLastRow();
  if (last < 2) return out;
  var n = Math.min(2500, last - 1);
  var v = sh.getRange(last - n + 1, 1, n, 8).getValues();
  var jour = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var fermees = {};
  var parLiv = {};
  var liste = [];
  for (var i = 0; i < v.length; i++) {
    var t = v[i][0];
    if (!(t instanceof Date) || Utilities.formatDate(t, tz, 'yyyy-MM-dd') !== jour) continue;
    var type = String(v[i][1]);
    var code = String(v[i][2] || '').trim();
    if (type === TYPES.close) { if (code) fermees[code] = Math.max(fermees[code] || 0, t.getTime()); continue; }
    if (type === TYPES.block) { out.blocages++; continue; }
    if (type !== TYPES.error && type !== TYPES.double) continue;
    var err = type === TYPES.error;
    if (err) out.erreurs++; else out.doubles++;
    var liv = String(v[i][4] || '').trim();
    if (!parLiv[liv]) parLiv[liv] = { livreur: liv, erreurs: 0, doubles: 0 };
    if (err) parLiv[liv].erreurs++; else parLiv[liv].doubles++;
    liste.push({
      t: t.getTime(), h: Utilities.formatDate(t, tz, 'HH:mm:ss'), type: type, code: code,
      msg: String(v[i][3] || '').replace(/^Erreur\s+/, '').replace(/\s+/g, ' ').trim().slice(0, 160), livreur: liv,
      ville: String(v[i][6] || ''), poste: String(v[i][7] || '')
    });
  }
  for (var k = 0; k < liste.length; k++) liste[k].fermee = !!liste[k].code && (fermees[liste[k].code] || 0) >= liste[k].t;
  liste.sort(function (a, b) { return b.t - a.t; });
  out.liste = liste.slice(0, 150);
  var livs = [];
  for (var nom in parLiv) if (parLiv.hasOwnProperty(nom)) livs.push(parLiv[nom]);
  livs.sort(function (a, b) { return (b.erreurs + b.doubles) - (a.erreurs + a.doubles) || b.erreurs - a.erreurs || a.livreur.localeCompare(b.livreur); });
  out.livreurs = livs.slice(0, 20);
  return out;
}

/* APP_HTML_DEBUT — la page du téléphone (fichier app.html, recopié ici) */
var APP_HTML_ = `<!DOCTYPE html>
<html lang="fr">
<head>
<base target="_top">
<meta charset="utf-8">
<style>
:root {
  --brand: #6a1b9a; --brand-2: #8e24aa; --brand-soft: #f1ecf7;
  --bg: #f6f5fa; --card: #fff; --ink: #1f1f29; --muted: #6b6b7b; --line: #e9e7f1;
  --red: #c62828; --red-bg: #fdecef; --amber: #a85a00; --amber-bg: #fff3e0;
  --green: #1b7f3b; --green-bg: #e7f6ec; --blue: #1d5fd1; --blue-bg: #eaf1fd; --grey-bg: #f1f0f5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --brand-soft: #2b2238; --bg: #121118; --card: #1c1b24; --ink: #ecebf3; --muted: #a3a1b3; --line: #2d2b39;
    --red: #ff7a7a; --red-bg: #3a1d23; --amber: #ffb454; --amber-bg: #392a14; --green: #63d690; --green-bg: #15301f;
    --blue: #86adff; --blue-bg: #19243a; --grey-bg: #25242f;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body { font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: var(--ink); background: var(--bg); -webkit-text-size-adjust: 100%; }
[hidden] { display: none !important; }
button { font: inherit; color: inherit; }

.top { position: sticky; top: 0; z-index: 5; background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #fff; padding: env(safe-area-inset-top) 0 0; box-shadow: 0 2px 10px rgba(40, 10, 60, .18); }
.top-in { display: flex; align-items: center; gap: 12px; padding: 12px 16px 8px; }
.brand { flex: 1; min-width: 0; }
.brand b { display: block; font-size: 19px; font-weight: 900; letter-spacing: .2px; }
.brand span { display: block; font-size: 12.5px; opacity: .85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.icon-btn { width: 44px; height: 44px; border: 0; border-radius: 12px; background: #ffffff22; color: #fff; font-size: 22px; line-height: 1; cursor: pointer; flex: none; }
.icon-btn:active { background: #ffffff38; }
.icon-btn.spin span { display: inline-block; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.tabs { display: flex; gap: 6px; padding: 0 12px 10px; }
.tab { flex: 1; min-height: 42px; border: 0; border-radius: 12px; background: #ffffff1f; color: #fff; font-weight: 800; font-size: 14.5px; cursor: pointer; padding: 6px 8px; }
.tab[aria-selected="true"] { background: #fff; color: var(--brand); }
.count { display: inline-block; min-width: 22px; padding: 0 6px; margin-left: 4px; border-radius: 999px; font-size: 12.5px; line-height: 20px; background: #ffffff33; }
.tab[aria-selected="true"] .count { background: #f1ecf7; color: #6a1b9a; }

main { padding: 12px 12px calc(28px + env(safe-area-inset-bottom)); max-width: 760px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.banner { border-radius: 12px; padding: 10px 12px; font-weight: 700; font-size: 14px; background: var(--red-bg); color: var(--red); }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px; }
.card h2 { margin: 0 0 6px; font-size: 17px; }
.muted { color: var(--muted); font-size: 13.5px; margin: 0 0 12px; }
.row { display: flex; gap: 8px; }
input { flex: 1; min-width: 0; font: inherit; font-size: 16px; color: var(--ink); background: var(--card); border: 1.5px solid var(--line); border-radius: 12px; padding: 11px 12px; letter-spacing: .5px; }
input:focus { outline: none; border-color: var(--brand-2); box-shadow: 0 0 0 3px #8e24aa33; }
.btn { border: 0; border-radius: 12px; padding: 0 18px; min-height: 46px; font-weight: 800; color: #fff; background: var(--brand); cursor: pointer; }
.msg { margin: 10px 0 0; font-size: 13.5px; font-weight: 700; color: var(--red); min-height: 1em; }

.chips { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 4px; scrollbar-width: none; }
.chips::-webkit-scrollbar { display: none; }
.chip { flex: none; min-height: 36px; border: 1.5px solid var(--line); background: var(--card); border-radius: 999px; padding: 0 14px; font-weight: 700; font-size: 13.5px; cursor: pointer; white-space: nowrap; }
.chip[aria-pressed="true"] { border-color: var(--brand-2); background: var(--brand-soft); color: var(--brand); }
@media (prefers-color-scheme: dark) { .chip[aria-pressed="true"] { color: #e6d3f5; } }

.list { display: grid; gap: 10px; }
.bon { background: var(--card); border: 1px solid var(--line); border-left: 5px solid var(--line); border-radius: 14px; padding: 12px 14px; }
.b-top { display: flex; align-items: flex-start; gap: 10px; }
.b-liv { flex: 1; min-width: 0; font-weight: 900; font-size: 16px; overflow-wrap: anywhere; }
.b-colis { flex: none; text-align: right; line-height: 1; }
.b-colis b { font-size: 26px; font-weight: 900; font-variant-numeric: tabular-nums; }
.b-colis small { display: block; font-size: 11.5px; color: var(--muted); margin-top: 2px; }
.b-sub { margin-top: 4px; font-size: 12.5px; color: var(--muted); }
.b-etat { margin-top: 8px; font-size: 13.5px; font-weight: 700; padding: 7px 10px; border-radius: 10px; background: var(--grey-bg); overflow-wrap: anywhere; }
.b-errs { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.b-errs li { font-size: 12.5px; font-weight: 800; padding: 4px 8px; border-radius: 8px; background: var(--red-bg); color: var(--red); font-variant-numeric: tabular-nums; }
.k-stop { border-left-color: var(--red); } .k-stop .b-etat { background: var(--red-bg); color: var(--red); }
.k-warn { border-left-color: var(--amber); } .k-warn .b-etat { background: var(--amber-bg); color: var(--amber); }
.k-wait { border-left-color: var(--blue); } .k-wait .b-etat { background: var(--blue-bg); color: var(--blue); }
.k-ok { border-left-color: var(--green); }
.k-fait { border-left-color: var(--green); } .k-fait .b-etat { background: var(--green-bg); color: var(--green); }
.k-vide .b-colis b, .k-muet .b-colis b { color: var(--muted); }
.k-muet { opacity: .72; border-style: dashed; border-left-style: solid; }
.empty { text-align: center; color: var(--muted); padding: 32px 12px; font-weight: 700; }

.tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.tile { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px 10px; text-align: center; }
.tile b { display: block; font-size: 28px; font-weight: 900; line-height: 1.1; font-variant-numeric: tabular-nums; }
.tile span { font-size: 12.5px; color: var(--muted); font-weight: 700; }
.tile.err b { color: var(--red); } .tile.dbl b { color: var(--amber); } .tile.blq b { color: var(--ink); }
h3 { margin: 6px 2px 0; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.liv { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.liv-r { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-top: 1px solid var(--line); }
.liv-r:first-child { border-top: 0; }
.liv-r .n { flex: 1; min-width: 0; font-weight: 800; overflow-wrap: anywhere; }
.liv-r .c { flex: none; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.liv-r .c b { color: var(--ink); }
.ev { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 10px 14px; }
.ev-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ev-h { font-weight: 800; font-variant-numeric: tabular-nums; }
.badge { font-size: 11.5px; font-weight: 900; padding: 2px 8px; border-radius: 999px; }
.badge.e { background: var(--red-bg); color: var(--red); } .badge.d { background: var(--amber-bg); color: var(--amber); }
.badge.f { background: var(--green-bg); color: var(--green); }
.ev-code { font-weight: 800; font-variant-numeric: tabular-nums; }
.ev-msg { margin-top: 4px; font-size: 14px; overflow-wrap: anywhere; }
.ev-sub { margin-top: 2px; font-size: 12.5px; color: var(--muted); }
.foot { text-align: center; font-size: 12.5px; color: var(--muted); padding: 8px 0 0; }
.link { border: 0; background: none; color: var(--brand-2); font-weight: 700; text-decoration: underline; cursor: pointer; padding: 6px; min-height: 36px; }
@media (prefers-color-scheme: dark) { .link { color: #d7b6f0; } }
</style>
</head>
<body>
<header class="top">
  <div class="top-in">
    <div class="brand"><b>Scan Guard</b><span id="maj">Chargement…</span></div>
    <button class="icon-btn" id="refresh" type="button" aria-label="Actualiser"><span>⟳</span></button>
  </div>
  <nav class="tabs" role="tablist">
    <button class="tab" id="tabBons" role="tab" type="button" aria-selected="true">Bons ouverts<span class="count" id="nBons"></span></button>
    <button class="tab" id="tabErr" role="tab" type="button" aria-selected="false">Erreurs du jour<span class="count" id="nErr"></span></button>
  </nav>
</header>
<main>
  <div class="banner" id="banner" role="alert" hidden></div>

  <section class="card" id="cle" hidden>
    <h2>Clé superviseur</h2>
    <p class="muted">La même que dans Scan Guard sur le PC du superviseur. Elle est dans le Google Sheet : onglet Installation, cellule B16.</p>
    <form class="row" id="cleForm" autocomplete="off">
      <input id="cleIn" type="text" inputmode="text" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="SUP-XXXX-XXXX-XXXX" aria-label="Clé superviseur">
      <button class="btn" type="submit">Entrer</button>
    </form>
    <p class="msg" id="cleMsg"></p>
  </section>

  <section id="vBons" hidden>
    <div class="chips" id="filtres" role="group" aria-label="Filtrer par PC" hidden></div>
    <div class="list" id="listeBons"></div>
  </section>

  <section id="vErr" hidden>
    <div class="tiles">
      <div class="tile err"><b id="tE">0</b><span>Erreurs</span></div>
      <div class="tile dbl"><b id="tD">0</b><span>Doubles</span></div>
      <div class="tile blq"><b id="tB">0</b><span>Blocages</span></div>
    </div>
    <h3 id="hLiv">Par livreur</h3>
    <div class="liv" id="parLiv"></div>
    <h3>Aujourd’hui</h3>
    <div class="list" id="listeErr"></div>
  </section>

  <div class="foot" id="foot" hidden><button class="link" id="changer" type="button">Changer de clé</button></div>
</main>
<script>
(function () {
  var LS = 'sg-cle-superviseur';
  var REFRESH_MS = 15000;
  var cle = '';
  var data = null;
  var recu = 0;
  var vue = 'bons';
  var filtre = '';
  var timer = null;
  var enCours = false;
  var tick = null;

  function $(id) { return document.getElementById(id); }
  function lsGet() { try { return localStorage.getItem(LS) || ''; } catch (e) { return ''; } }
  function lsSet(v) { try { if (v) localStorage.setItem(LS, v); else localStorage.removeItem(LS); } catch (e) { /* stockage bloqué : on redemandera */ } }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function heure(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function ilya(s, vuH) {
    if (s === null || s === undefined) return 'pas de nouvelles';
    if (s < 60) return 'vu il y a ' + Math.max(0, Math.round(s)) + ' s';
    if (s < 3600) return 'vu il y a ' + Math.floor(s / 60) + ' min';
    return 'vu à ' + String(vuH || '').slice(0, 5);
  }
  function banniere(t) { $('banner').textContent = t || ''; $('banner').hidden = !t; }

  // ---------------------------------------------------------------- la clé
  function montrerCle(err) {
    clearTimeout(timer);
    $('cle').hidden = false;
    $('vBons').hidden = true;
    $('vErr').hidden = true;
    $('foot').hidden = true;
    $('maj').textContent = 'Clé superviseur demandée';
    $('cleMsg').textContent = err || '';
    banniere('');
  }
  $('cleForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var k = $('cleIn').value.trim();
    if (!k) { $('cleMsg').textContent = 'Écrivez la clé superviseur.'; return; }
    demarrer(k);
  });
  $('changer').addEventListener('click', function () {
    if (!window.confirm('Oublier la clé sur ce téléphone ?')) return;
    lsSet('');
    cle = '';
    data = null;
    $('cleIn').value = '';
    montrerCle('');
  });

  function demarrer(k) {
    cle = k;
    $('cle').hidden = true;
    $('foot').hidden = false;
    montrer(vue);
    charger(true);
  }

  // ---------------------------------------------------------------- le Google Sheet
  function charger(premier) {
    if (enCours || !cle) return;
    enCours = true;
    $('refresh').classList.add('spin');
    if (premier) $('maj').textContent = 'Chargement…';
    google.script.run
      .withSuccessHandler(function (r) {
        enCours = false;
        $('refresh').classList.remove('spin');
        if (!r || !r.ok) {
          if (r && r.cle) { lsSet(''); cle = ''; montrerCle(r.error || 'Clé superviseur incorrecte.'); return; }
          banniere((r && r.error) || 'Réponse vide du Google Sheet.');
          planifier();
          return;
        }
        lsSet(cle);
        data = r;
        recu = Date.now();
        banniere('');
        rendre();
        planifier();
      })
      .withFailureHandler(function () {
        enCours = false;
        $('refresh').classList.remove('spin');
        banniere('Pas de connexion au Google Sheet. Nouvel essai dans 15 s.');
        planifier();
      })
      .appDonnees(cle);
  }
  function planifier() {
    clearTimeout(timer);
    if (cle && document.visibilityState !== 'hidden') timer = setTimeout(function () { charger(false); }, REFRESH_MS);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') clearTimeout(timer);
    else if (cle) charger(false);
  });
  $('refresh').addEventListener('click', function () { if (cle) charger(false); });

  // ---------------------------------------------------------------- les vues
  function montrer(v) {
    vue = v;
    $('tabBons').setAttribute('aria-selected', v === 'bons' ? 'true' : 'false');
    $('tabErr').setAttribute('aria-selected', v === 'err' ? 'true' : 'false');
    if (!cle) return;
    $('vBons').hidden = v !== 'bons';
    $('vErr').hidden = v !== 'err';
  }
  $('tabBons').addEventListener('click', function () { montrer('bons'); window.scrollTo(0, 0); });
  $('tabErr').addEventListener('click', function () { montrer('err'); window.scrollTo(0, 0); });

  var ORDRE = { stop: 0, warn: 1, wait: 2, ok: 3, fait: 4, vide: 5, muet: 6 };
  function genre(b) {
    var e = String(b.etat || '');
    if (b.muet) return 'muet';
    if (b.fait) return e.indexOf('❌') === 0 ? 'stop' : 'fait';
    if (e.indexOf('⛔') === 0) return 'stop';
    if ((b.erreurs && b.erreurs.length) || e.indexOf('⚠️') === 0) return 'warn';
    if (b.expedier || b.fermer || e.indexOf('⏳') === 0 || e.indexOf('💤') === 0) return 'wait';
    if (b.vide) return 'vide';
    return 'ok';
  }

  function rendre() {
    if (!data) return;
    var bons = (data.bons || []).slice();
    var jour = data.jour || {};
    $('maj').textContent = 'Mis à jour à ' + heure(new Date(recu)) + (data.feuille ? ' · ' + data.feuille : '');
    $('nBons').textContent = String(bons.length);
    var nErr = (jour.erreurs || 0) + (jour.doubles || 0);
    $('nErr').textContent = String(nErr);
    rendreBons(bons);
    rendreErreurs(jour);
    montrer(vue);
  }

  function rendreBons(bons) {
    var postes = {};
    bons.forEach(function (b) { var p = b.poste || 'PC'; postes[p] = (postes[p] || 0) + 1; });
    var noms = Object.keys(postes).sort(function (a, b) { return a.localeCompare(b, 'fr'); });
    if (filtre && !postes[filtre]) filtre = '';
    var chips = $('filtres');
    chips.hidden = noms.length < 2;
    if (noms.length >= 2) {
      var h = '<button class="chip" type="button" data-p="" aria-pressed="' + (!filtre) + '">Tous · ' + bons.length + '</button>';
      noms.forEach(function (p) { h += '<button class="chip" type="button" data-p="' + esc(p) + '" aria-pressed="' + (filtre === p) + '">' + esc(p) + ' · ' + postes[p] + '</button>'; });
      chips.innerHTML = h;
    }
    var vus = bons.filter(function (b) { return !filtre || (b.poste || 'PC') === filtre; });
    vus.sort(function (a, b) {
      var d = ORDRE[genre(a)] - ORDRE[genre(b)];
      if (d) return d;
      var ca = typeof a.colis === 'number' ? a.colis : -1;
      var cb = typeof b.colis === 'number' ? b.colis : -1;
      if (cb !== ca) return cb - ca;
      return String(a.livreur).localeCompare(String(b.livreur), 'fr');
    });
    if (!vus.length) {
      $('listeBons').innerHTML = '<div class="empty">' + (bons.length ? 'Aucun bon pour ce PC.' : 'Aucun bon ouvert pour le moment.') + '</div>';
      return;
    }
    var depuis = (Date.now() - recu) / 1000;
    $('listeBons').innerHTML = vus.map(function (b) {
      var k = genre(b);
      var colis = typeof b.colis === 'number' ? String(b.colis) : (b.colis === '?' ? '?' : '–');
      var age = b.age === null || b.age === undefined ? null : b.age + depuis;
      var errs = (b.erreurs || []).map(function (x) { return '<li>' + esc(x[1] || x[0]) + '</li>'; }).join('');
      return '<article class="bon k-' + k + '">' +
        '<div class="b-top"><div class="b-liv">' + esc(b.livreur || 'Livreur ?') + '</div>' +
        '<div class="b-colis"><b>' + esc(colis) + '</b><small>colis</small></div></div>' +
        '<div class="b-sub">' + esc(b.poste || 'PC') + ' · <span class="age" data-age="' + (b.age === null || b.age === undefined ? '' : b.age) + '" data-vu="' + esc(b.vuH || '') + '">' + esc(ilya(age, b.vuH)) + '</span></div>' +
        (b.etat ? '<div class="b-etat">' + esc(b.etat) + '</div>' : '') +
        (errs ? '<ul class="b-errs" aria-label="Erreurs pas fermées">' + errs + '</ul>' : '') +
        '</article>';
    }).join('');
  }
  $('filtres').addEventListener('click', function (ev) {
    var c = ev.target.closest ? ev.target.closest('.chip') : null;
    if (!c) return;
    filtre = c.getAttribute('data-p') || '';
    rendreBons((data && data.bons) || []);
  });

  function rendreErreurs(j) {
    $('tE').textContent = String(j.erreurs || 0);
    $('tD').textContent = String(j.doubles || 0);
    $('tB').textContent = String(j.blocages || 0);
    var liv = j.livreurs || [];
    $('hLiv').hidden = !liv.length;
    $('parLiv').hidden = !liv.length;
    $('parLiv').innerHTML = liv.map(function (x) {
      var p = [];
      if (x.erreurs) p.push('<b>' + x.erreurs + '</b> erreur' + (x.erreurs > 1 ? 's' : ''));
      if (x.doubles) p.push('<b>' + x.doubles + '</b> double' + (x.doubles > 1 ? 's' : ''));
      return '<div class="liv-r"><span class="n">' + esc(x.livreur || 'Livreur ?') + '</span><span class="c">' + p.join(' · ') + '</span></div>';
    }).join('');
    var l = j.liste || [];
    if (!l.length) { $('listeErr').innerHTML = '<div class="empty">Aucune erreur aujourd’hui.</div>'; return; }
    $('listeErr').innerHTML = l.map(function (e) {
      var dbl = e.type === 'Double';
      var sub = [e.livreur, e.poste, e.ville].filter(function (x) { return x; }).map(esc).join(' · ');
      return '<div class="ev"><div class="ev-top"><span class="ev-h">' + esc(String(e.h || '').slice(0, 5)) + '</span>' +
        '<span class="badge ' + (dbl ? 'd' : 'e') + '">' + (dbl ? 'Double' : 'Erreur') + '</span>' +
        (e.code ? '<span class="ev-code">' + esc(e.code) + '</span>' : '') +
        (e.fermee ? '<span class="badge f">fermée</span>' : '') + '</div>' +
        (e.msg ? '<div class="ev-msg">' + esc(e.msg) + '</div>' : '') +
        (sub ? '<div class="ev-sub">' + sub + '</div>' : '') + '</div>';
    }).join('');
  }

  // « vu il y a … » avance tout seul entre deux mises à jour
  tick = setInterval(function () {
    if (!data || document.visibilityState === 'hidden') return;
    var depuis = (Date.now() - recu) / 1000;
    var els = document.querySelectorAll('#listeBons .age');
    for (var i = 0; i < els.length; i++) {
      var a = els[i].getAttribute('data-age');
      if (a === '') continue;
      els[i].textContent = ilya(Number(a) + depuis, els[i].getAttribute('data-vu'));
    }
  }, 5000);

  // ---------------------------------------------------------------- au départ : la clé du lien (&k=…) ou celle gardée sur ce téléphone
  function go(k) {
    var s = String(k || '').trim() || lsGet();
    if (s) demarrer(s); else montrerCle('');
  }
  try {
    google.script.url.getLocation(function (loc) {
      var p = (loc && loc.parameter) || {};
      go(p.k || p.cle || '');
    });
  } catch (e) {
    go('');
  }
})();
</script>
</body>
</html>
`;
/* APP_HTML_FIN */

// ---------------------------------------------------------------- la sonnette (1.9.8)
var SONNETTE_S = 600; // une sonnette reste 10 min dans le cache

/** Le Sheet demande quelque chose au PC de ce bon (« Expédier Tout Colis », « Fermer les erreurs ») : il le sonne.
 *  Cache d’Apps Script : { n: dernière sonnerie, t: { onglet: sonnerie } } par PC. Jamais d’erreur : sans la
 *  sonnette, le PC l’apprend quand même à son prochain message (5 à 30 s). */
function sonner_(pc, onglet) {
  try {
    pc = id_(pc);
    onglet = id_(onglet);
    if (!pc || !onglet) return;
    var cache = CacheService.getScriptCache();
    var cle = 'sgcmd_' + pc;
    var m = jsonOu_(cache.get(cle)) || {};
    var maintenant = Date.now();
    var n = Math.max(maintenant, (Number(m.n) || 0) + 1); // toujours plus grand que la sonnerie d’avant
    var t = {};
    var garde = 0;
    if (m.t && typeof m.t === 'object') {
      for (var k in m.t) {
        if (m.t.hasOwnProperty(k) && k !== onglet && maintenant - Number(m.t[k]) < SONNETTE_S * 1000 && garde < 30) { t[k] = Number(m.t[k]); garde++; }
      }
    }
    t[onglet] = n;
    cache.put(cle, JSON.stringify({ n: n, t: t }), SONNETTE_S);
  } catch (err) { /* la sonnette n’est qu’un raccourci */ }
}

/** Un PC écoute la sonnette : { ok, cmd: 1, n, tabs: [onglets sonnés après « depuis »] }. La clé secrète est gardée
 *  5 min dans le cache (relue si elle ne va pas : une clé changée marche tout de suite). */
function sonnette_(ss, body) {
  var cache = CacheService.getScriptCache();
  var donnee = String(body.key || '').trim();
  var attendue = cache.get('sgcle');
  if (attendue === null || (attendue && donnee !== attendue)) {
    var r = ss.getRangeByName('CLE_SECRETE');
    attendue = r ? String(r.getValue()).trim() : '';
    cache.put('sgcle', attendue, 300);
  }
  if (attendue && donnee !== attendue) return { ok: false, error: 'Clé secrète incorrecte' };
  var pc = id_(body.pc);
  if (!pc) return { ok: false, error: 'PC inconnu' };
  var depuis = Number(body.depuis) || 0;
  var m = jsonOu_(cache.get('sgcmd_' + pc)) || {};
  var tabs = [];
  if (m.t && typeof m.t === 'object') for (var k in m.t) if (m.t.hasOwnProperty(k) && Number(m.t[k]) > depuis) tabs.push(k);
  return { ok: true, cmd: 1, n: Number(m.n) || 0, tabs: tabs };
}

function etatBon_(b, coche, nFermer, peut) {
  var n = Math.max(0, Number(b.erreurs) || 0);
  var codes = [];
  if (Array.isArray(b.codes)) for (var i = 0; i < b.codes.length && i < 3; i++) { var c = texte_(b.codes[i], 20); if (c) codes.push(c); }
  var s = n > 1 ? 's' : '';
  var err = n + ' erreur' + s + ' pas fermée' + s + (codes.length ? ' (' + codes.join(', ') + ')' : '');
  if (nFermer) return '⏳ Fermeture de ' + (nFermer > 1 ? nFermer + ' erreurs' : 'l’erreur') + ' envoyée au PC…' + (coche ? ' Le bon partira juste après.' : '');
  if (coche) {
    if (n > 0 || b.bloque) return '⏳ Attend « Fermer » : ' + err + '. Le bon partira tout seul après.' + (peut ? ' Ou cochez « Fermer les erreurs ».' : '');
    if (b.dort) return '💤 Envoyé au PC, mais l’onglet Sonicod de ce bon dort (Chrome l’a mis en veille) : le bon partira dès que l’agent ouvre cet onglet. Décochez pour annuler.';
    return '⏳ Envoyé au PC…';
  }
  if (b.bloque) return '⛔ Scan bloqué : ' + err + (peut ? ' — cochez « Fermer les erreurs » pour débloquer d’ici' : '');
  if (n > 0) return '⚠️ ' + err + ' : Expédier impossible' + (peut ? ' (cochez « Fermer les erreurs »)' : '');
  if (b.vide === true) return '⚪ Bon vide : rien à expédier pour le moment';
  return '🟢 Ouvert';
}

function etatFait_(d, now, tz, parAuto) {
  var h = Utilities.formatDate(now, tz, 'HH:mm');
  var qui = !parAuto ? '' : parAuto === 'tous' ? ' (« Expédier tous les bons »)' : ' (fermeture auto de ' + parAuto + ')';
  if (d.ok) return '✅ Expédié à ' + h + qui + (Number(d.colis) > 0 ? ' — ' + Number(d.colis) + ' colis' : '') + (d.unsure ? ' (à vérifier dans Sonicod)' : '');
  return '❌ Pas fait (' + h + ') : ' + (texte_(d.why, 120) || 'erreur') + '. Recochez pour réessayer.';
}

/** « · ✅ 2 erreurs fermées d’ici à 23:40 » pendant 2 min après que le PC les a fermées (pas si une nouvelle erreur
 *  est arrivée depuis). */
function noteFermees_(note, now, tz, ouvertes) {
  if (!note || !note.ok) return '';
  var t = Number(note.ok);
  var n = Math.max(0, Number(note.n) || 0);
  if (!n || !(t > 0) || now.getTime() - t > BON_NOTE_S * 1000) return '';
  if (Array.isArray(note.reste)) {
    for (var i = 0; i < (ouvertes || []).length; i++) if (note.reste.indexOf(ouvertes[i][0]) < 0) return '';
  }
  return ' · ✅ ' + (n > 1 ? n + ' erreurs fermées' : '1 erreur fermée') + ' d’ici à ' + Utilities.formatDate(new Date(t), tz, 'HH:mm');
}

/** « 2 erreurs pas fermées (N1…, N2…) » écrit dans l’État d’un bon (ou ''). */
function erreursDe_(etat) {
  var m = /(\d+ erreurs? pas fermées?(?: \([^)]*\))?)/.exec(String(etat || ''));
  return m ? m[1] : '';
}

/** [[id, tracking], …] envoyé par le PC (30 au plus). */
function listeErreurs_(a) {
  var out = [];
  if (!Array.isArray(a)) return out;
  for (var i = 0; i < a.length && out.length < 30; i++) {
    var x = a[i];
    var id = Array.isArray(x) ? id_(x[0]) : '';
    if (id) out.push([id, texte_(x[1], 20)]);
  }
  return out;
}

function ongletBons_(ss, migrer) {
  var sh = ss.getSheetByName(BONS);
  if (!sh) {
    sh = ss.insertSheet(BONS);
    if (sh.getMaxColumns() < BON_TITRES.length) sh.insertColumnsAfter(sh.getMaxColumns(), BON_TITRES.length - sh.getMaxColumns());
    sh.getRange(1, 1).setValue(BON_TITRE).setFontWeight('bold');
    sh.getRange(3, 1).setValue('🔄 Actualiser');
    sh.getRange(3, 2).insertCheckboxes();
    sh.getRange(BON_ENTETE, 1, 1, BON_TITRES.length).setValues([BON_TITRES]).setFontWeight('bold');
    sh.setFrozenRows(BON_ENTETE);
    sh.getRange(BON_L1, 1).setValue(BON_VIDE);
    sh.hideColumns(8, 5); // PC, Onglet, Erreurs, À fermer, Auto : pour le script
  } else if (migrer) {
    migrerBons_(sh);
  }
  if (sh.getMaxRows() < BON_L1 + 20) sh.insertRowsAfter(sh.getMaxRows(), 50);
  return sh;
}

/** « Bons ouverts » faite avant « Fermer les erreurs » (8 colonnes) : une colonne « Fermer les erreurs » est ajoutée
 *  avant « Expédier Tout Colis », et deux colonnes cachées à la fin (erreurs ouvertes de chaque PC, celles à fermer).
 *  Seul doPost le fait (le nouveau script est déployé) : onEdit lit les deux dispositions. */
function migrerBons_(sh) {
  var c = colsBons_(sh);
  if (c.fermer && c.erreurs && c.afermer && c.auto) return c;
  if (!c.fermer) {
    sh.insertColumnBefore(c.exp);
    sh.getRange(BON_ENTETE, c.exp + 1).copyFormatToRange(sh, c.exp, c.exp, BON_ENTETE, BON_ENTETE);
    sh.getRange(BON_ENTETE, c.exp).setValue('Fermer les erreurs');
    sh.setColumnWidth(c.exp, 130);
    COLS_MEMO_ = null; // les colonnes ont bougé : on les relit
    c = colsBons_(sh);
    var l = lignesBons_(sh, c);
    for (var i = 0; i < l.length; i++) sh.getRange(l[i].row, c.fermer).insertCheckboxes();
  }
  var manque = [];
  if (!c.erreurs) manque.push('Erreurs');
  if (!c.afermer) manque.push('À fermer');
  if (!c.auto) manque.push('Auto');
  if (manque.length) {
    var col = c.n + 1;
    if (sh.getMaxColumns() < c.n + manque.length) sh.insertColumnsAfter(sh.getMaxColumns(), c.n + manque.length - sh.getMaxColumns());
    sh.getRange(BON_ENTETE, col, 1, manque.length).setValues([manque]);
    sh.hideColumns(col, manque.length);
  }
  var t = sh.getRange(1, 1);
  if (String(t.getValue()).indexOf('Bons ouverts : cochez « Expédier Tout Colis »') === 0) t.setValue(BON_TITRE);
  COLS_MEMO_ = null;
  return colsBons_(sh);
}

/** Les colonnes de « Bons ouverts » lues pendant ce message (doPost / onEdit les oublient en commençant). */
var COLS_MEMO_ = null;

/** Où est chaque colonne (d’après les titres de la ligne 5) : { poste: 1, livreur: 2, …, n: la dernière }.
 *  Titres effacés : la disposition d’avant (8 colonnes). Lues une seule fois par message (même feuille). */
function colsBons_(sh) {
  if (COLS_MEMO_ && COLS_MEMO_.sh === sh) return COLS_MEMO_.c;
  var n = Math.min(Math.max(sh.getMaxColumns(), 1), 30);
  var t = sh.getRange(BON_ENTETE, 1, 1, n).getValues()[0];
  var c = { n: 0 };
  for (var i = 0; i < t.length; i++) {
    var k = BON_CLES[String(t[i]).trim()];
    if (k && !c[k]) { c[k] = i + 1; if (i + 1 > c.n) c.n = i + 1; }
  }
  if (!c.poste || !c.livreur || !c.colis || !c.vu || !c.exp || !c.etat || !c.pc || !c.onglet) {
    c = { poste: 1, livreur: 2, colis: 3, vu: 4, exp: 5, etat: 6, pc: 7, onglet: 8, n: 8 };
  }
  COLS_MEMO_ = { sh: sh, c: c };
  return c;
}

/** La valeur d’une colonne dans une ligne lue par lignesBons_ ('' si la feuille n’a pas cette colonne). */
function v_(l, c, k) { return c[k] ? l.v[c[k] - 1] : ''; }

/** Écrit { colonne: valeur } dans une ligne : les colonnes qui se suivent en une fois. */
function ecrireBon_(sh, row, c, o) {
  var cols = [];
  for (var k in o) if (o.hasOwnProperty(k) && c[k]) cols.push({ col: c[k], val: o[k] });
  cols.sort(function (a, b) { return a.col - b.col; });
  for (var i = 0; i < cols.length;) {
    var j = i;
    while (j + 1 < cols.length && cols[j + 1].col === cols[j].col + 1) j++;
    var vals = [];
    for (var x = i; x <= j; x++) vals.push(cols[x].val);
    sh.getRange(row, cols[i].col, 1, vals.length).setValues([vals]);
    i = j + 1;
  }
}

/** Les lignes de bons : [{ row, v: [les colonnes 1…c.n] }]. */
function lignesBons_(sh, c) {
  c = c || colsBons_(sh);
  var last = sh.getLastRow();
  if (last < BON_L1) return [];
  var v = sh.getRange(BON_L1, 1, last - BON_L1 + 1, c.n).getValues();
  var out = [];
  for (var i = 0; i < v.length; i++) if (v[i][c.pc - 1] && v[i][c.onglet - 1]) out.push({ row: BON_L1 + i, v: v[i] });
  return out;
}

function trouverBon_(sh, pc, onglet, c) { return trouverDans_(lignesBons_(sh, c), pc, onglet, c); }

/** La ligne de ce bon parmi des lignes déjà lues (null : pas de ligne). */
function trouverDans_(l, pc, onglet, c) {
  for (var i = 0; i < l.length; i++) if (String(v_(l[i], c, 'pc')) === pc && String(v_(l[i], c, 'onglet')) === onglet) return l[i];
  return null;
}

function ligneLibre_(sh, c) {
  if (String(sh.getRange(BON_L1, 1).getValue()) === BON_VIDE) {
    sh.getRange(BON_L1, 1, 1, c.n).clearContent();
    return BON_L1;
  }
  var row = Math.max(sh.getLastRow(), BON_L1 - 1) + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
  return row;
}

function supprimerBon_(sh, row, c) {
  if (sh.getMaxRows() <= BON_L1 + 1) sh.insertRowsAfter(sh.getMaxRows(), 50);
  sh.deleteRow(row);
  if (!lignesBons_(sh, c).length && !String(sh.getRange(BON_L1, 1).getValue())) sh.getRange(BON_L1, 1).setValue(BON_VIDE);
}

/** Lignes d’un PC muet : « ⏸ » après 90 s, effacées après 10 min ; « ✅ / ❌ » effacées après 5 min.
 *  Réponse : les lignes de bons après le nettoyage (relues seulement si des lignes sont parties). */
function nettoyerBons_(sh, now, tz, c) {
  c = c || colsBons_(sh);
  var l = lignesBons_(sh, c);
  var parti = false;
  for (var i = l.length - 1; i >= 0; i--) { // du bas vers le haut : les numéros de ligne restent justes
    var x = l[i];
    var vu = v_(x, c, 'vu');
    var age = age_(vu, now);
    var etat = String(v_(x, c, 'etat') || '');
    if ((fait_(etat) && age > BON_FAIT_MIN * 60) || age > BON_PERIME_MIN * 60) { supprimerBon_(sh, x.row, c); parti = true; continue; }
    if (age > BON_MUET_S && !fait_(etat) && etat.indexOf('⏸') !== 0) {
      var h = vu instanceof Date ? Utilities.formatDate(vu, tz, 'HH:mm') : '?';
      var muet = '⏸ Plus de nouvelles depuis ' + h + ' (page fermée ou PC éteint)';
      sh.getRange(x.row, c.etat).setValue(muet);
      x.v[c.etat - 1] = muet; // la ligne déjà lue suit
    }
  }
  if (parti) l = lignesBons_(sh, c); // des lignes sont parties : les numéros ont changé
  if (!l.length && !String(sh.getRange(BON_L1, 1).getValue())) sh.getRange(BON_L1, 1).setValue(BON_VIDE);
  return l;
}

/** Texte JSON d’une case → objet (ou null). */
function jsonOu_(v) {
  if (!v) return null;
  try { var o = JSON.parse(String(v)); return o && typeof o === 'object' ? o : null; } catch (x) { return null; }
}

function age_(v, now) {
  var t = v instanceof Date ? v.getTime() : 0;
  return t ? (now.getTime() - t) / 1000 : 1e9;
}
function fait_(etat) { return /^(✅|❌)/.test(String(etat || '')); }
function id_(v) { return String(v == null ? '' : v).replace(/[^A-Za-z0-9]/g, '').slice(0, 20); }

// ---------------------------------------------------------------- fermeture automatique

/** Installation B19 (heures) et B20 (si erreurs) : { heures: [{ h: '22:00', m, q }], texte, erreurs, ok }. */
function autoConfig_(ss) {
  var r = ss.getRangeByName('AUTO_FERMETURE');
  if (!r) return { heures: [], texte: '', erreurs: 'fermer', ok: false };
  var v = r.getDisplayValues();
  var texte = String((v[0] || [''])[0] || '').trim();
  var e = String((v[1] || [''])[0] || '').toLowerCase();
  var heures = heures_(texte);
  return { heures: heures, texte: heuresTexte_(heures), brut: texte, erreurs: /laiss|ouvert/.test(e) ? 'laisser' : /attend/.test(e) ? 'attendre' : 'fermer', ok: true };
}

/** « 22:00 », « 22h », « 13:00, 22h30 » → [{ h: '13:00', m: 780, q: 780 }, …] dans l’ordre de la journée (5 h → 5 h). */
function heures_(texte) {
  var out = [];
  var re = /(\d{1,2})\s*(?:[:hH.]\s*(\d{2})?)/g;
  var m;
  var s = String(texte || '');
  while ((m = re.exec(s)) !== null) {
    var hh = Number(m[1]);
    var mm = m[2] ? Number(m[2]) : 0;
    if (hh > 23 || mm > 59) continue;
    var min = hh * 60 + mm;
    var h = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    if (out.some(function (x) { return x.m === min; })) continue;
    out.push({ h: h, m: min, q: min < AUTO_JOUR_MIN ? min + 1440 : min });
  }
  out.sort(function (a, b) { return a.q - b.q; });
  return out.slice(0, 12);
}
function heuresTexte_(heures) { return heures.map(function (x) { return x.h; }).join(', '); }

/** Où en est la journée (elle commence à 5 h) : { jour: 'yyyy-MM-dd', pos: minutes depuis 0 h de ce jour, sec }. */
function position_(now, tz) {
  var t = Utilities.formatDate(now, tz, 'HH:mm:ss').split(':');
  var m = Number(t[0]) * 60 + Number(t[1]);
  var jour = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  if (m < AUTO_JOUR_MIN) { jour = Utilities.formatDate(new Date(now.getTime() - 24 * 3600 * 1000), tz, 'yyyy-MM-dd'); m += 1440; }
  return { jour: jour, pos: m, sec: Number(t[2]) || 0 };
}

/** La dernière heure de fermeture passée aujourd’hui : { key, h, t (ms) }, ou null (pas encore, ou rien de programmé). */
function slotActuel_(cfg, now, tz) {
  if (!cfg || !cfg.heures.length) return null;
  var p = position_(now, tz);
  var best = null;
  for (var i = 0; i < cfg.heures.length; i++) if (cfg.heures[i].q <= p.pos && (!best || cfg.heures[i].q > best.q)) best = cfg.heures[i];
  if (!best) return null;
  return { key: p.jour + ' ' + best.h, h: best.h, t: now.getTime() - ((p.pos - best.q) * 60 + p.sec) * 1000 };
}

/** La prochaine fermeture : { h: '22:00', demain: true/false } (null : rien de programmé). */
function prochaine_(cfg, now, tz) {
  if (!cfg || !cfg.heures.length) return null;
  var p = position_(now, tz);
  for (var i = 0; i < cfg.heures.length; i++) if (cfg.heures[i].q > p.pos) return { h: cfg.heures[i].h, demain: false };
  return { h: cfg.heures[0].h, demain: true };
}

/** L’activité d’un bon tout neuf : { c: ouvert à, a: dernier scan, k: colis, n: erreurs, liv }. */
function activiteNeuve_(b, now) {
  return { c: now.getTime(), a: now.getTime(), k: colisDe_(b), n: Math.max(0, Number(b.erreurs) || 0), liv: String(b.livreur || '').trim().toLowerCase().slice(0, 80) };
}
function colisDe_(b) {
  if (b.colis === null || b.colis === undefined || b.colis === '') return b.vide === true ? 0 : null;
  return Math.max(0, Number(b.colis) || 0);
}

/** Ce que le PC dit de son bon : un colis de plus, une erreur de plus = l’agent scanne encore. Un autre livreur sur la
 *  même ligne = un autre bon (ouvert maintenant). Écrit seulement si ça change. */
function activite_(sh, l, c, b, now) {
  var a = jsonOu_(v_(l, c, 'auto'));
  var neuf = activiteNeuve_(b, now);
  if (!a || !a.c || (a.liv !== undefined && a.liv !== neuf.liv)) a = neuf;
  else {
    var plus = (neuf.k !== null && typeof a.k === 'number' && neuf.k > a.k) || neuf.n > (Number(a.n) || 0);
    if (plus) a.a = now.getTime();
    if (!plus && a.k === neuf.k && Number(a.n) === neuf.n) return a; // rien de nouveau
    a.k = neuf.k;
    a.n = neuf.n;
  }
  var t = JSON.stringify(a);
  sh.getRange(l.row, c.auto).setValue(t);
  l.v[c.auto - 1] = t; // la ligne déjà lue suit
  return a;
}

/** L’heure est passée : chaque bon encore ouvert (ouvert avant l’heure, pas vide, son PC répond) part, une fois.
 *  force : « Expédier tous les bons maintenant » (sans attendre, même un bon ouvert après l’heure).
 *  Réponse : true si une case a été cochée (ou un bon marqué). */
function autoBons_(sh, c, cfg, slot, now, force, bilan, lignes) {
  if (!c.auto || !slot) return false;
  var l = lignes || lignesBons_(sh, c); // lignes : déjà lues par l’appelant (rien n’a bougé depuis)
  var change = false;
  for (var i = 0; i < l.length; i++) {
    var x = l[i];
    var a = jsonOu_(v_(x, c, 'auto')) || {};
    if (a.s === slot.key) continue;                               // déjà fait pour cette heure
    if (!force && !(Number(a.c) < slot.t)) continue;              // bon ouvert après l’heure : pas touché
    var etat = String(v_(x, c, 'etat') || '');
    var colis = v_(x, c, 'colis');
    var info = c.erreurs ? jsonOu_(v_(x, c, 'erreurs')) : null;
    var peut = !!(info && info.v);
    var nErr = peut ? (Array.isArray(info.e) ? info.e.length : 0) : (erreursDe_(etat) ? 1 : 0);
    if (age_(v_(x, c, 'vu'), now) > BON_MUET_S) { if (bilan) bilan.muets++; continue; } // le PC ne répond pas : plus tard
    var garde = function (r) { a.s = slot.key; a.h = slot.h; a.r = r; a.t = now.getTime(); sh.getRange(x.row, c.auto).setValue(JSON.stringify(a)); change = true; };
    if (colis === 0 && !nErr) { garde('vide'); if (bilan) bilan.vides++; continue; } // rien à expédier
    if (!force && AUTO_CALME_MIN > 0 && now.getTime() - (Number(a.a) || 0) < AUTO_CALME_MIN * 60 * 1000) { // l’agent scanne encore
      if (a.r !== 'attente' || a.h !== slot.h) { a.r = 'attente'; a.h = slot.h; sh.getRange(x.row, c.auto).setValue(JSON.stringify(a)); change = true; }
      continue;
    }
    if (nErr && cfg.erreurs === 'laisser') { garde('laisse'); if (bilan) bilan.laisses++; continue; }
    var fermer = !!(nErr && peut && cfg.erreurs === 'fermer');
    var exp = colis !== 0;                                         // un bon vide avec des erreurs : seulement « Fermer »
    if (!exp && !fermer) { garde('vide'); if (bilan) bilan.vides++; continue; }
    if (fermer) sh.getRange(x.row, c.fermer).setValue(true);
    if (exp) sh.getRange(x.row, c.exp).setValue(true);
    caseBon_(sh, c, x.row, exp, fermer, now, null);
    garde('fait');
    if (bilan) bilan.n++;
  }
  return change;
}

/** « auto » d’un bon dont « Expédier Tout Colis » a été coché par la fermeture automatique (il y a moins de 2 h) :
 *  '22:00', 'tous' (« Expédier tous les bons »), ou ''. */
function parAuto_(a, now) {
  return a && a.r === 'fait' && now.getTime() - (Number(a.t) || 0) < 2 * 3600 * 1000 ? String(a.h || '') : '';
}

/** « · ⏰ … » dans l’État d’un bon que la fermeture automatique attend, ou a laissé ouvert. */
function noteAuto_(auto, slot, coche) {
  if (!auto || !slot || coche) return '';
  if (AUTO_CALME_MIN > 0 && auto.r === 'attente' && auto.h === slot.h && auto.s !== slot.key) return ' · ⏰ Fermeture de ' + slot.h + ' : part après ' + AUTO_CALME_MIN + ' min sans scan';
  if (auto.r === 'laisse' && auto.s === slot.key) return ' · ⏰ Pas expédié à ' + slot.h + ' : erreurs pas fermées';
  return '';
}

/** La fermeture automatique, pour le panneau : heures, quoi faire des erreurs, prochaine fermeture. */
function autoInfo_(cfg, now, tz) {
  var p = prochaine_(cfg, now, tz);
  return { heures: cfg.texte, brut: cfg.brut || '', erreurs: cfg.erreurs, ok: cfg.ok, prochaine: p ? p.h : '', demain: !!(p && p.demain), calme: AUTO_CALME_MIN };
}

/** Le panneau enregistre les heures et le choix pour les erreurs (Installation B19:B20, créées si besoin). */
function autoConfigSet_(ss, a, now, tz) {
  var texte = String(a.heures == null ? '' : a.heures).trim();
  var heures = heures_(texte);
  if (texte && !heures.length) return { ok: false, sup: 1, error: 'Heure pas comprise : écrivez par exemple 22:00 (ou plusieurs : 13:00, 22:00).' };
  var r = ss.getRangeByName('AUTO_FERMETURE') || autoCree_(ss);
  r.setNumberFormat('@');
  r.setValues([[heuresTexte_(heures)], [AUTO_ERR[a.erreurs] || AUTO_ERR.fermer]]);
  return { ok: true, sup: 1, config: autoInfo_(autoConfig_(ss), now, tz) };
}

/** Les deux cases de la fermeture automatique dans Installation (sous la clé superviseur). */
function autoCree_(ss) {
  var sh = ss.getSheetByName('Installation') || ss.insertSheet('Installation');
  var row = 18;
  var libre = function (r0) { for (var r = r0; r < r0 + 4; r++) if (String(sh.getRange(r, 1).getValue()) || String(sh.getRange(r, 2).getValue())) return false; return true; };
  if (!libre(row)) row = Math.max(sh.getLastRow(), 20) + 2;
  if (sh.getMaxRows() < row + 4) sh.insertRowsAfter(sh.getMaxRows(), row + 4 - sh.getMaxRows());
  sh.getRange(row, 1).setValue(AUTO_TITRE).setFontWeight('bold');
  sh.getRange(row + 1, 1, 2, 1).setValues([['Heures'], ['Si erreurs']]);
  sh.getRange(row + 3, 2).setValue('Heures : vide = pas de fermeture automatique. Si erreurs : « ' + AUTO_ERR.fermer + ' », « ' + AUTO_ERR.laisser + ' » ou « ' + AUTO_ERR.attendre + ' ».');
  ss.setNamedRange('AUTO_FERMETURE', sh.getRange(row + 1, 2, 2, 1));
  return ss.getRangeByName('AUTO_FERMETURE');
}

// ---------------------------------------------------------------- « Réglages » : les règles de tous les PC

/** L’onglet « Réglages » (null s’il n’existe pas), mis à la forme 2.2.0 : un onglet d’avant a sa version en
 *  ligne 13 ; on ajoute les lignes des nouvelles règles avant elle (la version et les PC descendent). */
function regSheet_(ss) {
  var sh = ss.getSheetByName(REG);
  if (!sh) return null;
  regMigre_(sh);
  return sh;
}
function regMigre_(sh) {
  if (String(sh.getRange(REG_VER, 1).getValue()) === REG_VER_TXT) return;
  for (var r = REG_L1 + 1; r < REG_VER; r++) {
    if (String(sh.getRange(r, 1).getValue()) !== REG_VER_TXT) continue;
    sh.insertRowsBefore(r, REG_VER - r);
    for (var k = r; k < REG_VER; k++) {
      sh.getRange(k, 1).setValue(REG_CHAMPS[k - REG_L1][1]);
      if (REG_CHAMPS[k - REG_L1][0] === 'mika') { sh.getRange(k, 2).insertCheckboxes(); if (String(sh.getRange(REG_VER, 2).getValue()) !== '') sh.getRange(k, 2).setValue(false); }
    }
    return;
  }
}

/** 2.2.8 : la case « Voix des fenêtres » se remplit toute seule avec les fenêtres vues (onglet « Bons ouverts »), écrites
 *  comme dans Sonicod : « Ibex Sud = Ibex Sud » à changer en « Ibex Sud = Sahra ». Une fenêtre nouvelle est ajoutée en bas ;
 *  une ligne déjà là n’est jamais changée. Au plus une fois toutes les 10 minutes. */
function voixRemplir_(ss, sh) {
  var cache = CacheService.getScriptCache();
  if (cache.get('voixRemplie')) return;
  cache.put('voixRemplie', '1', 600);
  var bons = ss.getSheetByName(BONS);
  if (!bons) return;
  var cb = colsBons_(bons);
  var noms = lignesBons_(bons, cb).map(function (l) { return String(l.v[cb.livreur - 1] || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
  var row = REG_L1 + REG_CHAMPS.map(function (c) { return c[0]; }).indexOf('voixPages');
  var cell = sh.getRange(row, 2);
  var lignes = String(cell.getValue() || '').split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean);
  var cle = function (x) { return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  var deja = {};
  lignes.forEach(function (l) { deja[cle(l.split(/\s*[=:→>]+\s*/)[0])] = 1; });
  var plus = [];
  // ce que le PC dit, au départ : la ville de « Villes » (« CASA = Casa, Casablanca »), sinon le dernier mot du nom
  var rRow = REG_L1 + REG_CHAMPS.map(function (c) { return c[0]; }).indexOf('regions');
  var villes = String(sh.getRange(rRow, 2).getValue() || '').split(/\n+/).map(function (l) {
    var m = /^\s*([^=]+?)\s*=\s*(.+)$/.exec(l);
    return m ? { nom: m[1].trim(), mots: m[2].split(/[,;]/).map(cle).filter(function (w) { return w.length >= 3; }).concat([cle(m[1])]) } : null;
  }).filter(Boolean);
  var dire = function (n) {
    var k = cle(n);
    for (var i = 0; i < villes.length; i++) for (var j = 0; j < villes[i].mots.length; j++) if (k.indexOf(villes[i].mots[j]) >= 0) {
      var v = villes[i].nom; return v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();
    }
    var mots = n.split(' '); return mots[mots.length - 1];
  };
  noms.forEach(function (n) { var k = cle(n); if (k && !deja[k]) { deja[k] = 1; plus.push(n + ' = ' + dire(n)); } });
  if (!plus.length) return;
  cell.setValue(lignes.concat(plus).slice(0, 100).join('\n'));
  sh.getRange(REG_VER, 2).setValue((Number(sh.getRange(REG_VER, 2).getValue()) || 0) + 1); // les PC relisent
}

/** Les règles communes : { v: version, r: { threshold, mode, sound, voice, reminder, countServerErrors, keywords?, pages } }
 *  (null : pas de règles communes, chaque PC garde les siennes). */
function reglages_(ss) {
  var sh = regSheet_(ss);
  if (!sh) return null;
  try { voixRemplir_(ss, sh); } catch (e) { /* la voix n’est pas indispensable */ }
  var v = sh.getRange(REG_L1, 2, REG_CHAMPS.length, 1).getValues();
  var ver = Number(sh.getRange(REG_VER, 2).getValue()) || 0;
  if (!ver || v[0][0] === '' || v[0][0] === null) return null;
  var r = {
    threshold: Math.min(50, Math.max(1, parseInt(v[0][0], 10) || 3)),
    mode: /cons/i.test(String(v[1][0])) ? 'consecutive' : 'total',
    sound: oui_(v[2][0]), voice: oui_(v[3][0]), reminder: oui_(v[4][0]), countServerErrors: oui_(v[5][0]),
    pages: liste_(v[7][0], 30)
  };
  var villes = String(v[8] ? v[8][0] : '').split(/\n+/).map(function (x) { return x.replace(/\s+/g, ' ').trim().slice(0, 40000); }).filter(Boolean).slice(0, 200);
  if (villes.length) r.regions = villes; // sans villes : chaque PC garde les siennes
  var kw = liste_(v[6][0], 60);
  if (kw.length) r.keywords = kw; // sans mots : chaque PC garde les siens
  var son = String(v[9] ? v[9][0] : '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (SONS_MIS.indexOf(son) >= 0) r.misSound = son; // vide : chaque PC garde le sien
  if (v[11]) r.mika = oui_(v[11][0]);
  if (v[13]) r.voixPages = String(v[13][0] || '').split(/\n+/).map(function (x) { return x.replace(/\s+/g, ' ').trim().slice(0, 200); }).filter(Boolean).slice(0, 100);
  var sonB = String(v[12] ? v[12][0] : '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  if (SONS_BLOCK.indexOf(sonB) >= 0) r.blockSound = sonB; // vide : chaque PC garde le sien
  if (v[10]) r.noMisPages = String(v[10][0] || '').split(/\n+/).map(function (x) { return x.replace(/\s+/g, ' ').trim().slice(0, 4000); }).filter(Boolean).slice(0, 50);
  return { v: ver, r: r };
}
/** Une nouvelle version des règles : toujours plus grande que la précédente (deux changements dans la même ms). */
function versionSuivante_(sh, now) {
  var avant = Number(sh.getRange(REG_VER, 2).getValue()) || 0;
  return Math.max((now || new Date()).getTime(), avant + 1);
}
function oui_(x) { return x === true || /^(oui|yes|true|vrai|1)$/i.test(String(x == null ? '' : x).trim()); }
function liste_(x, max) {
  return String(x == null ? '' : x).split(/[\n;]+/).map(function (s) { return s.replace(/\s+/g, ' ').trim().slice(0, 80); }).filter(Boolean).slice(0, max);
}

/** Le panneau enregistre les règles de tous les PC (onglet « Réglages », créé si besoin) ; a.off : plus de règles
 *  communes (chaque PC garde ses derniers réglages et peut de nouveau les changer). */
function reglagesSet_(ss, a, now, tz) {
  var sh = regSheet_(ss) || ongletReglages_(ss);
  var quand = Utilities.formatDate(now, tz, 'dd/MM/yyyy HH:mm');
  if (a.off) {
    sh.getRange(REG_L1, 2, REG_CHAMPS.length, 1).clearContent();
    sh.getRange(REG_VER, 2).setValue('');
    sh.getRange(2, 1).setValue('Pas de règles communes depuis le ' + quand + ' : chaque PC garde ses réglages.');
    return { ok: true, sup: 1, reglages: null };
  }
  var r = a.r || {};
  var th = parseInt(r.threshold, 10);
  if (!(th >= 1 && th <= 50)) return { ok: false, sup: 1, error: 'Le nombre d’erreurs doit être entre 1 et 50.' };
  var kw = (Array.isArray(r.keywords) ? r.keywords : []).map(function (x) { return texte_(x, 80); }).filter(Boolean).slice(0, 60);
  if (!kw.length) return { ok: false, sup: 1, error: 'Gardez au moins un mot (ex. « erreur »).' };
  var pages = (Array.isArray(r.pages) ? r.pages : []).map(function (x) { return texte_(x, 80); }).filter(Boolean).slice(0, 30);
  var villes = (Array.isArray(r.regions) ? r.regions : []).map(function (x) { return texte_(x, 40000); }).filter(Boolean).slice(0, 200);
  while (villes.length && villes.join('\n').length > 49000) villes.pop(); // une cellule Google Sheets = 50 000 caractères max
  for (var c0 = 0; c0 < REG_CHAMPS.length; c0++) sh.getRange(REG_L1 + c0, 1).setValue(REG_CHAMPS[c0][1]); // onglets d’avant
  var son = SONS_MIS.indexOf(String(r.misSound || '')) >= 0 ? String(r.misSound) : '';
  var sans = (Array.isArray(r.noMisPages) ? r.noMisPages : []).map(function (x) { return texte_(x, 4000); }).filter(Boolean).slice(0, 50);
  sh.getRange(REG_L1, 2, REG_CHAMPS.length, 1).setValues([
    [th], [r.mode === 'consecutive' ? 'Consécutives' : 'Total'], [r.sound !== false], [r.voice !== false], [r.reminder !== false],
    [r.countServerErrors !== false], [kw.join('\n')], [pages.join('\n')], [villes.join('\n')], [son], [sans.join('\n')], [r.mika === true],
    [SONS_BLOCK.indexOf(String(r.blockSound || '')) >= 0 ? String(r.blockSound) : ''],
    [(Array.isArray(r.voixPages) ? r.voixPages : []).map(function (x) { return texte_(x, 200); }).filter(Boolean).slice(0, 100).join('\n')]
  ]);
  sh.getRange(REG_VER, 2).setValue(versionSuivante_(sh, now));
  sh.getRange(2, 1).setValue('Changés depuis Scan Guard (' + (texte_(a.poste, 60) || 'PC du superviseur') + ') le ' + quand + '. Chaque PC les prend dans la minute.');
  return { ok: true, sup: 1, reglages: reglages_(ss) };
}

/** L’onglet « Réglages » : titre, les 8 règles (cases à cocher pour oui / non), la version, le tableau des PC. */
function ongletReglages_(ss) {
  var sh = ss.insertSheet(REG);
  if (sh.getMaxColumns() < 5) sh.insertColumnsAfter(sh.getMaxColumns(), 5 - sh.getMaxColumns());
  sh.getRange(1, 1).setValue('Réglages de tous les PC (Scan Guard)').setFontWeight('bold');
  var t = [];
  for (var i = 0; i < REG_CHAMPS.length; i++) t.push([REG_CHAMPS[i][1]]);
  sh.getRange(REG_L1, 1, REG_CHAMPS.length, 1).setValues(t);
  sh.getRange(REG_L1 + 2, 2, 4, 1).insertCheckboxes();
  sh.getRange(REG_L1 + REG_CHAMPS.length - 1, 2).insertCheckboxes(); // « mika »
  sh.getRange(REG_VER, 1).setValue(REG_VER_TXT);
  sh.getRange(REG_PC_TITRE, 1, 1, 3).setValues([['PC', 'Règles reçues', 'Vu à']]).setFontWeight('bold');
  sh.getRange(REG_PC_TITRE, 4, 1, 2).setValues([['id', 'version']]);
  sh.hideColumns(4, 2);
  return sh;
}

/** Un PC demande les règles : { ok, rv: version (0 : pas de règles communes), reglages: { … } s’il ne les a pas }.
 *  Le tableau des PC dit lesquels ont la dernière version. */
function reglagesPc_(ss, body) {
  var reg = reglages_(ss);
  var rv = reg ? reg.v : 0;
  var v = Number(body.v) || 0;
  var pc = id_(body.pc);
  if (reg && pc) notePc_(ss, pc, texte_(body.poste, 60) || 'Poste sans nom', v, new Date(), texte_(body.version, 20));
  var out = { ok: true, rv: rv, reglages: reg && v !== rv ? reg.r : null, dev: devFor_(pc, texte_(body.poste, 60)), rsDone: rsDoneGet_(), rsOpen: rsOpenGet_() };
  // 2.2.9 : les listes d’étiquettes et de Hubs du responsable, les mêmes sur tous les PC
  try {
    var lv = Number(PropertiesService.getScriptProperties().getProperty('sgListesV')) || 0;
    out.lv = lv;
    if (lv && lv !== (Number(body.lv) || 0)) out.listes = JSON.parse(PropertiesService.getScriptProperties().getProperty('sgListes') || 'null');
  } catch (e) { /* ignore */ }
  return out;
}
/** 2.2.9 : le responsable change la liste des étiquettes (mika) ou des Hubs, ou le modèle des Hubs (sur son PC). */
function listesSet_(body) {
  var l = body.listes || {};
  var clip = function (x, n) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n); };
  var o = {
    mikaList: (Array.isArray(l.mikaList) ? l.mikaList : []).map(function (x) { return clip(x, 80); }).filter(Boolean).slice(0, 150),
    hubsList: (Array.isArray(l.hubsList) ? l.hubsList : []).slice(0, 80).map(function (h) { h = h || {}; return { nom: clip(h.nom, 60), tel: clip(h.tel, 30), ville: clip(h.ville, 40) }; }).filter(function (h) { return h.nom; }),
    hubModel: clip(l.hubModel, 20),
    hubNum: l.hubNum === true, hubNoFill: l.hubNoFill === true, printOff: l.printOff === true, histOff: l.histOff === true,
    misDelay: (typeof l.misDelay === 'number' && l.misDelay >= 0 && l.misDelay <= 60) ? Math.round(l.misDelay * 2) / 2 : null
  };
  // 2.3.1 : le son « Tit » et le volume des erreurs, choisis depuis l’application (gardés si la liste vient d’un PC)
  var prev = JSON.parse(PropertiesService.getScriptProperties().getProperty('sgListes') || 'null') || {};
  if (l.son && typeof l.son === 'object') {
    var nb = function (x, d) { x = Number(x); return isFinite(x) ? Math.max(0, Math.min(300, Math.round(x / 10) * 10)) : d; };
    o.son = { on: l.son.on !== false, vol: nb(l.son.vol, 150), kind: ['sonicod', 'video', 'clair', 'cristal', 'rapide', 'douchette', 'douchette1', 'caisse', 'aigu', 'ding'].indexOf(String(l.son.kind)) >= 0 ? String(l.son.kind) : 'sonicod', err: nb(l.son.err, 100), v: Date.now() };
  } else if (prev.son) o.son = prev.son;
  if (l.rs && typeof l.rs === 'object') { // 2.3.3 : rappel vocal des « Rescannez-les » oubliés
    var ev = Number(l.rs.every); ev = isFinite(ev) ? Math.max(0.5, Math.min(30, Math.round(ev * 2) / 2)) : 2;
    o.rs = { on: l.rs.on !== false, every: ev, txt: clip(l.rs.txt, 200) };
  } else if (prev.rs) o.rs = prev.rs;
  if (l.misDelay == null && prev.misDelay != null && l.keepDelay !== false) o.misDelay = prev.misDelay;
  var json = JSON.stringify(o);
  if (json.length > 8500) return { ok: false, error: 'Listes trop longues' };
  var v = Date.now();
  PropertiesService.getScriptProperties().setProperties({ sgListes: json, sgListesV: String(v) });
  return { ok: true, lv: v };
}

/** Le tableau des PC de l’onglet « Réglages » : une ligne par PC (réécrite quand sa version change, ou toutes les 10 min). */
function notePc_(ss, pc, poste, v, now, ver) {
  var sh = regSheet_(ss);
  if (!sh) return;
  var lk = LockService.getScriptLock(); // 2.4.1 : deux demandes en même temps ne créent plus deux lignes du même PC
  try { lk.waitLock(10000); } catch (e) { return; }
  try { notePcIn_(sh, pc, poste, v, now, ver || ''); } finally { lk.releaseLock(); }
}
function notePcIn_(sh, pc, poste, v, now, ver) {
  var last = Math.max(sh.getLastRow(), REG_PC_L1 - 1);
  var rows = last >= REG_PC_L1 ? sh.getRange(REG_PC_L1, 1, last - REG_PC_L1 + 1, 6).getValues() : [];
  var row = 0;
  var dup = [];
  for (var i = 0; i < rows.length; i++) if (String(rows[i][3]) === pc) { if (!row) row = REG_PC_L1 + i; else dup.push(REG_PC_L1 + i); }
  if (dup.length) { for (var d = dup.length - 1; d >= 0; d--) sh.deleteRow(dup[d]); last -= dup.length; } // 2.4.1 : doublons effacés
  var rv = Number(sh.getRange(REG_VER, 2).getValue()) || 0;
  var etat = v && v === rv ? '✓ à jour' : '⏳ pas encore';
  if (row) {
    var old = rows[row - REG_PC_L1];
    var vu = old[2] instanceof Date ? old[2].getTime() : 0;
    if (Number(old[4]) === v && String(old[0]) === poste && String(old[1]) === etat && String(old[5] || '') === ver && now.getTime() - vu < REG_PC_NOTE_MIN * 60000) return;
  } else {
    row = Math.max(last + 1, REG_PC_L1);
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 20);
  }
  sh.getRange(row, 1, 1, 6).setValues([[poste, etat, now, pc, v, ver]]); // 2.4.2 : F = version de Scan Guard
  sh.getRange(row, 3).setNumberFormat('dd/MM HH:mm');
}

/** Pour le panneau : chaque PC qui a demandé les règles, à jour ou pas. */
function reglagesPcs_(ss, reg, now) {
  var sh = regSheet_(ss);
  if (!sh || !reg) return [];
  var last = sh.getLastRow();
  if (last < REG_PC_L1) return [];
  var v = sh.getRange(REG_PC_L1, 1, last - REG_PC_L1 + 1, 6).getValues();
  var out = [], devs = devGet_(), seen = {};
  for (var i = 0; i < v.length && out.length < 100; i++) {
    if (!v[i][3]) continue;
    var t = v[i][2] instanceof Date ? v[i][2].getTime() : null;
    var id0 = String(v[i][3]);
    if (seen[id0] != null) { var o0 = out[seen[id0]]; if ((t || 0) > (o0.vu || 0)) out.splice(seen[id0], 1, null); else continue; } // 2.4.1 : un PC = une ligne
    seen[id0] = out.length;
    out.push({ id: String(v[i][3]), poste: String(v[i][0] || ''), ajour: Number(v[i][4]) === reg.v, vu: t, age: t ? Math.round((now.getTime() - t) / 1000) : null, dev: devs[String(v[i][3])] || devs[devNameKey_(v[i][0])] || {}, ver: String(v[i][5] || '') });
  }
  out = out.filter(function (x) { return x; });
  return out;
}

// ---------------------------------------------------------------- panneau du superviseur (Scan Guard)

/** La clé superviseur (Installation!B16, plage nommée CLE_SUPERVISEUR) : seul le PC du superviseur l’a.
 *  Pas de clé dans le Sheet, ou la même que celle des PC : le panneau ne marche pas (rien n’est ouvert à tous). */
function superviseur_(ss, body, cleSecrete) {
  var r = ss.getRangeByName('CLE_SUPERVISEUR');
  var attendue = r ? String(r.getValue()).trim() : '';
  if (!attendue) return { ok: false, sup: 0, error: 'Le Google Sheet n’a pas de clé superviseur : onglet Installation, cellule B16 (plage nommée CLE_SUPERVISEUR).' };
  if (attendue === cleSecrete) return { ok: false, sup: 0, error: 'La clé superviseur doit être différente de la clé secrète des PC (Installation, B3).' };
  if (String(body.superviseur || '').trim() !== attendue) return { ok: false, sup: 0, error: 'Clé superviseur incorrecte (onglet Installation, cellule B16).' };
  return null;
}

/** Tous les bons ouverts, comme l’onglet « Bons ouverts », et les bons expédiés aujourd’hui (onglet Historique). */
function superBons_(ss) {
  var sh = ongletBons_(ss, true);
  var c = colsBons_(sh);
  var tz = ss.getSpreadsheetTimeZone();
  var now = new Date();
  var l = nettoyerBons_(sh, now, tz, c);
  var cfg = autoConfig_(ss);
  var slot = slotActuel_(cfg, now, tz);
  if (slot && autoBons_(sh, c, cfg, slot, now, false, null, l)) l = lignesBons_(sh, c); // des cases ont changé : relire
  var bons = [];
  for (var i = 0; i < l.length && bons.length < 200; i++) bons.push(ligneSup_(l[i], c, now, slot));
  var reg = reglages_(ss);
  return { ok: true, sup: 1, script: SCRIPT, t: now.getTime(), fermerOk: !!(c.fermer && c.erreurs && c.afermer), bons: bons, expedies: bonsDuJour_(ss, now, tz),
    auto: autoInfo_(cfg, now, tz), reglages: reg, pcs: reglagesPcs_(ss, reg, now) };
}

/** Une ligne de « Bons ouverts » pour le panneau. */
function ligneSup_(l, c, now, slot) {
  var vu = v_(l, c, 'vu');
  var info = c.erreurs ? jsonOu_(v_(l, c, 'erreurs')) : null;
  var fer = !!c.fermer && v_(l, c, 'fermer') === true;
  var demande = fer && c.afermer ? jsonOu_(v_(l, c, 'afermer')) : null;
  var etat = String(v_(l, c, 'etat') || '');
  var colis = v_(l, c, 'colis');
  var age = vu instanceof Date ? Math.max(0, Math.round(age_(vu, now))) : null;
  return {
    pc: String(v_(l, c, 'pc')), onglet: String(v_(l, c, 'onglet')),
    poste: String(v_(l, c, 'poste') || ''), livreur: String(v_(l, c, 'livreur') || ''),
    colis: typeof colis === 'number' ? colis : (colis === '?' ? '?' : null),
    vu: vu instanceof Date ? vu.getTime() : null, age: age, muet: age === null || age > BON_MUET_S,
    etat: etat, expedier: v_(l, c, 'exp') === true, fermer: fer,
    peut: !!(info && info.v), // ce PC sait fermer ses erreurs d’ici (v1.7.8.5+)
    erreurs: listeErreurs_(info && info.e),
    afermer: demande && Array.isArray(demande.ids) ? demande.ids.slice(0, 50).map(id_) : [],
    vide: etat.indexOf('⚪') === 0, fait: fait_(etat),
    auto: autoEtat_(c.auto ? jsonOu_(v_(l, c, 'auto')) : null, slot)
  };
}

/** Pour le panneau : la fermeture automatique attend ce bon (l’agent scanne), l’a laissé ouvert (erreurs), ou l’a envoyé. */
function autoEtat_(a, slot) {
  if (!a || !slot) return null;
  if (AUTO_CALME_MIN > 0 && a.r === 'attente' && a.h === slot.h && a.s !== slot.key) return { r: 'attente', h: slot.h };
  if (a.s === slot.key && (a.r === 'laisse' || a.r === 'fait')) return { r: a.r, h: slot.h };
  return null;
}

/** Une action du panneau : la même chose que cocher (ou décocher) la case dans « Bons ouverts ».
 *  a = { pc, onglet, quoi: 'fermer' | 'expedier', valeur: true | false, ids: [id, …] (fermer : seulement ces erreurs) } */
function superAction_(ss, a) {
  var now0 = new Date();
  var tz0 = ss.getSpreadsheetTimeZone();
  if (a.quoi === 'config') return autoConfigSet_(ss, a, now0, tz0);
  if (a.quoi === 'reglages') return reglagesSet_(ss, a, now0, tz0);
  if (a.quoi === 'tous') return tousLesBons_(ss, now0, tz0);
  var pc = id_(a.pc);
  var onglet = id_(a.onglet);
  var k = a.quoi === 'fermer' ? 'fermer' : a.quoi === 'expedier' ? 'exp' : '';
  if (!pc || !onglet || !k) return { ok: false, sup: 1, error: 'Action inconnue.' };
  var sh = ongletBons_(ss, true);
  var c = colsBons_(sh);
  var now = new Date();
  nettoyerBons_(sh, now, ss.getSpreadsheetTimeZone(), c);
  var l = trouverBon_(sh, pc, onglet, c);
  if (!l) return { ok: false, sup: 1, parti: true, error: 'Ce bon n’est plus dans « Bons ouverts » (expédié, vidé, ou page fermée).' };
  if (!c[k]) return { ok: false, sup: 1, error: 'La colonne « Fermer les erreurs » manque : elle arrive au prochain bon envoyé par un PC.' };
  var valeur = a.valeur !== false;
  var choisis = null;
  if (k === 'fermer' && valeur && Array.isArray(a.ids) && a.ids.length) {
    choisis = [];
    for (var i = 0; i < a.ids.length && choisis.length < 50; i++) { var x = id_(a.ids[i]); if (x && choisis.indexOf(x) < 0) choisis.push(x); }
    // une fermeture déjà demandée et pas encore faite par le PC : on ajoute à la demande, on ne la remplace pas
    var deja = v_(l, c, 'fermer') === true && c.afermer ? jsonOu_(v_(l, c, 'afermer')) : null;
    if (deja && Array.isArray(deja.ids)) {
      for (var j = 0; j < deja.ids.length && choisis.length < 50; j++) { var y = id_(deja.ids[j]); if (y && choisis.indexOf(y) < 0) choisis.push(y); }
    }
    if (!choisis.length) choisis = null;
  }
  sh.getRange(l.row, c[k]).setValue(valeur);
  var r = caseBon_(sh, c, l.row, k === 'exp', k === 'fermer', now, choisis);
  var apres = trouverBon_(sh, pc, onglet, c);
  r.sup = 1;
  r.bon = apres ? ligneSup_(apres, c, now, null) : null;
  return r;
}

/** « Expédier tous les bons maintenant » : chaque bon ouvert dont le PC répond part, avec la règle de B20 pour les
 *  erreurs. Réponse : combien sont partis, laissés (erreurs), vides, PC qui ne répondent pas. */
function tousLesBons_(ss, now, tz) {
  var sh = ongletBons_(ss, true);
  var c = colsBons_(sh);
  nettoyerBons_(sh, now, tz, c);
  if (!c.auto) return { ok: false, sup: 1, error: 'La colonne « Auto » manque : elle arrive au prochain bon envoyé par un PC.' };
  var cfg = autoConfig_(ss);
  var bilan = { n: 0, laisses: 0, vides: 0, muets: 0 };
  autoBons_(sh, c, cfg, { key: 'tous ' + now.getTime(), h: 'tous', t: now.getTime() }, now, true, bilan);
  return { ok: true, sup: 1, bilan: bilan, erreurs: cfg.erreurs };
}

/** Les bons expédiés aujourd’hui sur tous les PC (lignes « Bon » de l’Historique), les plus récents d’abord. */
function bonsDuJour_(ss, now, tz) {
  var sh = ss.getSheetByName(ONGLET);
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  var n = Math.min(800, last - 1);
  var v = sh.getRange(last - n + 1, 1, n, 8).getValues();
  var jour = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var out = [];
  for (var i = 0; i < v.length; i++) {
    var t = v[i][0];
    if (String(v[i][1]) !== TYPES.bon || !(t instanceof Date)) continue;
    if (Utilities.formatDate(t, tz, 'yyyy-MM-dd') !== jour) continue;
    out.push({ t: t.getTime(), msg: String(v[i][3] || '').slice(0, 200), livreur: String(v[i][4] || ''), page: String(v[i][5] || ''), poste: String(v[i][7] || '') });
  }
  out.sort(function (a, b) { return b.t - a.t; });
  return out.slice(0, 40);
}

// ---------------------------------------------------------------- outils

/** La colonne K « Impressions » existe (ajoutée une fois si la feuille n’a que 10 colonnes). */
function colonneImpressions_(sh) {
  if (sh.getMaxColumns() < COLONNE_IMPR) sh.insertColumnsAfter(sh.getMaxColumns(), COLONNE_IMPR - sh.getMaxColumns());
  var titre = sh.getRange(1, COLONNE_IMPR);
  if (!String(titre.getValue())) titre.setValue('Impressions');
}

/** nb_print : un nombre (0 à 99 999), sinon case vide. */
function impressions_(v) {
  if (v === null || v === undefined || v === '') return '';
  var n = Number(v);
  return isFinite(n) && n >= 0 && n < 100000 ? Math.floor(n) : '';
}

function type_(ev) {
  if (ev.type === 'error' && ev.kind === 'double') return 'Double';
  return TYPES[ev.type] || String(ev.type || '—');
}

/** Texte court, et jamais interprété comme une formule. */
function texte_(v, max) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function reponse_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------- v2.2.9 : combien de fois chaque étiquette est imprimée
var ONGLET_IMPR = 'Impressions';
/** Une ligne par étiquette imprimée : Date, Heure, Type (Étiquette / Hub), Nom, Copies, Format, Comment, PC. */
function imprLog_(ss, body) {
  var cache = CacheService.getScriptCache();
  var donnee = String(body.key || '').trim();
  var attendue = cache.get('sgcle');
  if (attendue === null || (attendue && donnee !== attendue)) {
    var r = ss.getRangeByName('CLE_SECRETE');
    attendue = r ? String(r.getValue()).trim() : '';
    cache.put('sgcle', attendue, 300);
  }
  if (attendue && donnee !== attendue) return { ok: false, error: 'Clé secrète incorrecte' };
  var list = Array.isArray(body.list) ? body.list.slice(0, 60) : [];
  if (!list.length) return { ok: true, n: 0 };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = ss.getSheetByName(ONGLET_IMPR);
    if (!sh) {
      sh = ss.insertSheet(ONGLET_IMPR);
      sh.getRange(1, 1, 1, 8).setValues([['Date', 'Heure', 'Type', 'Nom', 'Copies', 'Format', 'Comment', 'PC']]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    var tz = ss.getSpreadsheetTimeZone(), now = new Date();
    var d = Utilities.formatDate(now, tz, 'dd/MM/yyyy'), h = Utilities.formatDate(now, tz, 'HH:mm:ss');
    var type = body.kind === 'hub' ? 'Hub' : 'Étiquette';
    var fmt = { t38: '38×25', '100': '100×100' }[String(body.fmt || '')] || texte_(body.fmt, 20);
    var how = body.how === 'auto' ? 'Auto (bon fermé)' : 'Imprimer';
    var rows = list.map(function (x) { return [d, h, type, texte_(x && x.n, 80), Math.max(1, Math.min(99, Number(x && x.c) || 1)), fmt, how, texte_(body.poste, 80)]; });
    var last = sh.getLastRow();
    sh.getRange(last + 1, 1, rows.length, 2).setNumberFormat('@'); // the date stays as written
    sh.getRange(last + 1, 1, rows.length, 8).setValues(rows);
    return { ok: true, n: rows.length };
  } finally { lock.releaseLock(); }
}

/** 2.2.9 : l’historique des étiquettes imprimées (tous les PC), du jour d1 au jour d2 (« aaaa-mm-jj », vide = sans limite).
 *  Il reste dans le Google Sheet même si l’extension est enlevée puis remise. */
function impressionsLire_(ss, body) {
  var cache = CacheService.getScriptCache();
  var donnee = String(body.key || '').trim();
  var attendue = cache.get('sgcle');
  if (attendue === null || (attendue && donnee !== attendue)) {
    var r = ss.getRangeByName('CLE_SECRETE');
    attendue = r ? String(r.getValue()).trim() : '';
    cache.put('sgcle', attendue, 300);
  }
  if (attendue && donnee !== attendue) return { ok: false, error: 'Clé secrète incorrecte' };
  var sh = ss.getSheetByName(ONGLET_IMPR);
  if (!sh || sh.getLastRow() < 2) return { ok: true, rows: [] };
  var n = sh.getLastRow() - 1, max = 20000, from = Math.max(2, sh.getLastRow() - max + 1);
  var v = sh.getRange(from, 1, sh.getLastRow() - from + 1, 8).getDisplayValues();
  var d1 = String(body.d1 || ''), d2 = String(body.d2 || '');
  var iso = function (d) { var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(d).trim()); return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : ''; };
  var out = [];
  for (var i = 0; i < v.length; i++) {
    var j = iso(v[i][0]);
    if (!j || (d1 && j < d1) || (d2 && j > d2)) continue;
    out.push([j, v[i][1], v[i][2], v[i][3], v[i][4], v[i][5], v[i][6], v[i][7]]);
  }
  if (out.length > 8000) out = out.slice(-8000);
  return { ok: true, rows: out, n: n };
}

// 2.2.9 : l’onglet « Historique » garde seulement les 15 derniers jours (sinon le Google Sheet devient lourd et lent).
var HIST_JOURS = 15;
/** Une fois toutes les 6 heures au plus : enlève les lignes de plus de 15 jours, où qu’elles soient dans l’onglet
 *  (même si l’onglet a été trié autrement), par blocs (rapide). Renvoie le nombre de lignes enlevées. */
function historiqueNettoyer_(sh, force) {
  var cache = CacheService.getScriptCache();
  if (!force && cache.get('sghistNet')) return 0;
  cache.put('sghistNet', '1', 6 * 3600);
  var last = sh.getLastRow();
  if (last < 3) return 0;
  var limite = Date.now() - HIST_JOURS * 86400000;
  var dates = sh.getRange(2, 1, last - 1, 1).getValues();
  var vieux = function (d) {
    var t = d instanceof Date ? d.getTime() : NaN;
    if (isNaN(t)) { // une date écrite en texte : « 09/10/2026 14:05 »
      var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(d || '').trim());
      if (m) t = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
    }
    return !isNaN(t) && t < limite;
  };
  var blocs = [], debut = -1;
  for (var i = 0; i <= dates.length; i++) {
    var v = i < dates.length && vieux(dates[i][0]);
    if (v && debut < 0) debut = i;
    if (!v && debut >= 0) { blocs.push([debut + 2, i - debut]); debut = -1; }
  }
  var n = 0;
  for (var b = blocs.length - 1; b >= 0; b--) { // du bas vers le haut : les numéros de ligne restent justes
    var r = blocs[b][0], k = blocs[b][1];
    if (r === 2 && k >= sh.getLastRow() - 1) k = sh.getLastRow() - 2; // toujours au moins une ligne sous les titres
    if (k > 0) { sh.deleteRows(r, k); n += k; }
  }
  return n;
}
/** À lancer à la main dans Apps Script (▶ Exécuter) pour nettoyer tout de suite l’onglet « Historique ». */
function nettoyerHistoriqueMaintenant() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ONGLET);
  if (!sh) return 'Onglet « ' + ONGLET + ' » introuvable';
  var n = historiqueNettoyer_(sh, true);
  var msg = n + ' ligne(s) de plus de ' + HIST_JOURS + ' jours enlevée(s).';
  try { SpreadsheetApp.getActiveSpreadsheet().toast(msg, 'Scan Guard', 8); } catch (e) { /* ignore */ }
  Logger.log(msg);
  return msg;
}

// ---------------------------------------------------------------- 2.3.0 : changer le livreur d’une commande depuis le téléphone
// L’application demande (tracking → livreur) ; le PC du bureau (Scan Guard, compte manager) le fait dans Sonicod toutes
// les quelques secondes et dit si c’est fait. Il envoie aussi la liste des livreurs et des commandes « Sans Driver ».
var LIV_MAX = 60;
function livJobs_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('sgLivJobs') || '[]') || []; } catch (e) { return []; } }
function livJobsSet_(l) {
  l = l.slice(-LIV_MAX);
  var json = JSON.stringify(l);
  while (json.length > 8500 && l.length) { l.shift(); json = JSON.stringify(l); }
  PropertiesService.getScriptProperties().setProperty('sgLivJobs', json);
}
function cleOk_(ss, body) {
  var cache = CacheService.getScriptCache();
  var donnee = String(body.key || '').trim();
  var attendue = cache.get('sgcle');
  if (attendue === null || (attendue && donnee !== attendue)) {
    var r = ss.getRangeByName('CLE_SECRETE');
    attendue = r ? String(r.getValue()).trim() : '';
    cache.put('sgcle', attendue, 300);
  }
  return !attendue || donnee === attendue;
}
/** Le PC du bureau : livPoll (les demandes à faire), livFait (le résultat d’une demande), livData (livreurs + sans livreur). */
function livBureau_(ss, body) {
  if (!cleOk_(ss, body)) return { ok: false, error: 'Clé secrète incorrecte' };
  var cache = CacheService.getScriptCache(), now = Date.now();
  cache.put('sglivVu', String(now), 21600);
  cache.put('sglivPoste', texte_(body.poste, 60), 21600);
  if (body.action === 'livData') {
    var d = { t: now, drivers: [], sans: [] };
    var dr = Array.isArray(body.drivers) ? body.drivers.slice(0, 400) : [];
    for (var i = 0; i < dr.length; i++) { var x = dr[i] || {}; var id = id_(x.id); if (id) d.drivers.push({ id: id, n: texte_(x.n, 60) }); }
    var sa = Array.isArray(body.sans) ? body.sans.slice(0, 300) : [];
    for (var j = 0; j < sa.length; j++) { var o = sa[j] || {}; d.sans.push({ t: texte_(o.t, 30), v: texte_(o.v, 40), c: texte_(o.c, 40), p: texte_(o.p, 20), x: texte_(o.x, 10), s: texte_(o.s, 40), d: texte_(o.d, 30) }); }
    var json = JSON.stringify(d);
    if (json.length > 95000) { d.sans = d.sans.slice(0, 150); json = JSON.stringify(d); }
    cache.put('sglivData', json, 21600);
    cache.remove('sglivWant');
    return { ok: true, n: d.sans.length };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var l = livJobs_();
    if (body.action === 'livFait') {
      var k = id_(body.id);
      for (var m = 0; m < l.length; m++) if (l[m].id === k) {
        l[m].etat = body.ok ? 'fait' : 'erreur';
        l[m].msg = texte_(body.msg, 160);
        if (body.avant) l[m].avant = texte_(body.avant, 60);
        l[m].fini = now;
      }
      livJobsSet_(l);
      return { ok: true };
    }
    // livPoll : les demandes en attente (une demande prise depuis plus de 2 min est redonnée)
    var todo = [];
    for (var n = 0; n < l.length; n++) {
      var jb = l[n];
      if (jb.etat === 'attente' || (jb.etat === 'encours' && now - (jb.pris || 0) > 120000)) { jb.etat = 'encours'; jb.pris = now; todo.push({ id: jb.id, tracking: jb.tracking, driver: jb.driver, dn: jb.dn }); }
    }
    if (todo.length) livJobsSet_(l);
    return { ok: true, jobs: todo.slice(0, 10), want: !!cache.get('sglivWant') };
  } finally { lock.releaseLock(); }
}
/** L’application : livEtat (tout), livChanger (a.tracking, a.driver, a.dn), livSans (redemander la liste), livOubli (effacer les faits). */
function livApp_(a, now) {
  var cache = CacheService.getScriptCache();
  var t = now.getTime();
  if (a.quoi === 'livChanger') {
    var tr = String(a.tracking || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
    var dr = id_(a.driver);
    if (!tr || !dr) return { ok: false, error: 'Tracking ou livreur manquant.' };
    var l = livJobs_(); // (le verrou est déjà pris par l’action « app »)
    l.push({ id: 'j' + t.toString(36) + Math.floor(Math.random() * 1296).toString(36), t: t, tracking: tr, driver: dr, dn: texte_(a.dn, 60), etat: 'attente' });
    livJobsSet_(l);
  }
  if (a.quoi === 'livSans') cache.put('sglivWant', '1', 3600);
  if (a.quoi === 'livOubli') {
    livJobsSet_(livJobs_().filter(function (j) { return j.etat === 'attente' || j.etat === 'encours'; }));
  }
  var data = null;
  try { data = JSON.parse(cache.get('sglivData') || 'null'); } catch (e) { data = null; }
  var vu = Number(cache.get('sglivVu')) || 0;
  return { ok: true, t: t, bureau: { vu: vu, ok: vu && t - vu < 60000, poste: cache.get('sglivPoste') || '' },
    drivers: data ? data.drivers : [], sans: data ? data.sans : [], sansAt: data ? data.t : 0, jobs: livJobs_().slice(-40).reverse() };
}

// ---------------------------------------------------------------- 2.3.0 : « Bons expédiés » — les colis de chaque bon (Excel de l’application)
var ONGLET_BONS_EXP = 'Bons expédiés';
var BONS_EXP_JOURS = 30;
function ongletBonsExp_(ss) {
  var sh = ss.getSheetByName(ONGLET_BONS_EXP);
  if (!sh) {
    sh = ss.insertSheet(ONGLET_BONS_EXP);
    sh.getRange(1, 1, 1, 9).setValues([['Date', 'Heure', 'Livreur', 'Page', 'PC', 'Colis', 'Trackings', 'ID', 'Détail (ne pas modifier)']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
/** Un PC : le bon de ce livreur est parti, voici ses colis. Une ligne par bon (le même envoi deux fois : une seule ligne). */
function bonListeAjout_(ss, body) {
  var b = body.bon || {};
  var id = id_(b.id);
  var l = Array.isArray(b.colis) ? b.colis.slice(0, 800) : [];
  if (!id || !l.length) return { ok: false, error: 'Bon vide' };
  var colis = [];
  for (var i = 0; i < l.length; i++) {
    var x = l[i] || {};
    var c = String(x.c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
    if (!c) continue;
    var o = { c: c, t: Number(x.t) || 0 };
    ['v', 'n', 'p', 'x', 's'].forEach(function (k) { if (x[k]) o[k] = texte_(x[k], 60); });
    colis.push(o);
  }
  if (!colis.length) return { ok: false, error: 'Bon vide' };
  var sh = ongletBonsExp_(ss);
  var last = sh.getLastRow();
  if (last >= 2) {
    var n = Math.min(300, last - 1);
    var ids = sh.getRange(last - n + 1, 8, n, 1).getValues();
    for (var j = 0; j < ids.length; j++) if (String(ids[j][0]) === id) return { ok: true, deja: true };
  }
  var json = JSON.stringify(colis);
  if (json.length > 49000) json = JSON.stringify(colis.map(function (o) { return { c: o.c, t: o.t, v: o.v }; }));
  if (json.length > 49000) json = JSON.stringify(colis.map(function (o) { return { c: o.c }; }));
  var tz = ss.getSpreadsheetTimeZone();
  var t = new Date(Number(b.t) || Date.now());
  var trk = colis.map(function (o) { return o.c; }).join(', ');
  if (trk.length > 49000) trk = trk.slice(0, 49000);
  sh.getRange(sh.getLastRow() + 1, 1, 1, 9).setValues([[Utilities.formatDate(t, tz, 'dd/MM/yyyy'), Utilities.formatDate(t, tz, 'HH:mm:ss'), texte_(b.livreur, 80), texte_(b.page, 60), texte_(body.poste, 60), colis.length, trk, id, json]]);
  bonsExpNettoyer_(sh, tz);
  return { ok: true, n: colis.length };
}
function bonsExpNettoyer_(sh, tz) {
  var cache = CacheService.getScriptCache();
  if (cache.get('sgbexpNet')) return;
  cache.put('sgbexpNet', '1', 6 * 3600);
  var last = sh.getLastRow();
  if (last < 3) return;
  var v = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
  var lim = Date.now() - BONS_EXP_JOURS * 86400000, n = 0;
  for (var i = 0; i < v.length; i++) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v[i][0]);
    if (!m || new Date(+m[3], +m[2] - 1, +m[1]).getTime() >= lim) break;
    n++;
  }
  if (n) sh.deleteRows(2, n);
}
/** L’application : les bons expédiés d’un jour (a.jour = 'yyyy-MM-dd', sinon aujourd’hui), sans leurs colis. */
function bonsExpLire_(ss, a, now, tz) {
  var jour = /^\d{4}-\d{2}-\d{2}$/.test(String(a.jour || '')) ? String(a.jour) : Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var p = jour.split('-'), cible = p[2] + '/' + p[1] + '/' + p[0];
  var sh = ss.getSheetByName(ONGLET_BONS_EXP);
  var out = [];
  if (sh && sh.getLastRow() >= 2) {
    var last = sh.getLastRow(), n = Math.min(4000, last - 1);
    var v = sh.getRange(last - n + 1, 1, n, 8).getDisplayValues();
    for (var i = v.length - 1; i >= 0 && out.length < 300; i--) {
      if (v[i][0] !== cible) continue;
      out.push({ id: v[i][7], heure: v[i][1], livreur: v[i][2], page: v[i][3], poste: v[i][4], n: Number(v[i][5]) || 0 });
    }
  }
  return { ok: true, jour: jour, bons: out };
}
/** L’application : les colis d’un bon (pour son Excel). */
function bonListeLire_(ss, a) {
  var id = id_(a.id);
  var sh = ss.getSheetByName(ONGLET_BONS_EXP);
  if (!id || !sh || sh.getLastRow() < 2) return { ok: false, error: 'Bon introuvable' };
  var last = sh.getLastRow(), n = Math.min(4000, last - 1);
  var ids = sh.getRange(last - n + 1, 8, n, 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) !== id) continue;
    var row = sh.getRange(last - n + 1 + i, 1, 1, 9).getDisplayValues()[0];
    var colis = [];
    try { colis = JSON.parse(row[8] || '[]'); } catch (e) { colis = String(row[6] || '').split(/\s*,\s*/).filter(String).map(function (c) { return { c: c }; }); }
    return { ok: true, bon: { id: id, date: row[0], heure: row[1], livreur: row[2], page: row[3], poste: row[4], colis: colis } };
  }
  return { ok: false, error: 'Bon introuvable' };
}



/** 2.4.0 : les réglages propres à chaque appareil (PC ou iPhone), choisis dans l’application. */
function devGet_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('sgDevices') || '{}') || {}; } catch (e) { return {}; }
}


/** 2.4.3 : un colis « à rescanner » rescanné sur UN appareil (PC ou iPhone) est retiré de la liste de TOUS. */
function rsPartage_(lignes) {
  var faits = {}, refus = {};
  for (var i = 0; i < lignes.length; i++) {
    var k0 = String(lignes[i][2] || '').toUpperCase();
    if (!k0) continue;
    if (lignes[i][1] === TYPES.rescan_ok) faits[k0] = lignes[i][0].getTime();
    if (lignes[i][1] === TYPES.blocked_scan) refus[k0] = lignes[i][0].getTime();
  }
  var codes = Object.keys(faits);
  var p = PropertiesService.getScriptProperties();
  // the colis refused (somewhere) and not rescanned yet — the other devices clear them when they scan them
  var op = {};
  try { op = JSON.parse(p.getProperty('sgRsOpen') || '{}') || {}; } catch (e) { op = {}; }
  var lim0 = Date.now() - 86400000;
  for (var o0 in op) if (op[o0] < lim0) delete op[o0];
  Object.keys(refus).forEach(function (k) { op[k] = Math.max(op[k] || 0, refus[k]); });
  codes.forEach(function (k) { if (op[k] && op[k] <= faits[k] + 60000) delete op[k]; });
  if (Object.keys(refus).length || codes.length) p.setProperty('sgRsOpen', JSON.stringify(op));
  if (!codes.length) return;
  var d = {};
  try { d = JSON.parse(p.getProperty('sgRsDone') || '{}') || {}; } catch (e) { d = {}; }
  var lim = Date.now() - 2 * 86400000;
  for (var c in d) if (d[c] < lim) delete d[c];
  codes.forEach(function (k) { d[k] = Math.max(d[k] || 0, faits[k]); });
  var ks = Object.keys(d);
  if (ks.length > 600) { ks.sort(function (a, b) { return d[a] - d[b]; }); ks.slice(0, ks.length - 600).forEach(function (k) { delete d[k]; }); }
  p.setProperty('sgRsDone', JSON.stringify(d));
}
function rsDoneGet_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('sgRsDone') || '{}') || {}; } catch (e) { return {}; }
}
function rsOpenGet_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('sgRsOpen') || '{}') || {}; } catch (e) { return {}; }
}
function devNameKey_(poste) { var n = String(poste || '').trim().toUpperCase(); return n ? 'nom:' + n : ''; }
function devFor_(pc, poste) { // the PC's own réglages, else those set for its name
  var all = devGet_();
  return all[pc] || all[devNameKey_(poste)] || {};
}
