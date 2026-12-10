/* نور — prayer time calculation (PrayTimes-compatible astronomical method) */
(function (root) {
  var DEG = Math.PI / 180;
  function sin(d) { return Math.sin(d * DEG); }
  function cos(d) { return Math.cos(d * DEG); }
  function tan(d) { return Math.tan(d * DEG); }
  function arcsin(x) { return Math.asin(x) / DEG; }
  function arccos(x) { return Math.acos(x) / DEG; }
  function arctan2(y, x) { return Math.atan2(y, x) / DEG; }
  function arccot(x) { return Math.atan(1 / x) / DEG; }
  function fix(a, b) { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; }
  function fixAngle(a) { return fix(a, 360); }
  function fixHour(a) { return fix(a, 24); }

  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    var A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }

  function sunPosition(jd) {
    var D = jd - 2451545.0;
    var g = fixAngle(357.529 + 0.98560028 * D);
    var q = fixAngle(280.459 + 0.98564736 * D);
    var L = fixAngle(q + 1.915 * sin(g) + 0.020 * sin(2 * g));
    var e = 23.439 - 0.00000036 * D;
    var RA = arctan2(cos(e) * sin(L), cos(L)) / 15;
    return { decl: arcsin(sin(e) * sin(L)), eqt: q / 15 - fixHour(RA) };
  }

  var METHODS = {
    habous:  { name: 'وزارة الأوقاف المغربية', fajr: 19, isha: 17, asr: 1, dhuhrMinutes: 5, maghribMinutes: 5 },
    mwl:     { name: 'رابطة العالم الإسلامي', fajr: 18, isha: 17, asr: 1 },
    egypt:   { name: 'الهيئة المصرية العامة للمساحة', fajr: 19.5, isha: 17.5, asr: 1 },
    umm:     { name: 'أم القرى (مكة المكرمة)', fajr: 18.5, ishaMinutes: 90, asr: 1 },
    isna:    { name: 'ISNA (أمريكا الشمالية)', fajr: 15, isha: 15, asr: 1 },
    karachi: { name: 'جامعة العلوم الإسلامية بكراتشي', fajr: 18, isha: 18, asr: 1 },
    dubai:   { name: 'الإمارات (دبي)', fajr: 18.2, isha: 18.2, asr: 1 },
    kuwait:  { name: 'الكويت', fajr: 18, isha: 17.5, asr: 1 },
    qatar:   { name: 'قطر', fajr: 18, ishaMinutes: 90, asr: 1 },
    singapore: { name: 'سنغافورة', fajr: 20, isha: 18, asr: 1 },
    turkey:  { name: 'تركيا (ديانت)', fajr: 18, isha: 17, asr: 1 },
    france:  { name: 'فرنسا (UOIF)', fajr: 12, isha: 12, asr: 1 }
  };

  /**
   * @param {Date} date        local calendar date
   * @param {number} lat       latitude, degrees north
   * @param {number} lng       longitude, degrees east
   * @param {number} tz        timezone offset in hours for that date
   * @param {object} params    {fajr, isha, ishaMinutes, asr}
   * @returns {object} hours as decimal numbers: fajr, sunrise, dhuhr, asr, maghrib, isha
   */
  function compute(date, lat, lng, tz, params) {
    var jd = julian(date.getFullYear(), date.getMonth() + 1, date.getDate()) - lng / (15 * 24);
    var sp = sunPosition(jd);
    var decl = sp.decl;
    var midDay = fixHour(12 - sp.eqt);

    function angleTime(angle, ccw) {
      var num = -sin(angle) - sin(decl) * sin(lat);
      var den = cos(decl) * cos(lat);
      var ratio = num / den;
      if (ratio > 1 || ratio < -1) return NaN;
      var d = arccos(ratio) / 15;
      return midDay + (ccw ? -d : d);
    }

    var asrFactor = params.asr || 1;
    var asrAngle = -arccot(asrFactor + tan(Math.abs(lat - decl)));
    var sunrise = angleTime(0.833, true);
    var sunset = angleTime(0.833, false);
    var times = {
      fajr: angleTime(params.fajr, true),
      sunrise: sunrise,
      dhuhr: midDay,
      asr: angleTime(asrAngle, false),
      maghrib: sunset,
      isha: params.ishaMinutes ? sunset + params.ishaMinutes / 60 : angleTime(params.isha, false)
    };
    var adjust = tz - lng / 15;
    for (var k in times) times[k] = fixHour(times[k] + adjust);
    // High-latitude fallback (angle-based portion of the night), used only when the
    // sun never reaches the required depression angle.
    var night = fixHour(sunrise + 24 - sunset);
    if (isNaN(times.fajr)) times.fajr = fixHour(times.sunrise - (params.fajr / 60) * night);
    if (isNaN(times.isha)) {
      times.isha = params.ishaMinutes ? times.isha : fixHour(times.maghrib + (params.isha / 60) * night);
    }
    // Conventional safety margins used by official calendars (Morocco: +5 min after solar
    // noon for Dhuhr and +5 min after sunset for Maghrib).
    if (params.dhuhrMinutes) times.dhuhr = fixHour(times.dhuhr + params.dhuhrMinutes / 60);
    if (params.maghribMinutes) times.maghrib = fixHour(times.maghrib + params.maghribMinutes / 60);
    return times;
  }

  function qibla(lat, lng) {
    var kLat = 21.4225, kLng = 39.8262;
    var dLng = (kLng - lng) * DEG;
    var y = Math.sin(dLng);
    var x = Math.cos(lat * DEG) * Math.tan(kLat * DEG) - Math.sin(lat * DEG) * Math.cos(dLng);
    return fix(Math.atan2(y, x) / DEG, 360);
  }

  function distanceToKaaba(lat, lng) {
    var kLat = 21.4225, kLng = 39.8262, R = 6371;
    var dLat = (kLat - lat) * DEG, dLng = (kLng - lng) * DEG;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat * DEG) * Math.cos(kLat * DEG) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  root.Prayer = { compute: compute, METHODS: METHODS, qibla: qibla, distanceToKaaba: distanceToKaaba, fixHour: fixHour };
})(window);
