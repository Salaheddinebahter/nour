/* نور — app logic */
(function () {
  'use strict';

  var DATA = window.NOUR_DATA_BASE || '';
  var $view = document.getElementById('view');
  var $toast = document.getElementById('toast');
  var $sheet = document.getElementById('sheet');
  var $sheetBody = document.getElementById('sheet-body');
  var mem = {};

  var LS = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(k);
        return v == null ? d : JSON.parse(v);
      } catch (e) {
        return (k in mem) ? mem[k] : d;
      }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { mem[k] = v; }
    }
  };

  var HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة',
    'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
  var PRAYER_NAMES = { fajr: 'الفجر', sunrise: 'الشروق', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
  var PRAYER_ORDER = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
  var PRAYER_COUNT = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

  var state = {
    tab: 'prayer',
    sub: null,
    loc: LS.get('nour.loc', { name: 'الدار البيضاء', lat: 33.5731, lng: -7.5898 }),
    method: LS.get('nour.method', 'habous'),
    asr: LS.get('nour.asr', 1),
    heading: null,
    quran: null,
    adhkar: null,
    cities: null,
    hadith: {},
    tasbih: LS.get('nour.tasbih', { name: 'سبحان الله', count: 0, total: 0, target: 33, saved: [] })
  };

  /* ---------------- helpers ---------------- */
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* Arabic-aware normalisation so search ignores diacritics and alef/ya/ta-marbuta variants */
  var HARAKAT = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
  function norm(s) {
    return String(s).replace(HARAKAT, '')
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647');
  }
  function fmtTime(h) {
    if (isNaN(h)) return '—';
    var m = Math.round(h * 60);
    return pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);
  }
  function tz(d) { return -d.getTimezoneOffset() / 60; }
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { $toast.classList.remove('show'); }, 1900);
  }
  function vibrate(ms) {
    try {
      if (window.Android && window.Android.vibrate) { window.Android.vibrate(ms); return; }
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch (e) {}
  }
  function shareText(text) {
    try {
      if (window.Android && window.Android.share) { window.Android.share(text); return; }
    } catch (e) {}
    if (navigator.share) {
      navigator.share({ text: text }).catch(function () {});
      return;
    }
    copyText(text);
  }
  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast('تم النسخ'); }, function () { toast('تعذر النسخ'); });
        return;
      }
    } catch (e) {}
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('تم النسخ'); } catch (e) { toast('تعذر النسخ'); }
    document.body.removeChild(ta);
  }
  function hijri(d) {
    try {
      var parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(d);
      function g(t) { for (var i = 0; i < parts.length; i++) if (parts[i].type === t) return parts[i].value; return ''; }
      var y = g('year').replace(/[^0-9]/g, '');
      var m = parseInt(g('month').replace(/[^0-9]/g, ''), 10);
      var day = g('day').replace(/[^0-9]/g, '');
      if (!y || !m) return '';
      return day + ' ' + HIJRI_MONTHS[m - 1] + ' ' + y + ' هـ';
    } catch (e) { return ''; }
  }
  function loadJSON(name) {
    return fetch(DATA + name).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    });
  }
  function sheet(title, html, onMount) {
    $sheetBody.innerHTML = '<h3>' + esc(title) + '</h3>' + html;
    $sheet.hidden = false;
    if (onMount) onMount($sheetBody);
  }
  function closeSheet() { $sheet.hidden = true; $sheetBody.innerHTML = ''; }
  document.querySelector('.sheet-bg').addEventListener('click', closeSheet);

  /* ---------------- prayer ---------------- */
  function params() {
    var p = Prayer.METHODS[state.method] || Prayer.METHODS.habous;
    var out = {};
    for (var k in p) out[k] = p[k];
    out.asr = state.asr;
    return out;
  }
  function timesFor(date) {
    return Prayer.compute(date, state.loc.lat, state.loc.lng, tz(date), params());
  }
  function nextPrayerInfo() {
    var now = new Date();
    var today = timesFor(now);
    var tomorrowDate = new Date(now.getTime() + 86400000);
    var tomorrow = timesFor(tomorrowDate);
    var h = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    for (var i = 0; i < PRAYER_COUNT.length; i++) {
      var k = PRAYER_COUNT[i];
      if (!isNaN(today[k]) && today[k] > h) return { key: k, name: PRAYER_NAMES[k], at: today[k], today: today };
    }
    return { key: 'fajr', name: PRAYER_NAMES.fajr, at: tomorrow.fajr + 24, today: today, tomorrowFajr: tomorrow.fajr };
  }
  function countdownText(info) {
    var now = new Date();
    var h = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    var diff = (info.at - h) * 3600;
    if (diff < 0) diff = 0;
    var s = Math.floor(diff % 60), m = Math.floor(diff / 60) % 60, hh = Math.floor(diff / 3600);
    return 'بعد ' + pad(hh) + ':' + pad(m) + ':' + pad(s);
  }

  function screenPrayer() {
    var now = new Date();
    var info = nextPrayerInfo();
    var today = info.today;
    var rows = PRAYER_ORDER.map(function (k) {
      return '<div class="time-item' + (k === info.key ? ' now' : '') + '">' +
        '<span class="tn">' + PRAYER_NAMES[k] + '</span>' +
        '<span class="tv">' + fmtTime(today[k]) + '</span></div>';
    }).join('');

    var methods = Object.keys(Prayer.METHODS).map(function (k) {
      return '<option value="' + k + '"' + (k === state.method ? ' selected' : '') + '>' + esc(Prayer.METHODS[k].name) + '</option>';
    }).join('');

    var h = '<div class="card hero">' +
      '<div class="next-label">الصلاة القادمة</div>' +
      '<div class="next-name">' + info.name + '</div>' +
      '<div class="next-time">' + fmtTime(info.at % 24) + '</div>' +
      '<div class="count" id="countdown">' + countdownText(info) + '</div>' +
      '<div class="place">' + esc(state.loc.name) + '</div>' +
      '<div class="hijri">' + hijri(now) + '</div>' +
      '</div>' +
      '<div class="card"><div class="times">' + rows + '</div></div>' +
      '<div class="card tight">' +
      '<div class="settings-row"><span>طريقة الحساب</span><select id="sel-method">' + methods + '</select></div>' +
      '<div class="settings-row"><span>العصر</span><select id="sel-asr">' +
      '<option value="1"' + (state.asr === 1 ? ' selected' : '') + '>الجمهور (شافعي ومالكي وحنبلي)</option>' +
      '<option value="2"' + (state.asr === 2 ? ' selected' : '') + '>الحنفي</option></select></div>' +
      '<div class="settings-row"><span>الموقع</span><button class="btn ghost" id="btn-loc">تغيير</button></div>' +
      '</div>' +
      (adhanBridge() ? '<div class="card tight" id="adhan-card">' +
      '<div class="settings-row"><span>تنبيهات الأذان</span>' +
      '<label class="switch"><input type="checkbox" id="adhan-on"' + (adhan.enabled ? ' checked' : '') + '></label></div>' +
      '<div class="settings-row"><span>صوت الأذان</span>' +
      '<label class="switch"><input type="checkbox" id="adhan-sound"' + (adhan.sound ? ' checked' : '') + '></label></div>' +
      '<div class="adh-prayers" id="adhan-prayers">' +
      ['fajr','dhuhr','asr','maghrib','isha'].map(function (k) {
        return '<button class="mini-btn' + (adhan.prayers[k] ? ' on' : '') + '" data-p="' + k + '">' + AR_PRAYER[k] + '</button>';
      }).join('') +
      '</div>' +
      '<div class="settings-row"><span>تنبيه قبل الوقت</span><select id="adhan-pre">' +
      [0,5,10,15].map(function (m) { return '<option value="' + m + '"' + (adhan.preMinutes === m ? ' selected' : '') + '>' + (m === 0 ? 'في الوقت' : m + ' دقيقة') + '</option>'; }).join('') +
      '</select></div>' +
      (adhanState.canNotify === false ? '<p class="small muted">الإشعارات موقوفة لهذا التطبيق. <button class="mini-btn" id="adhan-allow">تفعيل</button></p>' : '') +
      (adhanState.exactAllowed === false ? '<p class="small muted">التنبيه الدقيق غير مسموح؛ قد يتأخر التنبيه دقائق. <button class="mini-btn" id="adhan-exact">السماح</button></p>' : '') +
      '<p class="small muted">تنبيه محلي على الجهاز فقط، لا يُرسل إلى أي مكان. على بعض الهواتف يلزم السماح بالعمل في الخلفية.</p>' +
      '<button class="mini-btn" id="adhan-test">تجربة التنبيه</button>' +
      '</div>' : '') +
      '<p class="small muted center">المواقيت محسوبة فلكيًا حسب إحداثيات الموقع. تحقق من مسجدك عند الشك.</p>';

    $view.innerHTML = h;

    document.getElementById('sel-method').addEventListener('change', function (e) {
      state.method = e.target.value; LS.set('nour.method', state.method); render();
    });
    document.getElementById('sel-asr').addEventListener('change', function (e) {
      state.asr = parseInt(e.target.value, 10); LS.set('nour.asr', state.asr); render();
    });
    document.getElementById('btn-loc').addEventListener('click', openLocationSheet);
    wireAdhanCard();
  }

  function openLocationSheet() {
    var html = '<div class="opt" id="opt-gps"><span>استخدم موقعي الحالي</span><span class="muted small">GPS</span></div>' +
      '<div class="opt" id="opt-city"><span>اختر مدينة</span><span class="muted">›</span></div>' +
      '<div class="opt" id="opt-manual"><span>إدخال الإحداثيات يدويًا</span><span class="muted">›</span></div>';
    sheet('الموقع', html, function (root) {
      root.querySelector('#opt-gps').addEventListener('click', function () { useGps(); });
      root.querySelector('#opt-city').addEventListener('click', openCityPicker);
      root.querySelector('#opt-manual').addEventListener('click', openManualCoords);
    });
  }

  function setLocation(name, lat, lng) {
    state.loc = { name: name, lat: lat, lng: lng };
    LS.set('nour.loc', state.loc);
    closeSheet();
    render();
    toast('تم تحديد الموقع: ' + name);
  }

  function useGps() {
    if (!navigator.geolocation) { toast('الجهاز لا يدعم تحديد الموقع'); return; }
    toast('جارٍ تحديد موقعك...');
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      var label = lat.toFixed(3) + '° , ' + lng.toFixed(3) + '°';
      var nearest = nearestCity(lat, lng);
      setLocation(nearest ? nearest.n : label, lat, lng);
    }, function (err) {
      toast('تعذر الحصول على الموقع، اختر مدينتك يدويًا');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 600000 });
  }

  function nearestCity(lat, lng) {
    if (!state.cities) return null;
    var all = state.cities.ma.concat(state.cities.world);
    var best = null, bestD = 1e9;
    for (var i = 0; i < all.length; i++) {
      var d = Prayer.distanceToKaaba(lat, lng) * 0; // placeholder to keep types numeric
      var dLat = (all[i].lat - lat) * Math.PI / 180;
      var dLng = (all[i].lng - lng) * Math.PI / 180;
      var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat * Math.PI / 180) * Math.cos(all[i].lat * Math.PI / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
      var dist = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
      if (dist < bestD) { bestD = dist; best = all[i]; }
    }
    return best;
  }

  function openCityPicker() {
    var html = '<div class="searchbar"><input type="text" id="city-q" placeholder="ابحث عن مدينة..."></div><div id="city-list" class="list"></div>';
    sheet('اختر مدينة', html, function (root) {
      var list = root.querySelector('#city-list');
      var input = root.querySelector('#city-q');
      function draw(q) {
        if (!state.cities) { list.innerHTML = '<p class="muted">جارٍ التحميل...</p>'; return; }
        var all = state.cities.ma.concat(state.cities.world);
        var q2 = (q || '').trim();
        var nq = norm(q2);
        var hits = all.filter(function (c) {
          return !q2 || norm(c.n).indexOf(nq) >= 0 || (c.en || '').toLowerCase().indexOf(q2.toLowerCase()) >= 0;
        }).slice(0, 80);
        list.innerHTML = hits.map(function (c, i) {
          return '<div class="item" data-i="' + all.indexOf(c) + '"><div class="grow"><div class="t">' + esc(c.n) + '</div>' +
            '<div class="d">' + esc(c.en || '') + '</div></div></div>';
        }).join('') || '<p class="muted">لا نتيجة</p>';
      }
      draw('');
      input.addEventListener('input', function () { draw(input.value); });
      list.addEventListener('click', function (e) {
        var el = e.target.closest('.item');
        if (!el) return;
        var all = state.cities.ma.concat(state.cities.world);
        var c = all[parseInt(el.getAttribute('data-i'), 10)];
        if (c) setLocation(c.n, c.lat, c.lng);
      });
      if (!state.cities) {
        loadJSON('cities.json').then(function (d) { state.cities = d; draw(input.value); })
          .catch(function () { list.innerHTML = '<p class="muted">تعذر تحميل قائمة المدن</p>'; });
      }
    });
  }

  function openManualCoords() {
    var html = '<p class="small muted" style="margin-bottom:10px">أدخل خط العرض وخط الطول (مثال: 33.5731 و -7.5898)</p>' +
      '<div class="searchbar"><input type="text" id="m-lat" placeholder="خط العرض" inputmode="decimal">' +
      '<input type="text" id="m-lng" placeholder="خط الطول" inputmode="decimal"></div>' +
      '<button class="btn gold block" id="m-save">حفظ</button>';
    sheet('إحداثيات يدوية', html, function (root) {
      root.querySelector('#m-save').addEventListener('click', function () {
        var lat = parseFloat(root.querySelector('#m-lat').value.replace(',', '.'));
        var lng = parseFloat(root.querySelector('#m-lng').value.replace(',', '.'));
        if (isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) { toast('إحداثيات غير صحيحة'); return; }
        setLocation(lat.toFixed(3) + '° , ' + lng.toFixed(3) + '°', lat, lng);
      });
    });
  }

  /* ---------------- quran ---------------- */
  function screenQuran() {
    $view.innerHTML = '<div class="page-head"><div><h1>القرآن الكريم</h1>' +
      '<div class="sub">١١٤ سورة · رواية حفص عن عاصم</div></div></div>' +
      '<div class="searchbar"><input type="text" id="surah-q" placeholder="ابحث عن سورة..."></div>' +
      '<div id="last-read"></div><div id="surah-list" class="list"><p class="muted">جارٍ التحميل...</p></div>';

    var last = LS.get('nour.quran.last', null);
    if (last) {
      document.getElementById('last-read').innerHTML =
        '<div class="card tight"><div class="row between"><div><div class="small muted">متابعة القراءة</div>' +
        '<div class="t">' + esc(last.name) + ' · الآية ' + last.ayah + '</div></div>' +
        '<button class="btn gold" id="btn-continue">متابعة</button></div></div>';
      document.getElementById('btn-continue').addEventListener('click', function () {
        openSurah(last.n, last.ayah);
      });
    }

    var renderList = function (q) {
      if (!state.quran) return;
      var q2 = (q || '').trim();
      var nq = norm(q2);
      var rows = state.quran.surahs.filter(function (s) {
        return !q2 || norm(s.name).indexOf(nq) >= 0 || String(s.n) === q2 || (s.en || '').toLowerCase().indexOf(q2.toLowerCase()) >= 0;
      }).map(function (s) {
        return '<div class="item" data-n="' + s.n + '"><div class="num">' + s.n + '</div>' +
          '<div class="grow"><div class="t">' + esc(s.name) + '</div>' +
          '<div class="d">' + s.type + ' · ' + s.ayahs.length + ' آية</div></div>' +
          '<div class="arrow">›</div></div>';
      }).join('');
      document.getElementById('surah-list').innerHTML = rows || '<p class="muted">لا نتيجة</p>';
    };

    document.getElementById('surah-q').addEventListener('input', function (e) { renderList(e.target.value); });
    document.getElementById('surah-list').addEventListener('click', function (e) {
      var el = e.target.closest('.item');
      if (!el) return;
      openSurah(parseInt(el.getAttribute('data-n'), 10), 1);
    });

    if (state.quran) renderList('');
    else loadJSON('quran.json').then(function (d) { state.quran = d; renderList(''); })
      .catch(function () { document.getElementById('surah-list').innerHTML = '<p class="muted">تعذر تحميل بيانات القرآن</p>'; });
  }

  function openSurah(n, ayah) {
    state.sub = { screen: 'surah', n: n, ayah: ayah || 1 };
    render();
  }

  function screenSurah() {
    if (!state.quran) {
      $view.innerHTML = '<p class="muted">جارٍ التحميل...</p>';
      loadJSON('quran.json').then(function (d) { state.quran = d; render(); })
        .catch(function () { $view.innerHTML = '<p class="muted">تعذر التحميل</p>'; });
      return;
    }
    var s = state.quran.surahs[state.sub.n - 1];
    var showBasmala = state.sub.n !== 1 && state.sub.n !== 9;
    var ayat = s.ayahs.map(function (t, i) {
      return '<span class="ayah" data-a="' + (i + 1) + '">' + esc(t) +
        '<span class="an">' + (i + 1) + '</span></span> ';
    }).join('');
    $view.innerHTML = '<div class="reader-bar"><button class="btn ghost" id="back">‹ رجوع</button>' +
      '<div class="center"><div style="font-size:17px">' + esc(s.name) + '</div>' +
      '<div class="small muted">' + s.type + ' · ' + s.ayahs.length + ' آية</div></div>' +
      '<span style="width:64px"></span></div>' +
      (showBasmala ? '<div class="basmala">' + esc(state.quran.basmala) + '</div>' : '') +
      '<div class="card"><div class="ayat">' + ayat + '</div></div>';

    document.getElementById('back').addEventListener('click', function () { state.sub = null; render(); });
    var card = $view.querySelector('.card');
    card.addEventListener('click', function (e) {
      var el = e.target.closest('.ayah');
      if (!el) return;
      var a = parseInt(el.getAttribute('data-a'), 10);
      var text = s.ayahs[a - 1];
      LS.set('nour.quran.last', { n: s.n, name: s.name, ayah: a });
      sheet('الآية ' + a, '<p class="ayat" style="font-size:20px;line-height:2">' + esc(text) + '</p>' +
        '<p class="small muted" style="margin-top:10px">' + esc(s.name) + ' — الآية ' + a + '</p>' +
        '<div class="row" style="margin-top:14px;gap:8px"><button class="btn gold grow" id="sh">مشاركة</button>' +
        '<button class="btn grow" id="cp">نسخ</button></div>', function (root) {
        var share = '﴿' + text + '﴾\n' + s.name + ' — الآية ' + a;
        root.querySelector('#sh').addEventListener('click', function () { closeSheet(); shareText(share); });
        root.querySelector('#cp').addEventListener('click', function () { copyText(share); });
      });
      el.classList.add('mark');
      setTimeout(function () { el.classList.remove('mark'); }, 900);
    });
  }

  /* ---------------- adhkar ---------------- */
  function screenAdhkar() {
    $view.innerHTML = '<div class="page-head"><div><h1>الأذكار</h1><div class="sub">أذكار ثابتة مع تخريجها</div></div></div>' +
      '<div class="list" id="adh-list"><p class="muted">جارٍ التحميل...</p></div>';
    var draw = function () {
      document.getElementById('adh-list').innerHTML = state.adhkar.chapters.map(function (c) {
        return '<div class="item" data-id="' + c.id + '"><div class="num">' + c.items.length + '</div>' +
          '<div class="grow"><div class="t">' + esc(c.title) + '</div>' +
          '<div class="d">' + c.items.length + ' ذكر</div></div><div class="arrow">›</div></div>';
      }).join('');
    };
    document.getElementById('adh-list').addEventListener('click', function (e) {
      var el = e.target.closest('.item');
      if (!el) return;
      state.sub = { screen: 'adhkar-chapter', id: parseInt(el.getAttribute('data-id'), 10) };
      render();
    });
    if (state.adhkar) draw();
    else loadJSON('adhkar.json').then(function (d) { state.adhkar = d; draw(); })
      .catch(function () { document.getElementById('adh-list').innerHTML = '<p class="muted">تعذر التحميل</p>'; });
  }

  function screenAdhkarChapter() {
    if (!state.adhkar) { screenAdhkar(); return; }
    var ch = state.adhkar.chapters.filter(function (c) { return c.id === state.sub.id; })[0];
    if (!ch) { state.sub = null; render(); return; }
    var counts = LS.get('nour.adhkar.counts', {});
    var key = String(ch.id);
    var cur = counts[key] || {};

    var cards = ch.items.map(function (it) {
      var done = (cur[it.id] || 0) >= it.repeat;
      return '<div class="card dhikr"><div class="txt">' + esc(it.text) + '</div>' +
        '<div class="foot"><span class="repeat' + (done ? ' done' : '') + '" data-r="' + it.id + '">' +
        'التكرار ' + (cur[it.id] || 0) + (it.repeat > 1 ? ' / ' + it.repeat : '') + '</span>' +
        '<span class="row" style="gap:6px">' +
        '<button class="mini-btn" data-share="' + it.id + '">مشاركة</button>' +
        '<button class="mini-btn" data-reset="' + it.id + '">تصفير</button>' +
        '</span></div></div>';
    }).join('');

    $view.innerHTML = '<div class="reader-bar"><button class="btn ghost" id="back">‹ رجوع</button>' +
      '<div class="center" style="font-size:17px">' + esc(ch.title) + '</div><span style="width:64px"></span></div>' +
      '<div id="adh-items">' + cards + '</div>';

    document.getElementById('back').addEventListener('click', function () { state.sub = null; render(); });
    document.getElementById('adh-items').addEventListener('click', function (e) {
      var t = e.target;
      var shareBtn = t.closest('[data-share]');
      if (shareBtn) {
        var it = ch.items.filter(function (x) { return String(x.id) === shareBtn.getAttribute('data-share'); })[0];
        shareText(it.text + '\n\n' + ch.title + (it.ref ? '\nالتخريج: ' + it.ref : '') + '\nالمصدر: HadeethEnc.com');
        return;
      }
      var resetBtn = t.closest('[data-reset]');
      if (resetBtn) {
        var id = resetBtn.getAttribute('data-reset');
        cur[id] = 0; counts[key] = cur; LS.set('nour.adhkar.counts', counts);
        render(); return;
      }
      var badge = t.closest('[data-r]');
      if (badge) {
        var iid = badge.getAttribute('data-r');
        var item = ch.items.filter(function (x) { return String(x.id) === iid; })[0];
        var c = (cur[iid] || 0) + 1;
        if (c > item.repeat) c = 0;
        cur[iid] = c; counts[key] = cur; LS.set('nour.adhkar.counts', counts);
        vibrate(12);
        render();
      }
    });
  }

  /* ---------------- tasbih ---------------- */
  var TASBIH_PRESETS = ['سبحان الله', 'الحمد لله', 'الله أكبر', 'لا إله إلا الله', 'أستغفر الله',
    'لا حول ولا قوة إلا بالله', 'سبحان الله وبحمده', 'سبحان الله العظيم',
    'اللهم صل على محمد', 'لا إله إلا الله وحده لا شريك له'];

  function saveTasbih() { LS.set('nour.tasbih', state.tasbih); }

  function screenTasbih() {
    var t = state.tasbih;
    var saved = t.saved.map(function (s, i) {
      return '<div class="item"><div class="grow"><div class="t">' + esc(s.name) + '</div>' +
        '<div class="d">' + s.count + ' تسبيحة</div></div>' +
        '<button class="mini-btn" data-load="' + i + '">متابعة</button>' +
        '<button class="mini-btn" data-del="' + i + '">حذف</button></div>';
    }).join('');

    $view.innerHTML = '<div class="page-head"><div><h1>التسبيح</h1>' +
      '<div class="sub">المجموع الكلي: ' + t.total + '</div></div>' +
      '<button class="btn ghost" id="btn-reset">تصفير</button></div>' +
      '<div class="tasbih-wrap">' +
      '<button class="counter-btn" id="tap"><span><span class="c">' + t.count + '</span>' +
      '<div class="lbl">' + esc(t.name) + '</div>' +
      '<div class="small muted" style="margin-top:4px">' + (t.target ? 'الهدف: ' + t.target : 'بلا هدف') + '</div></span></button>' +
      '<div class="dhikr-pick">' +
      '<button class="btn" id="btn-pick">تغيير الذكر</button>' +
      '<button class="btn" id="btn-target">الهدف</button>' +
      '<button class="btn gold" id="btn-save">حفظ العداد</button>' +
      '</div></div>' +
      (t.saved.length ? '<div class="card"><h3 style="margin-bottom:10px">عداداتي</h3><div class="list counters">' + saved + '</div></div>' : '');

    document.getElementById('tap').addEventListener('click', function () {
      t.count++; t.total++;
      if (t.target && t.count === t.target) { vibrate([40, 60, 40]); toast('تم إتمام ' + t.target); }
      else vibrate(10);
      saveTasbih();
      var c = $view.querySelector('.counter-btn .c');
      if (c) c.textContent = t.count;
      var sub = $view.querySelector('.page-head .sub');
      if (sub) sub.textContent = 'المجموع الكلي: ' + t.total;
    });
    document.getElementById('btn-reset').addEventListener('click', function () {
      t.count = 0; saveTasbih(); render();
    });
    document.getElementById('btn-pick').addEventListener('click', function () {
      var html = TASBIH_PRESETS.map(function (p) {
        return '<div class="opt" data-p="' + esc(p) + '"><span>' + esc(p) + '</span></div>';
      }).join('');
      sheet('اختر الذكر', html, function (root) {
        root.addEventListener('click', function (e) {
          var el = e.target.closest('[data-p]');
          if (!el) return;
          t.name = el.getAttribute('data-p'); t.count = 0; saveTasbih(); closeSheet(); render();
        });
      });
    });
    document.getElementById('btn-target').addEventListener('click', function () {
      var opts = [33, 99, 100, 500, 1000, 0];
      var html = opts.map(function (o) {
        return '<div class="opt" data-t="' + o + '"><span>' + (o ? o : 'بلا هدف') + '</span>' +
          (t.target === o ? '<span class="muted">محدد</span>' : '') + '</div>';
      }).join('');
      sheet('الهدف', html, function (root) {
        root.addEventListener('click', function (e) {
          var el = e.target.closest('[data-t]');
          if (!el) return;
          t.target = parseInt(el.getAttribute('data-t'), 10); saveTasbih(); closeSheet(); render();
        });
      });
    });
    document.getElementById('btn-save').addEventListener('click', function () {
      if (t.count === 0) { toast('لا شيء لحفظه'); return; }
      var html = '<input type="text" id="s-name" placeholder="اسم العداد" value="' + esc(t.name) + '" style="max-width:none;width:100%">' +
        '<button class="btn gold block" id="s-ok" style="margin-top:12px">حفظ</button>';
      sheet('حفظ العداد', html, function (root) {
        root.querySelector('#s-ok').addEventListener('click', function () {
          var name = (root.querySelector('#s-name').value || '').trim() || t.name;
          t.saved.push({ name: name, count: t.count, date: new Date().toISOString().slice(0, 10) });
          t.count = 0; saveTasbih(); closeSheet(); render(); toast('تم الحفظ');
        });
      });
    });
    var counters = $view.querySelector('.counters');
    if (counters) {
      counters.addEventListener('click', function (e) {
        var loadBtn = e.target.closest('[data-load]');
        var delBtn = e.target.closest('[data-del]');
        if (loadBtn) {
          var s = t.saved[parseInt(loadBtn.getAttribute('data-load'), 10)];
          t.name = s.name; t.count = s.count; saveTasbih(); render(); toast('تم استرجاع العداد');
        } else if (delBtn) {
          t.saved.splice(parseInt(delBtn.getAttribute('data-del'), 10), 1); saveTasbih(); render();
        }
      });
    }
  }

  /* ---------------- qibla ---------------- */
  function screenQibla() {
    var bearing = Prayer.qibla(state.loc.lat, state.loc.lng);
    var dist = Prayer.distanceToKaaba(state.loc.lat, state.loc.lng);
    $view.innerHTML = '<div class="page-head"><div><h1>القبلة</h1>' +
      '<div class="sub">' + esc(state.loc.name) + '</div></div></div>' +
      '<div class="card center"><div class="bearing">' + Math.round(bearing) + '°</div>' +
      '<div class="small muted">من الشمال باتجاه الكعبة</div>' +
      '<div class="small muted" style="margin-top:6px">المسافة إلى مكة المكرمة: ' + Math.round(dist) + ' كم</div></div>' +
      '<div class="compass"><div class="compass-ring" id="ring">' +
      '<div class="tick"><span class="n" style="top:6px">شمال</span>' +
      '<span style="bottom:6px;top:auto">جنوب</span>' +
      '<span style="left:6px;top:50%;transform:translateY(-50%);font-size:11px">غرب</span>' +
      '<span style="right:6px;left:auto;top:50%;transform:translateY(-50%);font-size:11px">شرق</span></div>' +
      '<div class="needle" id="needle"><div class="kaaba"></div></div>' +
      '</div></div>' +
      '<p class="small muted center" id="q-note">اضغط لتشغيل البوصلة</p>' +
      '<button class="btn gold block" id="btn-compass" style="margin-top:12px">تشغيل البوصلة</button>';

    state.qiblaBearing = bearing;
    document.getElementById('btn-compass').addEventListener('click', startCompass);
    updateNeedle();
  }

  function updateNeedle() {
    var needle = document.getElementById('needle');
    if (!needle) return;
    var h = state.heading == null ? 0 : state.heading;
    var rot = (state.qiblaBearing - h + 360) % 360;
    needle.style.transform = 'rotate(' + rot + 'deg)';
    var note = document.getElementById('q-note');
    if (note) {
      note.textContent = state.heading == null
        ? 'وجّه أعلى الهاتف نحو الشمال، ثم اتبع السهم'
        : 'اتجاه الجهاز: ' + Math.round(h) + '° — حرّك الهاتف حتى يشير السهم إلى الأعلى';
    }
  }

  function startCompass() {
    if (window.Android && window.Android.startCompass) {
      try { window.Android.startCompass(); toast('البوصلة تعمل'); return; } catch (e) {}
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission().then(function (r) {
        if (r === 'granted') attachOrientation();
        else toast('تم رفض إذن البوصلة');
      }).catch(function () { toast('تعذر تشغيل البوصلة'); });
      return;
    }
    attachOrientation();
  }

  function attachOrientation() {
    if (attachOrientation.done) return;
    attachOrientation.done = true;
    window.addEventListener('deviceorientationabsolute', onOrient, true);
    window.addEventListener('deviceorientation', onOrient, true);
    toast('البوصلة تعمل');
  }

  function onOrient(e) {
    var h = null;
    if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
    else if (e.alpha != null) h = (360 - e.alpha) % 360;
    if (h == null) return;
    state.heading = h;
    updateNeedle();
  }
  window.onCompass = function (heading) {
    state.heading = heading;
    updateNeedle();
  };

  /* ---------------- hadith ---------------- */
  /* المصدر: موسوعة الحديث النبوي الشريف — HadeethEnc.com
     الاستخدام وفق شروط الموسوعة: حفظ النص دون تحريف، ونسبة المحتوى إلى HadeethEnc.com */
  var HADITH_FILE = 'hadith.json';

  function hadithData() { return state.hadith.main; }

  function loadHadith() {
    if (state.hadith.main) { render(); return; }
    $view.innerHTML = '<p class="muted center" style="margin-top:40px">جارٍ تحميل الأحاديث...</p>';
    loadJSON(HADITH_FILE).then(function (data) {
      var map = {};
      data.hadiths.forEach(function (h) { map[h[0]] = h; });
      data._map = map;
      state.hadith.main = data;
      render();
    }).catch(function () {
      $view.innerHTML = '<p class="muted center" style="margin-top:40px">تعذر تحميل البيانات</p>';
    });
  }

  function hCard(h) {
    var title = h[1] || '', text = h[2] || '', grade = h[3] || '', attr = h[4] || '';
    var ref = (h[5] || '').split('\n').map(function (s) { return s.replace(/^[\s\-•]+/, '').replace(/\s+$/, ''); }).filter(Boolean).join(' • ');
    var expl = h[6] || '';
    return '<div class="card hadith-card">' +
      (title ? '<div class="hnum">' + esc(title) + '</div>' : '') +
      '<div class="htext">' + esc(text) + '</div>' +
      '<div class="hsrc" style="margin-top:10px">' + esc([grade, attr].filter(Boolean).join(' · ')) + '</div>' +
      (ref ? '<div class="small muted" style="margin-top:6px;line-height:1.9">التخريج: ' + esc(ref) + '</div>' : '') +
      (expl ? '<details style="margin-top:10px"><summary class="small" style="cursor:pointer">الشرح</summary>' +
        '<div class="small muted" style="line-height:1.9;margin-top:8px">' + esc(expl) + '</div></details>' : '') +
      '<div class="row between" style="margin-top:12px"><span class="hsrc">HadeethEnc.com</span>' +
      '<button class="mini-btn" data-share-h="' + h[0] + '">مشاركة</button></div></div>';
  }

  function screenHadith() {
    var d = hadithData();
    if (!d) { loadHadith(); return; }
    var roots = d.chapters.filter(function (c) { return !c.parent; });
    var cards = roots.map(function (c) {
      var subs = d.chapters.filter(function (x) { return x.parent === c.id; }).length;
      return '<div class="item" data-root="' + c.id + '"><div class="num">' + (c.ids ? c.ids.length : 0) + '</div>' +
        '<div class="grow"><div class="t">' + esc(c.title) + '</div>' +
        '<div class="d">' + (subs ? subs + ' بابًا' : '') + '</div></div><div class="arrow">›</div></div>';
    }).join('');
    $view.innerHTML = '<div class="page-head"><div><h1>الحديث</h1>' +
      '<div class="sub">' + d.hadiths.length + ' حديثًا مع الدرجة والتخريج والشرح</div></div></div>' +
      '<div class="searchbar"><input type="text" id="h-q" placeholder="ابحث في نص الأحاديث..."></div>' +
      '<div class="list" id="books">' + cards + '</div>' +
      '<div class="list" id="hits" style="margin-top:10px"></div>' +
      '<p class="small muted center" style="margin-top:16px">المصدر: موسوعة الحديث النبوي الشريف — HadeethEnc.com</p>';

    var booksEl = document.getElementById('books');
    var hitsEl = document.getElementById('hits');
    booksEl.addEventListener('click', function (e) {
      var el = e.target.closest('[data-root]');
      if (!el) return;
      state.sub = { screen: 'book', cid: parseInt(el.getAttribute('data-root'), 10) };
      render();
    });
    hitsEl.addEventListener('click', function (e) {
      var el = e.target.closest('[data-share-h]');
      if (el) shareHadith(el.getAttribute('data-share-h'));
    });

    var input = document.getElementById('h-q');
    var tmr = null;
    input.addEventListener('input', function () {
      clearTimeout(tmr);
      var q = input.value.trim();
      if (q.length < 3) { hitsEl.innerHTML = ''; booksEl.classList.remove('hidden'); return; }
      tmr = setTimeout(function () {
        var nq = norm(q), res = [];
        for (var i = 0; i < d.hadiths.length && res.length < 40; i++) {
          var h = d.hadiths[i];
          if (norm((h[1] || '') + ' ' + (h[2] || '')).indexOf(nq) >= 0) res.push(h);
        }
        booksEl.classList.add('hidden');
        hitsEl.innerHTML = res.map(hCard).join('') || '<p class="muted center">لا نتيجة</p>';
      }, 220);
    });
  }

  function chapterById(cid) {
    var d = hadithData();
    if (!d) return null;
    return d.chapters.filter(function (c) { return c.id === cid; })[0] || null;
  }

  function screenBook() {
    var d = hadithData();
    if (!d) { loadHadith(); return; }
    var cid = state.sub.cid;
    var ch = chapterById(cid);
    if (!ch) { state.sub = null; render(); return; }
    var subs = d.chapters.filter(function (x) { return x.parent === cid; });
    var rows = '';
    if (subs.length) {
      rows += '<div class="item" data-c="' + cid + '"><div class="num">' + ch.ids.length + '</div>' +
        '<div class="grow"><div class="t">كل أحاديث الباب</div></div><div class="arrow">›</div></div>';
      rows += subs.map(function (c) {
        return '<div class="item" data-c="' + c.id + '"><div class="num">' + c.ids.length + '</div>' +
          '<div class="grow"><div class="t">' + esc(c.title) + '</div></div><div class="arrow">›</div></div>';
      }).join('');
    }
    $view.innerHTML = '<div class="reader-bar"><button class="btn ghost" id="back">‹ رجوع</button>' +
      '<div class="center"><div style="font-size:17px">' + esc(ch.title) + '</div>' +
      '<div class="small muted">' + ch.ids.length + ' حديثًا</div></div><span style="width:64px"></span></div>' +
      '<div class="list" id="chapters">' + rows + '</div>';
    document.getElementById('back').addEventListener('click', function () { state.sub = null; render(); });
    document.getElementById('chapters').addEventListener('click', function (e) {
      var el = e.target.closest('[data-c]');
      if (!el) return;
      state.sub = { screen: 'chapter', cid: parseInt(el.getAttribute('data-c'), 10), limit: 20 };
      render();
    });
  }

  function screenChapter() {
    var d = hadithData();
    if (!d) { loadHadith(); return; }
    var cid = state.sub.cid;
    var ch = chapterById(cid);
    if (!ch) { state.sub = null; render(); return; }
    var limit = state.sub.limit || 20;
    var items = ch.ids.map(function (id) { return d._map[id]; }).filter(Boolean);
    $view.innerHTML = '<div class="reader-bar"><button class="btn ghost" id="back">‹ رجوع</button>' +
      '<div class="center" style="font-size:16px">' + esc(ch.title) + '</div><span style="width:64px"></span></div>' +
      '<div id="items">' + items.slice(0, limit).map(hCard).join('') + '</div>' +
      (items.length > limit ? '<button class="btn block" id="more">المزيد (' + (items.length - limit) + ')</button>' : '');
    document.getElementById('back').addEventListener('click', function () {
      state.sub = ch.parent ? { screen: 'book', cid: ch.parent } : null; render();
    });
    var more = document.getElementById('more');
    if (more) more.addEventListener('click', function () { state.sub.limit = limit + 20; render(); });
    document.getElementById('items').addEventListener('click', function (e) {
      var el = e.target.closest('[data-share-h]');
      if (el) shareHadith(el.getAttribute('data-share-h'));
    });
  }

  function shareHadith(id) {
    var d = hadithData();
    if (!d) return;
    var h = d._map[id];
    if (!h) return;
    var ref = (h[5] || '').split('\n').map(function (s) { return s.replace(/^[\s\-•]+/, '').replace(/\s+$/, ''); }).filter(Boolean).join(' • ');
    var tail = [h[3], h[4]].filter(Boolean).join(' · ');
    shareText((h[2] || '') + '\n\n' + (tail ? tail + '\n' : '') +
      (ref ? 'التخريج: ' + ref + '\n' : '') + 'المصدر: HadeethEnc.com');
  }

  /* ---------------- about ---------------- */
  function screenAbout() {
    $view.innerHTML = '<div class="page-head"><div><h1>حول التطبيق</h1>' +
      '<div class="sub">نور — رفيق المسلم · الإصدار 1.7</div></div></div>' +
      '<div class="card"><div class="owner">' +
      '<img src="owner.jpg?v=15" alt="صاحب التطبيق">' +
      '<div><div style="font-size:17px;font-weight:700">صلاح الدين بحتر</div>' +
      '<div class="small muted" style="margin-top:4px">صاحب هذا التطبيق. صُنع خصيصًا له.</div></div></div></div>' +
      '<div class="card"><h3 style="margin-bottom:10px">مصادر المحتوى</h3>' +
      '<div class="small" style="line-height:2">' +
      '<div>• نص القرآن الكريم: رسم عثماني — مشروع تنزيل (Tanzil.net)، عبر alquran.cloud</div>' +
      '<div>• الأحاديث: 3574 حديثًا من موسوعة الحديث النبوي الشريف (HadeethEnc.com)، مع درجة الحديث وتخريجه وشرحه</div>' +
      '<div>• الأذكار: 91 ذكرًا من أبواب الأذكار في الموسوعة نفسها، مع تخريج كل ذكر</div>' +
      '<div>• مواقيت الصلاة: حساب فلكي (طريقة وزارة الأوقاف المغربية: الفجر 19°، العشاء 17°)</div>' +
      '<div>• صوت الأذان: تسجيل أمام مسجد الحسن الثاني بالدار البيضاء، للمصوّر Fraguando، برخصة CC BY-SA 4.0 عبر ويكيميديا كومنز (مقصوص ومحوَّل إلى OGG)</div>' +
      '</div></div>' +
      '<div class="card"><h3 style="margin-bottom:10px">التواصل</h3>' +
      '<div class="small" style="line-height:2">' +
      '<div>البريد: <a href="mailto:bahtar8080@gmail.com" style="color:#f0d98a">bahtar8080@gmail.com</a></div>' +
      '<div>إنستغرام: <a href="https://instagram.com/salah___eddine_b" target="_blank" rel="noopener" style="color:#f0d98a">@salah___eddine_b</a></div>' +
      '</div></div>' +
      '<div class="card apk-link-card"><h3 style="margin-bottom:10px">تحميل التطبيق</h3>' +
      '<div class="small muted" style="margin-bottom:12px">على أندرويد: نزّل ملف التطبيق وثبّته، ثم يعمل دون إنترنت. وعلى الآيفون: افتح هذه الصفحة من Safari ثم أضفها إلى الشاشة الرئيسية.</div>' +
      '<a class="btn gold block" style="display:block;text-decoration:none;padding:14px;text-align:center" href="nour-1.7.apk" download>تحميل nour-1.7.apk — 7.7 ميغابايت</a>' +
      '</div>' +
      '<div class="card"><h3 style="margin-bottom:10px">ملاحظات</h3>' +
      '<div class="small muted" style="line-height:1.9">' +
      '<div>• المواقيت محسوبة فلكيًا؛ قد تختلف بدقيقة أو دقيقتين عن إعلان المسجد.</div>' +
      '<div>• التاريخ الهجري وفق تقويم أم القرى وقد يختلف يومًا عن التقويم المغربي.</div>' +
      '<div>• الأحاديث والأذكار من موسوعة الحديث النبوي الشريف (HadeethEnc.com) وتُنسب إليها؛ النصوص محفوظة كما وردت، والدرجة والتخريج كما في الموسوعة.</div>' +
      '<div>• يعمل التطبيق دون إنترنت بعد التثبيت.</div>' +
      '</div></div>' +
      '<div class="card"><h3 style="margin-bottom:10px">الخصوصية</h3>' +
      '<div class="small muted" style="line-height:1.9">' +
      (adsEnabled
        ? '<div>• التطبيق مجاني، ويُدعم بلافتة إعلانية واحدة أسفل المحتوى في كل الشاشات ما عدا شاشة القرآن الكريم (Google AdMob).</div>' +
          '<div>• لا نجمع بياناتك الشخصية ولا نطلب حسابًا. قد تستعمل إعلانات Google معرّف الإعلان في الجهاز لاختيار الإعلان المناسب.</div>' +
          '<div>• لا إعلانات بينية ولا إعلانات في شاشة القرآن، ولا تُحجب أي ميزة مقابل مشاهدة إعلان.</div>'
        : '<div>• لا يجمع التطبيق أي بيانات شخصية، ولا يطلب حسابًا ولا تسجيلًا.</div>' +
          '<div>• لا يعرض هذا الإصدار أي إعلانات.</div>' +
          '<div>• مدينتك وعداداتك محفوظة على جهازك فقط.</div>') +
      '</div>' +
      '<a class="btn ghost block" style="display:block;text-align:center;text-decoration:none;margin-top:12px" href="privacy.html">سياسة الخصوصية</a></div>' +
      '<p class="small muted center">' + (adsEnabled ? 'تطبيق مجاني مدعوم بالإعلانات.' : 'تطبيق مجاني دون إعلانات.') + '</p>';
  }

  /* ---------------- ads (Android build only; the web build has no bridge) ---------------- */
  /* true only in the Android build that actually ships the ads SDK */
  /* The published app has a banner, so the site and the ads APK say so; only a
     build that has an Android bridge without the ads one (the ad-free 1.4) says no. */
  var adsEnabled = !(window.Android && !Android.setBanner);

  function adsBanner(on) {
    try {
      if (window.Android && Android.setBanner) Android.setBanner(!!on);
    } catch (e) {}
  }


  /* ---------------- adhan alerts (Android build only) ---------------- */
  var AR_PRAYER = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
  var adhan = LS.get('nour.adhan', { enabled: false, sound: true, preMinutes: 0, prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true } });
  var adhanState = { canNotify: true, exactAllowed: true };

  function adhanBridge() {
    return (window.Android && Android.adhanSet) ? Android : null;
  }

  function pushAdhan() {
    LS.set('nour.adhan', adhan);
    var b = adhanBridge();
    if (!b) return;
    try {
      b.adhanSet(JSON.stringify({
        enabled: !!adhan.enabled, sound: !!adhan.sound, preMinutes: adhan.preMinutes || 0,
        prayers: adhan.prayers, lat: state.loc.lat, lng: state.loc.lng,
        method: state.method, city: state.loc.name
      }));
    } catch (e) {}
  }

  function refreshAdhanState() {
    var b = adhanBridge();
    if (!b) return;
    try {
      var s = JSON.parse(b.adhanState());
      adhanState.canNotify = s.canNotify !== false;
      adhanState.exactAllowed = s.exactAllowed !== false;
    } catch (e) {}
  }

  function wireAdhanCard() {
    refreshAdhanState();
    var on = document.getElementById('adhan-on');
    if (on) on.addEventListener('change', function (e) {
      adhan.enabled = e.target.checked;
      pushAdhan();
      var b = adhanBridge();
      if (adhan.enabled && b) {
        if (adhanState.canNotify === false) { try { b.adhanRequest('notifications'); } catch (err) {} }
        if (adhanState.exactAllowed === false) { try { b.adhanRequest('exact'); } catch (err) {} }
      }
      render();
    });
    var snd = document.getElementById('adhan-sound');
    if (snd) snd.addEventListener('change', function (e) { adhan.sound = e.target.checked; pushAdhan(); });
    var pre = document.getElementById('adhan-pre');
    if (pre) pre.addEventListener('change', function (e) { adhan.preMinutes = parseInt(e.target.value, 10) || 0; pushAdhan(); });
    var box = document.getElementById('adhan-prayers');
    if (box) box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-p]');
      if (!b) return;
      var k = b.getAttribute('data-p');
      adhan.prayers[k] = !adhan.prayers[k];
      pushAdhan();
      render();
    });
    var allow = document.getElementById('adhan-allow');
    if (allow) allow.addEventListener('click', function () { var b = adhanBridge(); if (b) try { b.adhanRequest('notifications'); } catch (e) {} });
    var ex = document.getElementById('adhan-exact');
    if (ex) ex.addEventListener('click', function () { var b = adhanBridge(); if (b) try { b.adhanRequest('exact'); } catch (e) {} });
    var t = document.getElementById('adhan-test');
    if (t) t.addEventListener('click', function () { var b = adhanBridge(); if (b) try { b.adhanTest(); } catch (e) {} });
  }

  /* ---------------- router ---------------- */
  function render() {
    adsBanner(state.tab !== 'quran');
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-tab') === state.tab);
    });
    var sub = state.sub;
    if (sub && sub.screen === 'surah' && state.tab === 'quran') return screenSurah();
    if (sub && sub.screen === 'adhkar-chapter' && state.tab === 'adhkar') return screenAdhkarChapter();
    if (sub && sub.screen === 'book' && state.tab === 'hadith') return screenBook();
    if (sub && sub.screen === 'chapter' && state.tab === 'hadith') return screenChapter();
    switch (state.tab) {
      case 'prayer': return screenPrayer();
      case 'quran': return screenQuran();
      case 'adhkar': return screenAdhkar();
      case 'tasbih': return screenTasbih();
      case 'qibla': return screenQibla();
      case 'hadith': return screenHadith();
      case 'about': return screenAbout();
    }
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    var tab = btn.getAttribute('data-tab');
    if (tab === state.tab && !state.sub) return;
    state.tab = tab;
    state.sub = null;
    try { history.replaceState(null, '', '#' + tab); } catch (e) {}
    window.scrollTo(0, 0);
    render();
  });

  /* deep links: #prayer, #quran, #tasbih ... */
  function tabFromHash() {
    var h = (location.hash || '').replace('#', '');
    var m = h.match(/^surah-(\d+)$/);
    if (m) { state.tab = 'quran'; state.sub = { screen: 'surah', n: parseInt(m[1], 10), ayah: 1 }; return 'quran'; }
    m = h.match(/^book-(\d+)$/);
    if (m) { state.tab = 'hadith'; state.sub = { screen: 'book', cid: parseInt(m[1], 10) }; return 'hadith'; }
    m = h.match(/^chapter-(\d+)$/);
    if (m) { state.tab = 'hadith'; state.sub = { screen: 'chapter', cid: parseInt(m[1], 10), limit: 20 }; return 'hadith'; }
    var ok = ['prayer', 'quran', 'adhkar', 'tasbih', 'qibla', 'hadith', 'about'];
    return ok.indexOf(h) >= 0 ? h : null;
  }
  window.addEventListener('hashchange', function () {
    var before = state.tab + '|' + JSON.stringify(state.sub);
    var t = tabFromHash();
    if (t && (before !== state.tab + '|' + JSON.stringify(state.sub))) { render(); }
  });

  /* countdown ticker */
  setInterval(function () {
    var el = document.getElementById('countdown');
    if (!el) return;
    var info = nextPrayerInfo();
    el.innerHTML = '<b>' + countdownText(info) + '</b>';
  }, 1000);

  /* reload at midnight so the day's times refresh */
  setInterval(function () {
    var now = new Date();
    if (now.getHours() === 0 && now.getMinutes() === 0 && now.getSeconds() === 1 && state.tab === 'prayer') render();
  }, 1000);

  /* offline cache for the hosted web version (not used inside the Android app) */
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Android) {
    try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) {}
  }

  var initial = tabFromHash();
  if (initial) state.tab = initial;
  render();
})();
