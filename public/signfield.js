/*!
 * SignField 1.0
 * Answer any web form in ASL, and see your answer signed back before anything is written.
 *
 *   <script src="https://your-server/signfield.js"></script>
 *
 * One file, no dependencies. Everything it draws lives in shadow roots, so it does not touch the
 * styles of the page. It never submits a form, and never writes a value the person has not confirmed.
 *
 * Optional attributes on a field:
 *   data-signfield-ask="What is broken?"     the question to sign (default: the label)
 *   data-signfield-clip="/clips/broken.mp4"  a pre-recorded question, so it plays at once
 *   data-signfield="off"                     no button here
 * On an <option> or a radio button:
 *   data-signfield-also="text message, sms"  other ways to say it
 * On any other element:
 *   data-signfield-say                       adds a button that signs the text of the element
 */
(() => {
  'use strict';
  if (window.SignField) return;

  const me = document.currentScript;
  const src = me && me.src ? new URL(me.src) : new URL(location.href);
  const cfg = {
    server: (me && me.dataset.server) || src.origin,
    avatar: (me && me.dataset.avatar) || 'v2-subject-2',
    idleSeconds: 45,      // hang up when nobody signs for this long
    warmSeconds: 15,      // keep the line after closing, so the next field opens at once
    maxSeconds: 300,      // one call never lasts longer than this
    unsureBelow: 0.6,
  };

  /* ------------------------------------------------------------------ *
   * 1. Reading an answer: from an English sentence to a form value
   * ------------------------------------------------------------------ */

  const DAY = 86400000;
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const ONES = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19 };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, twentieth: 20, thirtieth: 30 };

  // The recognizer sometimes "reads" caption credits when there is little to see. These are never answers.
  const CREDITS = /[^.!?]*\b(caption(s|ed|ing)?\s+by|aslcaptions|signcaption|subtitles?\s+by|music playing|thanks for watching|thank you for watching|you can (also )?(call|text) 1-8\d\d)\b[^.!?]*(\.com)?[.!?]*/gi;
  // Half-finished guesses can come out rude. A finished answer is never censored: it is the person's own words.
  const RUDE = /\b(f+u+c+k\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*|dick)\b/i;

  const tidy = (t) => String(t || '').replace(CREDITS, ' ').replace(/\s+/g, ' ').trim();
  const words = (t) => tidy(t).toLowerCase().replace(/[’']/g, "'").replace(/n't\b/g, ' not').replace(/\bcan not\b|\bcannot\b/g, 'can not').replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
  const overlap = (a, b) => {
    const x = new Set(words(a)), y = new Set(words(b));
    if (!x.size || !y.size) return 0;
    let n = 0;
    for (const w of x) if (y.has(w)) n++;
    return n / Math.min(x.size, y.size);
  };

  /** Shows a live guess only once two guesses in a row agree, so noise never flashes on screen. */
  function steadyGuess() {
    let last = '';
    return (text) => {
      const t = tidy(text);
      if (!t || RUDE.test(t)) return null;
      const ok = last && overlap(last, t) >= 0.34;
      last = t;
      return ok ? t : null;
    };
  }

  function sentences(text) {
    const t = tidy(text);
    if (!t) return [];
    if (window.Intl && Intl.Segmenter) return [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(t)].map((s) => s.segment.trim()).filter(Boolean);
    return (t.match(/[^.!?]+[.!?]*/g) || [t]).map((s) => s.trim()).filter(Boolean);
  }

  /** "twenty one" -> "21"; leaves everything else alone. */
  function digits(text) {
    const out = [];
    for (const w of String(text).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/-/g, ' ').split(/\s+/)) {
      const bare = w.replace(/[^a-z0-9]/g, '');
      const prev = out[out.length - 1];
      if (bare in ONES) {
        if (prev && prev.tens && ONES[bare] > 0 && ONES[bare] < 10) { prev.v += ONES[bare]; prev.tens = false; } else out.push({ v: ONES[bare] });
      } else if (bare in TENS) out.push({ v: TENS[bare], tens: true });
      else out.push(w);
    }
    return out.map((x) => (typeof x === 'string' ? x : String(x.v))).join(' ');
  }

  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromIso = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const sayDate = (d) => `${WEEKDAYS[d.getDay()].replace(/^./, (c) => c.toUpperCase())}, ${MONTHS[d.getMonth()].replace(/^./, (c) => c.toUpperCase())} ${d.getDate()}`;

  /**
   * How the avatar signs a date back. Two short sentences, because the reader understood those best when
   * we had it read Sign-Speak's own avatar (see STATUS.md). FRIDAY needs care: the hand slg.3.md makes for
   * it is hard to tell from WEDNESDAY, on all three avatars, and it was mostly read as WEDNESDAY. So here a
   * Friday is "the day after Thursday", and any other Friday is fingerspelled, F-R-I, just before it goes to
   * the avatar (see Call.sign).
   */
  const signDate = (d) => {
    const [day, date] = sayDate(d).split(', ');
    return `${d.getDay() === 5 ? 'The day after Thursday' : `The day is ${day}`}. The date is ${date}.`;
  };
  const spellFriday = (t) => t.replace(/\bFridays?\b/gi, 'F-R-I');

  /** Returns the dates a sentence could mean, best first. More than one means: ask. */
  function readDates(text, { now = new Date(), min = null, max = null, past = false } = {}) {
    const today = startOfDay(now);
    const t = (' ' + digits(tidy(text)).toLowerCase().replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ') + ' ')
      .replace(/ (?:not|no) (?:on )?(?:sun|mon|tues|wednes|thurs|fri|satur)day /g, ' ') // "not Wednesday, Friday"
      .replace(/ (?:the )?day (after|before) (sun|mon|tues|wednes|thurs|fri|satur)day /g, (_, way, day) => ` ${WEEKDAYS[(WEEKDAYS.findIndex((n) => n.startsWith(day)) + (way === 'after' ? 1 : 6)) % 7]} `);
    // A remaining exclusion is not a positive date. Simple corrections were handled above.
    if (/\b(?:not|never|except|but|cannot|avoid)\b|n['’]t\b/.test(t)) return { dates: [], outside: null };
    const found = [];
    const add = (d) => { if (d && !Number.isNaN(+d) && !found.some((x) => +x === +d)) found.push(d); };
    let m;
    if ((m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) add(new Date(+m[1], m[2] - 1, +m[3]));
    const exact = (year, month, day) => {
      const d = new Date(year, month, day);
      return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day ? d : null;
    };
    const near = (month, day) => {
      const opts = [-1, 0, 1].map((y) => new Date(today.getFullYear() + y, month, day)).filter((d) => d.getMonth() === month);
      const fit = opts.filter((d) => (past ? d <= today : d >= today));
      return (fit.length ? fit : opts).sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
    };
    for (const x of t.matchAll(/ (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (?:the )?(\d{1,2})(?: (\d{4}))? /g)) {
      const mo = MONTHS.findIndex((n) => n.startsWith(x[1]));
      if (+x[2] >= 1 && +x[2] <= 31) add(x[3] ? exact(+x[3], mo, +x[2]) : near(mo, +x[2]));
    }
    for (const x of t.matchAll(/ (\d{1,2}) (?:of )?(jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]* /g)) add(near(MONTHS.findIndex((n) => n.startsWith(x[2])), +x[1]));
    if ((m = / (\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))? /.exec(t)) && +m[1] <= 12 && +m[2] <= 31) add(m[3] ? exact(+m[3] < 100 ? 2000 + +m[3] : +m[3], m[1] - 1, +m[2]) : near(m[1] - 1, +m[2]));
    if (!found.length) {
      if (/ day before yesterday /.test(t)) add(addDays(today, -2));
      else if (/ yesterday | last night /.test(t)) add(addDays(today, -1));
      if (/ day after tomorrow /.test(t)) add(addDays(today, 2));
      else if (/ tomorrow /.test(t)) add(addDays(today, 1));
      if (/ today | tonight | this (morning|afternoon|evening) | right now /.test(t)) add(today);
      if ((m = / (\d+|a|an|few|couple of) (day|week|month)s? ago /.exec(t))) {
        const n = /^\d+$/.test(m[1]) ? +m[1] : m[1] === 'few' ? 3 : m[1] === 'couple of' ? 2 : 1;
        add(m[2] === 'month' ? new Date(today.getFullYear(), today.getMonth() - n, today.getDate()) : addDays(today, -n * (m[2] === 'week' ? 7 : 1)));
      }
      if ((m = / in (\d+|a) (day|week)s? /.exec(t))) add(addDays(today, (m[1] === 'a' ? 1 : +m[1]) * (m[2] === 'week' ? 7 : 1)));
      for (const x of t.matchAll(/ (?:(last|next|this) )?(sun|mon|tues|wednes|thurs|fri|satur)days? /g)) {
        const wd = WEEKDAYS.findIndex((n) => n.startsWith(x[2]));
        const ahead = (wd - today.getDay() + 7) % 7;
        const back = (today.getDay() - wd + 7) % 7;
        if (x[1] === 'last' || (past && x[1] !== 'next')) add(addDays(today, -(back || 7)));
        else {
          add(addDays(today, ahead || 7));
          if (x[1] === 'next' && ahead && ahead < 7) add(addDays(today, ahead + 7)); // people disagree on "next Friday"
        }
      }
      if (!found.length && (m = / the (\d{1,2}) /.exec(t)) && +m[1] <= 31) {
        const step = past ? -1 : 1;
        for (let i = 0; i < 62; i++) { const d = addDays(today, i * step); if (d.getDate() === +m[1]) { add(d); break; } }
      }
    }
    const inRange = found.filter((d) => (!min || d >= min) && (!max || d <= max));
    return { dates: inRange, outside: found.length > 0 && !inRange.length ? found[0] : null };
  }

  const STOP = new Set("a an the is it in on of to for my me i we you your our at and or be with this that was are am will would please can when if's".split(' '));
  const stem = (w) => w.replace(/'s$/, '').replace(/(ing|ed|es|s)$/, (x, _g, at) => (at >= 3 ? '' : x));

  /** Which option does the sentence mean? Returns options with a score, best first. */
  function scoreOptions(text, options) {
    // "Please text me, do not call me": words after a "not" count against, not for.
    const yes = [], no = [];
    for (const part of tidy(text).split(/[.,;!?]| but /)) {
      let neg = false;
      for (const w of words(part)) {
        if (/^(not|no|never|without)$/.test(w)) { neg = true; yes.push('not'); continue; }
        (neg ? no : yes).push(stem(w));
      }
    }
    const said = new Set(yes), denied = new Set(no);
    const phrases = options.map((o) => [o.label, ...(o.also || [])].map((p) => [...new Set(words(p).filter((w) => !STOP.has(w)).map((w) => (/^(no|never)$/.test(w) ? 'not' : stem(w))))]).filter((p) => p.length));
    const df = new Map();
    phrases.forEach((ps) => new Set(ps.flat()).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
    const weight = (w) => Math.log(1 + options.length / (df.get(w) || 1));
    const first = words(text)[0] || '';
    return options.map((o, i) => {
      let best = 0;
      for (const p of phrases[i]) {
        const negated = p.includes('not');
        let got = 0, all = 0;
        for (const w of p) {
          all += weight(w);
          if (said.has(w) || (negated && denied.has(w))) got += weight(w);
          else if (denied.has(w)) got -= weight(w);
        }
        best = Math.max(best, got / all);
      }
      if (/^(yes|yeah|yep|sure|ok|okay)$/.test(first)) best += /^yes\b/i.test(o.label) ? 0.6 : /^no\b/i.test(o.label) ? -0.6 : 0;
      if (/^(no|nope)$/.test(first)) best += /^no\b/i.test(o.label) ? 0.6 : /^yes\b/i.test(o.label) ? -0.6 : 0;
      return { ...o, score: best };
    }).sort((a, b) => b.score - a.score);
  }

  /**
   * Turns what was read into something the field can hold.
   * value: what gets written. say: what the avatar signs back. choices: what to ask when it is not clear.
   */
  function interpret(field, text, now = new Date()) {
    const t = tidy(text);
    if (!t) return { empty: true };
    if (field.kind === 'choice') {
      if (/\b(?:except|anything but|anywhere but|everything but)\b/i.test(t))
        return { choices: field.options.map((o) => ({ value: o.value, show: o.label, say: o.label })) };
      const ranked = scoreOptions(t, field.options);
      const [a, b] = ranked;
      // Never turn qualified permission or a conflicting yes/no into an unconditional Yes.
      if (a && /^yes\b/i.test(a.label) && /\b(?:only|unless|if|but|wait|no)\b/i.test(t))
        return { choices: field.options.map((o) => ({ value: o.value, show: o.label, say: o.label })) };
      if (a && a.score > 0.55 && (!b || a.score - b.score >= 0.25)) return { value: a.value, show: a.label, say: a.label };
      const maybe = ranked.filter((o) => o.score > 0.2).slice(0, 4);
      return { choices: (maybe.length > 1 ? maybe : field.options).map((o) => ({ value: o.value, show: o.label, say: o.label })) };
    }
    if (field.kind === 'date') {
      const { dates, outside } = readDates(t, { now, min: field.min, max: field.max, past: field.past });
      const as = (d) => ({ value: iso(d), show: sayDate(d), say: signDate(d) });
      if (dates.length === 1) return as(dates[0]);
      if (dates.length > 1) return { choices: dates.map(as) };
      return { none: outside ? `${sayDate(outside)} is not a day you can pick here.` : 'I did not see a day. Sign a day, like “Friday” or “January 5”.' };
    }
    if (field.kind === 'number') {
      const numbers = digits(t).replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g);
      if (numbers?.length > 1 || /\b(?:minus|negative|hundred|thousand|million|half|point|not)\b|[-−]\s*\d|\.\d+\b/.test(t.toLowerCase().replace(/(\d+)\.\d+/g, '$1')))
        return { none: 'Please sign one number, or type it instead.' };
      const m = numbers;
      return m ? { value: m[0], show: m[0], say: m[0] } : { none: 'I did not see a number.' };
    }
    if (field.kind === 'tel') {
      const d = digits(t).replace(/\D/g, '');
      if (d.length < 7) return { none: 'I did not see a full phone number.' };
      const show = d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d;
      return { value: show, show, say: d.split('').join(' ') };
    }
    if (field.kind === 'email') {
      const e = t.toLowerCase().replace(/\s+at\s+/g, '@').replace(/\s+dot\s+/g, '.').replace(/^(my )?(email|e-mail)( address)? is /, '').replace(/\s+/g, '').replace(/\.$/, '');
      return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) ? { value: e, show: e, say: e } : { none: 'I did not see a full email address.' };
    }
    let v = t;
    if (field.isName) v = v.replace(/^(hi|hello)[,.!]?\s+/i, '').replace(/^(my (full |first |last )?name is|name is|my name|i am|i'm|this is|it is|it's)\s+/i, '').replace(/[.!]+$/, '');
    else if (field.kind === 'line' && sentences(v).length === 1 && v.split(' ').length <= 4) v = v.replace(/\.$/, '');
    if (field.isName && /^(no|yes|none|hello|hi|name|my name|thank you|good morning)$/i.test(v)) return { none: 'I did not see a name.' };
    return { value: v, show: v, say: field.isName ? `My name is ${v}.` : v, free: true };
  }

  const YES = /^(yes|yeah|yep|yup|right|correct|ok|okay|good|perfect|exactly|that is it|that is right|that is correct|that is good|this is right|it is right|it is correct)\b/;
  const NO = /^(no|nope|wrong|not|incorrect|that is wrong|that is not|it is wrong|this is wrong|again|sign again)\b/;
  /** 'yes', 'no', or null. Long sentences are never taken as a yes. */
  function yesOrNo(text) {
    const t = words(text).join(' ').replace(/\bthat's\b/g, 'that is').replace(/\bit's\b/g, 'it is');
    if (!t || t.split(' ').length > 6) return null;
    if (NO.test(t) || /\b(not|wrong|no)\b/.test(t)) return 'no';
    // A positive prefix alone can introduce a correction ("Yes, but Monday").
    const rest = t.replace(YES, '').trim();
    return YES.test(t) && (!rest || YES.exec(rest)?.[0] === rest) ? 'yes' : null;
  }

  /* ------------------------------------------------------------------ *
   * 2. The live call with Sign-Speak
   * ------------------------------------------------------------------ */

  const SAY_ERROR = {
    visitor_limit: 'You have used SignField many times today. Please type your answer.',
    credit_cap: 'This demo has used up its free credits. Please type your answer.',
    insufficient_credits: 'SignField is out of credits. Please type your answer.',
    quota_exceeded: 'SignField is out of credits. Please type your answer.',
    account_suspended: 'SignField is turned off right now. Please type your answer.',
    too_many_waiting: 'Too many people are in line. Try again soon, or type.',
    waiting_timeout: 'The wait was too long. Try again, or type.',
    origin_not_allowed: 'This SignField server does not serve this site.',
  };

  class Call {
    constructor({ watch = false } = {}) {
      this.watch = watch;
      this.state = 'new';
      this.on = () => {};
      this.job = null;
      this.pending = [];
      this.video = Object.assign(document.createElement('video'), { muted: true, autoplay: true, playsInline: true });
      this.ready = new Promise((ok, no) => { this._ok = ok; this._no = no; });
      this.ready.catch(() => {});
    }

    async start() {
      this.set('connecting');
      try {
        const res = await fetch(cfg.server + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar: cfg.avatar, watch: this.watch }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error?.message || 'No session'), { code: data.error?.code });
        if (this.state === 'closed') return;
        this.secret = data.client_secret.value;
        const base = data.api_base;
        const pc = (this.pc = new RTCPeerConnection({ iceServers: data.ice_servers }));
        this.events = pc.createDataChannel('sign-speak-events');
        this.events.onmessage = (e) => { try { this.receive(JSON.parse(e.data)); } catch { /* not ours */ } };
        pc.ontrack = (e) => { if (e.track.kind === 'video') { this.video.srcObject = new MediaStream([e.track]); this.video.play().catch(() => {}); } };
        pc.onconnectionstatechange = () => this.network();
        pc.onicecandidate = ({ candidate }) => { this.pending.push(candidate); this.trickle(); };
        // The API reads the first section as audio and the second as video. We never send sound.
        pc.addTransceiver('audio', { direction: 'recvonly' });
        this.sender = pc.addTransceiver('video', { direction: 'sendrecv', sendEncodings: [{ maxBitrate: 1000000 }] }).sender;
        if (this.camera) await this.sender.replaceTrack(this.camera);
        await pc.setLocalDescription(await pc.createOffer());
        let answer;
        for (let attempt = 0; ; attempt++) {
          answer = await fetch(base + '/realtime/calls', { method: 'POST', headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/sdp' }, body: pc.localDescription.sdp });
          if (answer.status !== 503 || attempt === 2) break; // the client secret still works after a 503
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        }
        if (answer.status !== 201) {
          const err = await answer.json().catch(() => ({}));
          throw Object.assign(new Error(err.error?.message || 'No answer'), { code: err.error?.code });
        }
        this.url = new URL(answer.headers.get('Location'), base).href;
        if (this.state === 'closed') return this.hangup();
        await pc.setRemoteDescription({ type: 'answer', sdp: quickStart(await answer.text()) });
        this.trickle();
        this.guard = setTimeout(() => { if (this.state === 'connecting') this.fail({ code: 'timeout' }); }, 12000);
        this.limit = setTimeout(() => this.fail({ code: 'paused' }), cfg.maxSeconds * 1000);
      } catch (e) {
        this.fail(e);
      }
    }

    set(state, detail) { this.state = state; this.on('state', state, detail); }

    fail(e) {
      if (this.state === 'closed') return;
      const code = e?.code || 'unavailable';
      this.close();
      this._no(Object.assign(new Error(code), { code }));
      this.on('failed', code);
    }

    network() {
      const s = this.pc?.connectionState;
      clearTimeout(this.lost);
      if (s === 'failed') this.fail({ code: 'lost' });
      else if (s === 'disconnected') { this.on('shaky'); this.lost = setTimeout(() => this.fail({ code: 'lost' }), 4000); }
      else if (s === 'connected' && this.state === 'live') this.on('steady');
      else if (s === 'connected') { clearTimeout(this.guard); this.guard = setTimeout(() => { if (this.state === 'connecting') this.fail({ code: 'timeout' }); }, 15000); }
    }

    trickle() {
      if (!this.url || !this.pending.length) return;
      const by = new Map();
      let end = false;
      for (const c of this.pending.splice(0)) {
        if (!c || !c.candidate) { end = true; continue; }
        if (!by.has(c.sdpMid)) by.set(c.sdpMid, []);
        by.get(c.sdpMid).push('a=' + c.candidate);
      }
      const lines = [];
      for (const [mid, list] of by) {
        const kind = this.pc.getTransceivers().find((t) => t.mid === mid)?.receiver.track.kind ?? 'audio';
        lines.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, `a=mid:${mid}`, ...list);
      }
      if (end) lines.push('a=end-of-candidates');
      fetch(this.url, { method: 'PATCH', headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/trickle-ice-sdpfrag' }, body: lines.join('\r\n') + '\r\n' }).catch(() => {});
    }

    send(event) {
      if (this.events?.readyState === 'open') this.events.send(JSON.stringify({ event_id: 'evt_' + Math.random().toString(36).slice(2) + Date.now().toString(36), ...event }));
    }

    /** track: a camera track, or null. While `sharing` is false Sign-Speak only gets black frames. */
    setCamera(track) { this.camera = track; this.sender?.replaceTrack(track).catch(() => {}); }

    receive(m) {
      switch (m.type) {
        case 'session.waiting': this.set('waiting', m.queue_position ?? m.session?.queue_position ?? null); clearTimeout(this.guard); break;
        case 'session.admitted': clearTimeout(this.guard); clearInterval(this.meter); this.meter = setInterval(() => this.measure(), 1500); this.set('live'); this._ok(); break;
        case 'sign_activity_detection.activity': this.on('activity', m.state); break;
        case 'slr.transcript.delta': this.on('guess', m); break;
        case 'slr.transcript.done': this.on('answer', m); break;
        case 'slg.render.started': if (this.job) { this.job.items.add(m.item_id); this.job.got += letters(m.text); this.job.live = true; this.arm(9000); this.job.onsentence(m.text.replace(/\bF-R-I\b/g, 'Friday')); } break;
        case 'slg.render.done':
          if (!this.job?.items.has(m.item_id)) break; // the end of something we cut off before
          if (m.status === 'canceled' || this.job.got >= this.job.want * 0.9) this.finish(m.status === 'canceled' ? 'canceled' : 'done');
          else this.arm(6000);
          break;
        case 'error': if (m.fatal || m.error?.fatal) this.fail({ code: m.error?.code || 'unavailable' }); else this.on('warning', m.error?.code); break;
        case 'session.ended': if (this.state !== 'closed') this.fail({ code: m.reason === 'expired' ? 'paused' : m.reason === 'worker_error' ? 'lost' : m.reason }); break;
      }
    }

    arm(ms) { clearTimeout(this.job.timer); const job = this.job; job.timer = setTimeout(() => { if (this.job === job) this.finish('late'); }, ms); }
    finish(how) { const job = this.job; this.job = null; clearTimeout(job.timer); setTimeout(() => job.ok(how), how === 'done' ? 900 : 0); /* the picture runs behind the news: let the last sign finish */ }

    /** On a slow line the browser shrinks the camera picture until the signing is a blur. Say so, do not guess. */
    async measure() {
      if (!this.camera?.enabled) { this.last = null; return; }
      const all = await this.pc.getStats().catch(() => null);
      for (const x of all?.values() || []) {
        if (x.type !== 'outbound-rtp' || x.kind !== 'video') continue;
        const was = this.last; this.last = { at: x.timestamp, bytes: x.bytesSent };
        if (!was || x.timestamp <= was.at) return;
        const kbps = ((x.bytesSent - was.bytes) * 8) / (x.timestamp - was.at);
        const blurry = x.qualityLimitationReason === 'bandwidth' && (kbps < 150 || x.frameHeight < 300);
        this.blur = blurry ? (this.blur || 0) + 1 : 0;
        if (this.blurry !== this.blur >= 2) { this.blurry = this.blur >= 2; this.on('blurry', this.blurry); }
        return;
      }
    }

    /** Signs the sentences. Resolves 'done', 'canceled' or 'late' (the avatar did not come in time). */
    async sign(list, onsentence = () => {}) {
      list = list.map(spellFriday);
      if (this.job) { this.send({ type: 'slg.cancel' }); this.finish('canceled'); }
      return new Promise((ok) => {
        const job = (this.job = { ok, onsentence, items: new Set(), got: 0, want: letters(list.join('')) });
        // The avatar waits for the end of a sentence. Without a full stop it would keep waiting.
        const ask = () => { for (const text of list) this.send({ type: 'slg.render', text: /[.?!]$/.test(text) ? text : text + '.' }); };
        ask();
        // It starts within 4 seconds. Now and then it never does: then ask once more.
        job.timer = setTimeout(() => { if (this.job !== job) return; this.send({ type: 'slg.cancel' }); ask(); this.arm(12000); }, 7000);
      });
    }
    hush() { if (this.job) { this.send({ type: 'slg.cancel' }); this.finish('canceled'); } }

    hangup() {
      if (this.url && this.secret) fetch(this.url, { method: 'DELETE', headers: { Authorization: `Bearer ${this.secret}` }, keepalive: true }).catch(() => {});
      this.url = null;
    }
    close() {
      if (this.state === 'closed') return;
      this.state = 'closed';
      for (const t of [this.guard, this.lost, this.limit, this.meter]) clearTimeout(t);
      if (this.job) this.finish('canceled');
      this.hangup();
      if (this.pc) { this.pc.onconnectionstatechange = this.pc.onicecandidate = null; this.pc.close(); }
    }
  }
  const spelledOut = (f) => (f.kind === 'tel' ? 'Signed numbers' : f.kind === 'email' ? 'Signed email addresses' : f.isName ? 'Spelled names' : null);
  /** Chrome starts at 300 kbps and climbs slowly, so the first signs of an answer arrive as a blur. Start higher. */
  const quickStart = (sdp) => sdp.replace(/(m=video \S+ \S+ (\d+)[^]*?)(?=m=|$)/, (all, part, pt) => {
    const line = new RegExp(`a=fmtp:${pt} [^\\r\\n]*`);
    return line.test(part) ? part.replace(line, (l) => l + ';x-google-start-bitrate=800') : part.replace(new RegExp(`a=rtpmap:${pt} [^\\r\\n]*\\r?\\n`), (l) => l + `a=fmtp:${pt} x-google-start-bitrate=800\r\n`);
  });
  const letters = (t) => String(t).replace(/[^a-z0-9]/gi, '').length;

  /* ------------------------------------------------------------------ *
   * 3. Drawing the avatar with no box around it
   * ------------------------------------------------------------------ */

  /** The video is double height: colour on top, its alpha below. The GPU puts the two together. */
  class Figure {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = (this.gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false }));
      if (gl) {
        const shader = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return s; };
        const p = gl.createProgram();
        gl.attachShader(p, shader(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;uniform vec4 r;void main(){v=r.xy+(a*.5+.5)*r.zw;gl_Position=vec4(a,0,1);}'));
        gl.attachShader(p, shader(gl.FRAGMENT_SHADER, `precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec2 px;
          void main(){
            if(v.x<0.||v.x>1.||v.y<0.||v.y>1.){gl_FragColor=vec4(0.);return;}
            float y=1.-v.y;
            vec3 c=texture2D(t,vec2(v.x,clamp(y*.5,0.,.5-px.y))).rgb;
            float a=texture2D(t,vec2(v.x,clamp(.5+y*.5,.5+px.y,1.))).r;
            a=smoothstep(.12,.92,a);
            gl_FragColor=vec4(c*a,a);}`));
        gl.linkProgram(p);
        gl.useProgram(p);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const a = gl.getAttribLocation(p, 'a');
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
        this.r = gl.getUniformLocation(p, 'r');
        this.px = gl.getUniformLocation(p, 'px');
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      } else this.flat = canvas.getContext('2d');
      this.tick = this.tick.bind(this);
    }
    show(video) { this.source = video; if (!this.running) { this.running = true; requestAnimationFrame(this.tick); } }
    stop() { this.running = false; }
    tick() {
      if (!this.running) return;
      requestAnimationFrame(this.tick);
      const v = this.source, c = this.canvas;
      if (!v || v.readyState < 2 || !v.videoWidth) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(c.clientWidth * ratio), h = Math.round(c.clientHeight * ratio);
      if (!w || !h) return;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const vw = v.videoWidth, vh = v.videoHeight / 2;
      // Stand on the bottom edge. Fill the height, but always keep the middle 74% so hands stay in view.
      const scale = Math.min(h / vh, w / (vw * 0.74));
      const rw = w / (vw * scale), rh = h / (vh * scale);
      const gl = this.gl;
      if (!gl) { this.flat.clearRect(0, 0, w, h); this.flat.drawImage(v, 0, 0, vw, vh, (w - vw * scale) / 2, h - vh * scale, vw * scale, vh * scale); return; }
      gl.viewport(0, 0, w, h);
      gl.uniform4f(this.r, 0.5 - rw / 2, 0, rw, rh);
      gl.uniform2f(this.px, 1 / vw, 1 / (vh * 2));
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v); } catch { return; }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      this.drawn = true;
    }
  }

  /**
   * Watches the mirror picture for movement, on this device, ten times a second.
   * Sign Activity Detection in the live session knows better what signing is, but it says so one or two
   * seconds late, and it can miss a short YES. So movement opens the shutter, and either one can close it.
   */
  class Eye {
    constructor(video) { this.video = video; this.c = Object.assign(document.createElement('canvas'), { width: 48, height: 36 }); this.g = this.c.getContext('2d', { willReadFrequently: true }); this.floor = 0; }
    watch(onstart, onstop, still) {
      this.rest();
      Object.assign(this, { last: null, settle: 6, hot: 0, moving: false, quiet: 0, began: 0, still });
      this.timer = setInterval(() => {
        const n = this.look();
        if (n === null || this.settle-- > 0) return; // people are still finding their place
        const busy = n > Math.max(0.016, this.floor * 3);
        const t = performance.now();
        if (!this.moving) {
          this.hot = busy ? this.hot + 1 : 0;
          if (!busy) this.floor = this.floor * 0.95 + n * 0.05; // a noisy camera raises the bar
          if (this.hot >= 2) { this.moving = true; this.began = this.quiet = t; onstart(); }
        } else if (busy) this.quiet = t;
        else if (t - this.quiet > this.still) { this.moving = false; this.hot = 0; onstop(this.quiet - this.began); }
      }, 100);
    }
    rest() { clearInterval(this.timer); this.timer = null; }
    /** How much of the picture changed since last time, 0 to 1. */
    look() {
      if (this.video.readyState < 2) return null;
      this.g.drawImage(this.video, 0, 0, 48, 36);
      const d = this.g.getImageData(0, 0, 48, 36).data, was = this.last;
      this.last = d;
      if (!was) return null;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] + d[i + 1] + d[i + 2] - was[i] - was[i + 1] - was[i + 2]) > 42) n++;
      n /= d.length / 4;
      return n > 0.7 ? 0 : n; // everything changed at once: that is the light, not a person
    }
  }

  /* ------------------------------------------------------------------ *
   * 4. Finding fields, and writing to them
   * ------------------------------------------------------------------ */

  const TEXTLIKE = { text: 'line', search: 'line', '': 'line', email: 'email', tel: 'tel', number: 'number', date: 'date' };
  // Never offer to sign a secret. It would go through a camera and a third party.
  const SECRET = /\b(password|passcode|pin|ssn|social security|passport|card number|cvv|cvc|security code|bank account|routing)\b/i;

  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const textOf = (el) => {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll('input,select,textarea,button,option,script,style,signfield-button').forEach((n) => n.remove());
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  const byIds = (ids) => (ids || '').split(/\s+/).filter(Boolean).map((i) => textOf(document.getElementById(i))).filter(Boolean).join(' ');

  function questionFor(el, group) {
    const own = (group || el).dataset.signfieldAsk || el.dataset.signfieldAsk;
    if (own) return own;
    let q = group ? textOf(group.querySelector('legend')) || group.getAttribute('aria-label') || byIds(group.getAttribute('aria-labelledby'))
      : byIds(el.getAttribute('aria-labelledby')) || el.getAttribute('aria-label') || [...(el.labels || [])].map(textOf).join(' ') || el.placeholder || el.title || el.name;
    q = (q || 'Your answer').replace(/\(?\b(required|optional)\b\)?/gi, '').replace(/[*:]+\s*$/, '').replace(/\s+/g, ' ').trim();
    return /[.?!]$/.test(q) ? q : q + '?';
  }

  function describe(el) {
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (el.disabled || el.readOnly || el.closest('[data-signfield="off"]')) return null;
    const group = type === 'radio' ? el.closest('fieldset,[role=radiogroup]') || el.parentElement.parentElement : null;
    const kind = el.localName === 'textarea' ? 'long' : el.localName === 'select' ? (el.multiple ? null : 'choice') : type === 'radio' ? 'choice' : TEXTLIKE[type];
    if (!kind) return null;
    const ask = questionFor(el, group);
    const auto = (el.autocomplete || '').toLowerCase();
    if (/^cc-|password|one-time-code/.test(auto) || SECRET.test(`${ask} ${el.name} ${el.id}`.replace(/[_-]/g, ' '))) return null;
    const f = { el, kind, ask, box: group || el, clip: (group || el).dataset.signfieldClip || el.dataset.signfieldClip || null };
    f.isName = kind === 'line' && (/name$/.test(auto) || /\bname\b/i.test(ask + ' ' + el.name));
    if (kind === 'date') { f.min = fromIso(el.min); f.max = fromIso(el.max); f.past = f.max ? f.max <= new Date() : /\b(start|began|begin|since|happen|birth|last|did)\b/i.test(ask); }
    const also = (n) => (n.dataset.signfieldAlso || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (el.localName === 'select') f.options = [...el.options].filter((o) => o.value !== '' && !o.disabled).map((o) => ({ value: o.value, label: o.textContent.trim(), also: also(o) }));
    if (type === 'radio') {
      f.radios = [...(el.form || document).querySelectorAll('input[type=radio]')].filter((r) => r.name === el.name);
      if (f.radios[0] !== el) return null; // one button for the whole group
      f.options = f.radios.map((r) => ({ value: r.value, label: [...(r.labels || [])].map(textOf).join(' ') || r.value, also: also(r) }));
    }
    return f;
  }

  const readField = (f) => (f.radios ? f.radios.find((r) => r.checked)?.value || '' : f.el.value);
  function writeField(f, value) {
    if (f.radios) {
      const r = f.radios.find((x) => x.value === value);
      if (r) r.click();
      else for (const x of f.radios) if (x.checked) { x.checked = false; x.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    // Go through the prototype setter, so React and friends notice the change.
    const proto = { textarea: HTMLTextAreaElement, select: HTMLSelectElement, input: HTMLInputElement }[f.el.localName].prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(f.el, value);
    f.el.dispatchEvent(new Event('input', { bubbles: true }));
    f.el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* ------------------------------------------------------------------ *
   * 5. What people see
   * ------------------------------------------------------------------ */

  const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif';

  const BUTTON_CSS = `
    :host{all:initial;position:absolute!important;left:0;top:0;margin:0!important;z-index:5;width:0;height:0;display:block}
    :host([hidden]){display:none}
    button{position:absolute;box-sizing:border-box;margin:0;border:2px solid #101418;border-radius:3px;background:#fff;color:#101418;
      font:700 13px/1 ${FONT};letter-spacing:.02em;padding:0 9px;height:32px;min-width:44px;cursor:pointer;white-space:nowrap}
    button::after{content:"";position:absolute;inset:-8px}
    button:hover{background:#101418;color:#fff}
    button:focus-visible{outline:3px solid #0b57d0;outline-offset:2px}
    button[aria-expanded=true]{background:#f2c14e;color:#101418}
    i{position:absolute;box-sizing:border-box;border:3px solid #101418;box-shadow:0 0 0 3px #f2c14e;border-radius:4px;pointer-events:none;display:none}
    :host([data-active]) i{display:block}
    @media (forced-colors:active){button,i{border-color:ButtonText}}`;

  const PANEL_CSS = `
    :host{all:initial;--ink:#101418;--paper:#fff;--line:#c4cacd;--soft:#eef1f1;--ask:#8fc9c1;--check:#f2c14e;--bad:#b3261e;--bar:34px;
      position:fixed;z-index:2147483000;right:0;top:0;bottom:0;width:min(440px,100vw);display:block;font:400 17px/1.4 ${FONT};color:var(--ink)}
    :host([hidden]){display:none}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .panel{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--paper);border-left:3px solid var(--ink)}
    header{display:flex;align-items:stretch;border-bottom:2px solid var(--ink);min-height:44px}
    ol{display:flex;flex:1;margin:0;padding:0;list-style:none}
    li{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;font-size:14px;font-weight:600;color:#4b555a;border-right:1px solid var(--line);padding:0 4px;white-space:nowrap}
    li[aria-current]{color:var(--ink);background:var(--tone);box-shadow:inset 0 -4px 0 var(--ink)}
    li.past::before{content:"";width:5px;height:10px;border:solid var(--ink);border-width:0 2.5px 2.5px 0;transform:rotate(42deg) translate(-1px,-2px)}
    .x{border:0;background:none;font:600 15px/1 ${FONT};color:var(--ink);padding:0 16px;min-width:64px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
    h2{margin:0;padding:12px 18px 12px;font-size:23px;line-height:1.22;font-weight:700;letter-spacing:-.01em;text-wrap:balance}
    h2 small{display:block;font-size:15px;font-weight:500;letter-spacing:0;margin-top:3px;color:#39434a}
    .stage{position:relative;flex:1 1 300px;min-height:210px;background:var(--tone);overflow:hidden;border-block:2px solid var(--ink)}
    .stage canvas,.stage video{display:block}
    .main{position:absolute;left:0;top:var(--bar);width:100%;height:calc(100% - var(--bar))}
    video{transform:scaleX(-1);object-fit:cover;background:#22292d}
    .pip{position:absolute;right:10px;top:calc(var(--bar) + 10px);width:116px;height:92px;border:2px solid var(--ink);background:var(--tone);z-index:2}
    [data-yours] .pip{width:188px;height:149px} [data-yours][data-view=check] canvas{width:calc(100% - 184px)}
    .stage[data-view=answer]{display:flex;flex-direction:column;padding-top:var(--bar);background:var(--ask)}
    [data-view=answer] canvas{position:static;flex:1 1 0;min-height:96px;width:100%;height:auto;border:0;background:none}
    [data-view=answer] video{position:static;flex:0 1 auto;width:100%;height:auto;min-height:0;max-height:calc(100% - 96px);object-fit:contain;border-top:2px solid var(--ink)}
    [data-view=answer] .caption{position:static;background:var(--ink)}
    .again{position:absolute;right:10px;top:calc(var(--bar) + 10px);z-index:2;width:96px;min-height:40px;border:2px solid var(--ink);background:#fff;font:600 13px/1.1 ${FONT};color:var(--ink);cursor:pointer;padding:4px}
    .chip{position:absolute;left:0;right:0;top:0;height:var(--bar);z-index:3;margin:0;display:flex;align-items:center;gap:9px;background:var(--ink);color:#fff;padding:0 18px;white-space:nowrap;font-size:16px;font-weight:600;line-height:1.2}
    .chip::before{content:"";flex:none;width:12px;height:12px;background:#9aa4a9}
    .chip[data-s=turn]::before{background:#fff;border-radius:50%}
    .chip[data-s=signing]::before{background:#ff5a4d;border-radius:50%}
    .chip[data-s=reading]::before{background:var(--check);transform:rotate(45deg)}
    .chip[data-s=avatar]::before{background:var(--ask);border-radius:50%}
    .chip[data-s=bad]{background:var(--bad)} .chip[data-s=bad]::before{background:#fff}
    .stage[data-hot] video{border-top:8px solid #ff5a4d}
    .caption{position:absolute;left:0;right:0;bottom:0;margin:0;background:rgba(16,20,24,.92);color:#fff;padding:11px 18px;font-size:20px;line-height:1.3;font-weight:500;z-index:1}
    .caption:empty{display:none}
    .caption small{display:block;font-size:14px;font-weight:600;color:#cfd6d9}
    .body{padding:14px 18px 0;overflow:auto;max-height:44%;flex:0 1 auto}
    .body:empty{display:none}
    .body p{margin:0 0 10px} .body p.quiet{font-size:15px;color:#39434a}
    .row{display:block;text-align:left;white-space:normal;color:var(--ink);font-weight:400;border:0;border-left:6px solid var(--line);padding:4px 0 6px 12px;margin:0 0 10px}
    .row[data-now]{border-left-color:var(--ink);background:#fff3cf}
    .row strong{display:block;font-size:20px;line-height:1.3;font-weight:650}
    .row em{font-style:normal;font-size:14px;font-weight:700;background:var(--check);padding:1px 6px}
    .row .said{display:block;font-size:15px;color:#39434a}
    .link{border:0;background:none;padding:8px 14px 8px 0;min-height:36px;font:600 15px/1.2 ${FONT};color:var(--ink);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
    textarea,input[type=text]{width:100%;font:400 18px/1.35 ${FONT};color:var(--ink);background:#fff;border:2px solid var(--ink);border-radius:3px;padding:8px 10px;margin:0 0 6px}
    label.tick{display:flex;gap:10px;align-items:flex-start;font-size:15px;line-height:1.35;padding:4px 0 8px}
    label.tick input{width:20px;height:20px;margin:0;flex:none;accent-color:var(--ink)}
    .acts{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px 18px}
    .acts button,.choice{border:2px solid var(--ink);border-radius:3px;background:#fff;color:var(--ink);font:650 17px/1.15 ${FONT};min-height:52px;padding:8px 12px;cursor:pointer}
    .acts button.go{background:var(--ink);color:#fff}
    .acts button.wide{grid-column:1/-1}
    .choice{display:block;width:100%;text-align:left;margin:0 0 8px;font-size:18px}
    .acts button:hover,.choice:hover{box-shadow:inset 0 0 0 2px var(--ink)} .acts button.go:hover{background:#2c3840}
    footer{border-top:1px solid var(--line);padding:8px 18px 10px;font-size:14px;line-height:1.35;color:#39434a;display:flex;gap:9px;align-items:baseline}
    footer::before{content:"";flex:none;width:10px;height:10px;border:2px solid #4b555a;border-radius:50%}
    footer b{display:block;width:fit-content;margin-top:3px;background:var(--check);color:var(--ink);padding:1px 6px}
    footer[data-on]{color:var(--ink);font-weight:600} footer[data-on]::before{background:#d92d20;border-color:#d92d20}
    :focus-visible{outline:3px solid #0b57d0;outline-offset:2px} h2:focus{outline:0}
    [data-tone=ask]{--tone:var(--ask)} [data-tone=answer]{--tone:#d5dbdd} [data-tone=check]{--tone:var(--check)}
    @media (max-width:640px){
      :host{width:100vw;height:100dvh;bottom:auto}
      .panel{border-left:0} h2{font-size:21px;padding:9px 14px} .stage{min-height:200px}
      .body{padding:12px 14px 0} .acts{padding:10px 14px} footer{padding:7px 14px 9px;font-size:13px}
      li{font-size:13px}
      [data-yours] .pip{width:150px;height:119px} [data-yours][data-view=check] canvas{width:100%}
    }
    @media (max-height:640px){
      header{min-height:38px} h2{font-size:17px;padding:6px 14px;text-wrap:pretty}
      .stage{flex:1 1 130px;min-height:130px} .body{flex:0 0 auto;max-height:36%;padding-top:8px} .body p{margin-bottom:6px} .body p.quiet{font-size:14px;line-height:1.3}
      .row{margin-bottom:4px} .row strong{font-size:18px}
      :host{--bar:25px} .chip{font-size:14px;padding:0 14px}
      .pip{width:84px;height:66px;top:33px;right:8px} [data-yours] .pip{width:120px;height:95px} [data-yours][data-view=check] canvas{width:calc(100% - 116px)} .again{top:33px;right:8px;width:84px;min-height:36px}
      .acts{gap:8px;padding:8px 14px} .acts button{min-height:44px;font-size:16px;padding:6px 8px}
      .caption{font-size:17px;padding:6px 14px} footer{font-size:12px;line-height:1.3;padding:5px 14px 6px}
    }
    @media (forced-colors:active){.stage,.pip,.row{border-color:CanvasText}.chip::before{forced-color-adjust:none}}`;

  function root(host, css) {
    const r = host.attachShadow({ mode: 'open' });
    try { const s = new CSSStyleSheet(); s.replaceSync(css); r.adoptedStyleSheets = [s]; } catch { const s = document.createElement('style'); s.textContent = css; r.append(s); }
    return r;
  }
  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'on') for (const [e, f] of Object.entries(v)) n.addEventListener(e, f);
      else if (k in n && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return n;
  }

  class Panel {
    build() {
      this.host = document.createElement('signfield-panel');
      this.host.hidden = true;
      const r = root(this.host, PANEL_CSS);
      this.steps = ['Question', 'You sign', 'Check'].map((t) => h('li', {}, t));
      this.title = h('h2', { id: 'q', tabindex: '-1' });
      this.canvas = h('canvas', { class: 'main', role: 'img', 'aria-label': 'Signing avatar' });
      this.mirror = h('video', { muted: true, autoplay: true, playsInline: true, class: 'pip', 'aria-label': 'Your camera' });
      this.chip = h('p', { class: 'chip', role: 'status' });
      this.caption = h('p', { class: 'caption' });
      this.replay = h('button', { class: 'again', type: 'button', hidden: true, on: { click: () => this.ask(true) } }, 'Question again');
      this.stage = h('div', { class: 'stage' }, this.canvas, this.mirror, this.replay, this.chip, this.caption);
      this.body = h('div', { class: 'body' });
      this.acts = h('div', { class: 'acts' });
      this.foot = h('footer', {});
      this.rail = h('ol', { 'aria-label': 'Steps' }, this.steps);
      this.panel = h('section', { class: 'panel', role: 'dialog', 'aria-labelledby': 'q' },
        h('header', {}, this.rail, h('button', { class: 'x', type: 'button', on: { click: () => this.close() } }, 'Close')),
        this.title, this.stage, this.body, this.acts, this.foot);
      r.append(this.panel);
      this.panel.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') this.close();
        if (e.key === 'Tab' && this.panel.getAttribute('aria-modal') === 'true') this.trap(e);
      });
      this.figure = new Figure(this.canvas);
      this.eye = new Eye(this.mirror);
      this.clip = Object.assign(document.createElement('video'), { muted: true, playsInline: true, crossOrigin: 'anonymous', preload: 'auto' });
      document.body.append(this.host);
    }

    trap(e) {
      const all = [...this.panel.querySelectorAll('button,input,textarea')].filter((x) => x.offsetParent !== null);
      const at = this.host.shadowRoot.activeElement;
      if (e.shiftKey && at === all[0]) { e.preventDefault(); all.at(-1).focus(); }
      else if (!e.shiftKey && at === all.at(-1)) { e.preventDefault(); all[0].focus(); }
    }

    /* ---- opening and closing ---- */

    open(field, { auto = false } = {}) {
      this.show();
      this.run = (this.run || 0) + 1;
      this.field?.button?.active(false);
      this.field = field;
      this.pieces = [];
      this.fixed = [];
      this.slot = null;
      this.misses = 0;
      this.retries = 0;
      this.before = readField(field);
      field.button?.active(true);
      field.box.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      this.title.replaceChildren(field.ask);
      this.rail.hidden = false;
      this.connect();
      this.ask(auto);
      if (!auto) this.title.focus({ preventScroll: true });
    }

    async say(text, from) {
      this.show();
      this.run = (this.run || 0) + 1;
      this.field?.button?.active(false);
      this.field = null;
      this.from = from;
      this.retries = 0;
      this.rail.hidden = true;
      this.title.replaceChildren('In ASL');
      this.view('say', 'ask');
      this.caption.textContent = '';
      this.body.replaceChildren(h('p', {}, text));
      this.text = text;
      this.actions(['Watch again', () => this.signText(), 'go wide']);
      this.title.focus({ preventScroll: true });
      this.connect(true);
      this.signText();
    }
    async signText() {
      const run = this.run;
      this.status('wait', 'Getting ready');
      if (!(await this.whenLive(run))) return;
      this.status('avatar', 'Signing');
      this.playLive();
      const how = await this.call.sign(sentences(this.text), (s) => { this.caption.textContent = letters(s) === letters(this.text) ? '' : s; });
      if (run === this.run && how !== 'canceled') this.status('done', how === 'late' ? 'The avatar is slow. Try again.' : 'Done');
      this.touch();
    }

    show() {
      if (!this.host) this.build();
      if (!this.host.isConnected) document.body.append(this.host);
      clearTimeout(this.warm);
      this.host.hidden = false;
      this.panel.setAttribute('aria-modal', String(matchMedia('(max-width:640px)').matches));
    }

    close() {
      if (!this.host || this.host.hidden) return;
      this.run++;
      this.host.hidden = true;
      this.figure.stop();
      this.clip.pause();
      this.call?.hush();
      this.stopCamera();
      clearTimeout(this.idle);
      clearTimeout(this.auto);
      const back = this.field?.button?.button || this.from;
      this.field?.button?.active(false);
      this.warm = setTimeout(() => { this.call?.close(); this.call = null; }, cfg.warmSeconds * 1000);
      back?.focus?.({ preventScroll: true });
    }

    typeInstead() { const f = this.field; this.close(); f.el.focus(); }

    /* ---- the line to Sign-Speak ---- */

    connect(watch = false) {
      if (this.call && this.call.state !== 'closed' && (watch || !this.call.watch)) return this.call;
      this.call?.close();
      this.blurry = false;
      const call = (this.call = new Call({ watch }));
      call.setCamera(this.sendTrack || null);
      this.shutter = null;
      this.waiting = [];
      call.on = (type, a, b) => { if (this.call === call) this.heard(type, a, b); };
      call.start();
      return call;
    }

    async whenLive(run) {
      while (run === this.run) {
        const call = this.call;
        try { await call.ready; return run === this.run && call === this.call; } catch { if (call === this.call) return false; }
      }
      return false;
    }

    heard(type, a, b) {
      if (this.host.hidden) { if (type === 'failed') this.call = null; return; }
      if (type === 'state') return this.lineChanged(a, b);
      if (type === 'failed') return this.lineFailed(a);
      if (type === 'shaky') return this.status('wait', 'Weak connection');
      if (type === 'steady') return this.resumeChip();
      if (type === 'blurry') { this.blurry = a; return this.lights(); }
      if (type === 'activity') return this.activity(a);
      if (type === 'guess') return this.guess(a);
      if (type === 'answer') return this.answered(a);
    }

    lineChanged(state, position) {
      this.touch();
      if (state === 'waiting' && (this.now === 'answer' || this.now === 'say' || !this.playingClip)) this.status('wait', position ? (position === 1 ? 'You are next in line' : `In line: number ${position}`) : 'Waiting for a free line');
      if (state === 'live' && this.now === 'answer') this.listen();
    }

    lineFailed(code) {
      this.share(false);
      const again = /^(lost|timeout|internal_error|overloaded|unavailable|upstream_error)$/.test(code);
      if (again && this.retries < 2) {
        this.retries++;
        this.status('bad', 'Connection lost. Trying again');
        const run = this.run, watch = !this.field;
        setTimeout(() => { if (run === this.run) { this.connect(watch); this.status('wait', 'Connecting again'); this.resume(run); } }, 800 * this.retries);
        return;
      }
      if (code === 'paused') {
        this.status('wait', 'Paused');
        return this.halt('SignField paused because nobody was signing. Your answers are safe.', 'Go on');
      }
      this.status('bad', 'Not connected');
      this.halt(SAY_ERROR[code] || 'I cannot reach the sign language service. Try again, or type your answer.', SAY_ERROR[code] ? null : 'Try again');
    }

    /** Stops here and says why. An answer that is already on screen can still be used. */
    halt(message, retry) {
      this.halted = true;
      this.note(message);
      const go = retry && [retry, () => { this.halted = false; this.retries = 0; const watch = !this.field; this.note(''); this.connect(watch); this.resume(this.run); }, 'go'];
      if (this.now === 'check' && this.pieces.length) return this.actions(['Yes, write it', () => this.accept(), 'go'], retry && [retry, go[1], ''], ['Type instead', () => this.typeInstead(), 'wide']);
      this.actions(go, this.field ? ['Type instead', () => this.typeInstead(), retry ? '' : 'go wide'] : ['Close', () => this.close(), '']);
    }

    resume(run) {
      if (!this.field) return this.signText();
      if (this.now === 'check') return this.signBack();
      if (this.now === 'answer') return this.answer(this.slot, true);
      if (this.now === 'ask' && !this.field.clip) return this.ask();
      if (this.now === 'ask') { this.askActions(); this.status('done', 'Your turn next'); }
    }
    resumeChip() { if (this.now === 'answer') this.status('turn', 'Your turn. Sign now'); else if (this.now === 'check' && this.sharing) this.status('turn', 'Sign YES or NO'); else if (this.call?.job) this.status('avatar', 'Signing'); else this.status('done', 'Connected'); }

    /** Every sign of life pushes back the automatic hang-up. */
    touch() {
      clearTimeout(this.idle);
      this.idle = setTimeout(() => { if (this.call && this.call.state !== 'closed') this.call.fail({ code: 'paused' }); }, cfg.idleSeconds * 1000);
    }

    /* ---- the camera ---- */

    async startCamera() {
      if (this.stream?.active) return true;
      if (!navigator.mediaDevices?.getUserMedia) { this.cameraTrouble('This page cannot use a camera.'); return false; }
      const run = this.run;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' } });
        // Permission can arrive after Close, or after a new field has opened.
        if (run !== this.run) { stream.getTracks().forEach((track) => track.stop()); return false; }
        this.stream = stream;
      } catch (e) {
        if (run !== this.run) return false;
        this.cameraTrouble(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in your browser, then try again.' : e.name === 'NotFoundError' ? 'I cannot find a camera.' : 'Another app may be using the camera.');
        return false;
      }
      const track = this.stream.getVideoTracks()[0];
      track.contentHint = 'motion';
      track.onended = () => { if (!this.host.hidden) this.cameraTrouble('The camera stopped.'); };
      this.sendTrack = track.clone(); // the mirror stays on while the copy we send goes black
      this.sendTrack.enabled = false;
      this.mirror.srcObject = this.stream;
      this.call?.setCamera(this.sendTrack);
      return true;
    }
    cameraTrouble(text) {
      this.stopCamera();
      this.view('ask', 'ask');
      this.status('bad', 'No camera');
      this.note(text);
      this.actions(['Try again', () => this.answer(this.slot), 'go'], ['Type instead', () => this.typeInstead(), '']);
    }
    stopCamera() {
      this.sendTrack?.stop();
      this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
      this.stream = this.sendTrack = null;
      if (this.mirror) this.mirror.srcObject = null;
      this.call?.setCamera(null);
      this.share(false);
    }
    share(on) {
      if (this.sendTrack) this.sendTrack.enabled = on;
      this.sharing = Boolean(on && this.sendTrack);
      if (!on) { this.eye?.rest(); if (this.shutter) this.shut(true); }
      this.lights();
    }
    lights() {
      if (!this.foot) return;
      this.foot.toggleAttribute('data-on', this.sharing);
      const text = (this.stream && cfg.cameraName ? cfg.cameraName + ' ' : '') + (this.sharing ? 'Camera on. Video is going to Sign-Speak to be read.' : this.stream ? 'Camera paused. No video is being sent.' : 'Camera off.');
      this.foot.replaceChildren(h('span', {}, text, this.sharing && this.blurry && h('b', { role: 'status' }, 'Slow connection. Your video is blurry, so I may read it wrong.')));
      this.mirror.hidden = !this.stream;
      this.stage.toggleAttribute('data-yours', this.sharing); // your turn: see yourself bigger
    }

    /* ---- small drawing helpers ---- */

    view(name, tone) {
      this.now = name;
      this.halted = false;
      this.stage.dataset.view = name;
      this.panel.dataset.tone = tone;
      const at = { ask: 0, answer: 1, check: 2, pick: 2, done: 2 }[name];
      this.steps.forEach((li, i) => { li.className = i < at || name === 'done' ? 'past' : ''; li.toggleAttribute('aria-current', i === at && name !== 'done'); if (i === at) li.setAttribute('aria-current', 'step'); });
      const camera = name === 'answer';
      this.canvas.className = camera ? '' : 'main';
      this.mirror.className = camera ? '' : 'pip';
      this.replay.hidden = !camera;
      this.stage.removeAttribute('data-hot');
      this.caption.textContent = '';
      this.share(false);
      this.body.replaceChildren();
      this.touch();
    }
    status(kind, text) { if (this.chip.textContent !== text) this.chip.textContent = text; this.chip.dataset.s = kind; }
    note(text) { this.body.querySelector('.note')?.remove(); if (text) this.body.prepend(h('p', { class: 'note', role: 'alert' }, text)); }
    actions(...list) {
      const had = this.acts.contains(this.host.shadowRoot.activeElement) || this.body.contains(this.host.shadowRoot.activeElement);
      const lost = had || !this.host.shadowRoot.activeElement;
      this.acts.replaceChildren(...list.filter(Boolean).map(([text, fn, cls]) => h('button', { type: 'button', class: cls || '', on: { click: fn } }, text)));
      if (lost && !this.host.hidden) this.acts.querySelector('.go')?.focus({ preventScroll: true });
    }
    playLive() { this.playingClip = false; this.clip.pause(); if (this.call) this.figure.show(this.call.video); }

    /* ---- step 1: the question ---- */

    askActions() {
      const spelled = spelledOut(this.field);
      if (spelled) {
        this.body.replaceChildren(h('p', { class: 'quiet' }, `${spelled} are often read wrong. Typing is safer here.`));
        return this.actions(['Type it', () => this.typeInstead(), 'go'], ['Sign it', () => this.answer(), ''], ['Watch again', () => this.ask(true), 'wide']);
      }
      if (!this.stream) this.body.replaceChildren(h('p', { class: 'quiet' }, 'Your camera video goes to Sign-Speak, a sign language AI company, to be turned into English. This page does not save it.'));
      this.actions(['Answer in ASL', () => this.answer(), 'go wide'], ['Watch again', () => this.ask(true), ''], ['Type instead', () => this.typeInstead(), '']);
    }

    async ask(auto = false) {
      const run = ++this.run, f = this.field;
      const slot = this.slot;
      this.view('ask', 'ask');
      this.slot = slot;
      this.askActions();
      this.call?.hush();
      if (f.clip) {
        const url = new URL(f.clip, document.baseURI).href;
        this.playingClip = true;
        this.status('avatar', 'Signing the question');
        if (this.clip.src !== url) this.clip.src = url;
        this.clip.currentTime = 0;
        this.figure.show(this.clip);
        const ended = new Promise((ok) => { this.clip.onended = () => ok(true); this.clip.onerror = () => ok(false); });
        const played = await this.clip.play().then(() => ended, () => false);
        if (run !== this.run) return;
        if (!played) { f.clip = null; return this.ask(auto); }
      } else {
        this.status('wait', 'Getting ready');
        if (this.call?.state === 'closed' || !this.call) this.connect();
        if (!(await this.whenLive(run))) return;
        this.status('avatar', 'Signing the question');
        this.playLive();
        const how = await this.call.sign(sentences(f.ask));
        if (run !== this.run || how === 'canceled') return;
        if (how === 'late') this.note('The avatar did not come. The question is written above.');
      }
      this.status('done', 'Your turn next');
      this.touch();
      if (this.stream && auto && !spelledOut(f)) this.answer(this.slot);
    }

    /* ---- step 2: the person signs ---- */

    /** slot: which sentence is being signed again, or null for the whole answer. */
    async answer(slot = null, again = false) {
      const run = ++this.run;
      this.slot = slot;
      this.call?.hush();
      this.clip.pause();
      if (!(await this.startCamera()) || run !== this.run) return;
      this.view('answer', 'answer');
      this.steadyGuess = steadyGuess();
      this.lastGuess = '';
      if (slot === 'more') this.body.replaceChildren(h('p', { class: 'quiet' }, 'Sign the next part. What you have stays.'));
      else if (slot !== null && this.pieces[slot]) this.body.replaceChildren(h('p', { class: 'quiet' }, 'Sign only this part again. The rest stays.'), h('div', { class: 'row' }, h('strong', {}, this.pieces[slot].text)));
      else if (again) this.note('Please sign that again.');
      else if (this.misses) this.body.replaceChildren(h('p', { class: 'quiet' }, 'It helps to sign a full sentence, with your face and hands in view, in good light.'));
      this.actions(['Start by hand', () => this.byHand(), ''], ['Type instead', () => this.typeInstead(), '']);
      this.status('wait', 'Getting ready');
      if (!this.call || this.call.state === 'closed') this.connect();
      if (this.call.state === 'waiting') this.lineChanged('waiting', null);
      if (this.call.state === 'live') this.listen();
    }
    listen() {
      this.figure.show(this.playingClip ? this.clip : this.call.video);
      this.share(true);
      this.hand = false;
      this.waiting = [];
      this.watchFor(this.field.kind === 'long' ? 1500 : 1000);
      this.retries = 0;
      this.status('turn', 'Your turn. Sign now');
      this.touch();
      this.tell('answer');
    }
    /** Lets the page know it is the person's turn. */
    tell(step) { document.dispatchEvent(new CustomEvent('signfield:turn', { detail: { step, field: this.field.el, part: this.slot } })); }
    /** Opens and closes one stretch of signing. */
    watchFor(still) {
      this.eye.watch(() => { if (this.sharing && !this.hand) this.startReading(20); }, (ms) => { if (!this.hand) this.shut(ms < 350); }, still);
    }
    startReading(preroll) {
      if (this.shutter || this.call?.state !== 'live' || this.waiting?.some((x) => !x.ignore)) return;
      this.shutter = { seen: false, hand: this.hand, at: performance.now() };
      this.call.send({ type: 'slr.start', preroll_frames: preroll });
      this.signing(true);
      // Movement with no signing in it: a person walks by, or fixes the light.
      this.shutter.timer = setTimeout(() => { if (this.shutter && !this.shutter.seen && !this.hand) this.shut(true); }, 8000);
      clearTimeout(this.slow);
    }
    /** ignore: what comes back is not an answer. */
    shut(ignore = false) {
      const one = this.shutter;
      if (!one) return;
      this.shutter = null;
      clearTimeout(one.timer);
      clearTimeout(one.still);
      one.ignore = ignore;
      one.end = performance.now();
      one.ms = one.end - one.at;
      (this.waiting ||= []).push(one);
      this.call?.send({ type: 'slr.stop' });
      if (ignore) { if (this.sharing) { this.stage.removeAttribute('data-hot'); this.resumeChip(); } return; }
      this.signing(false);
    }
    byHand() {
      if (this.call?.state !== 'live') return;
      if (this.shutter) { this.hand = false; this.shut(); } else { this.hand = true; this.startReading(0); }
    }
    signing(on) {
      this.touch();
      clearTimeout(this.slow);
      this.stage.toggleAttribute('data-hot', on);
      this.status(on ? 'signing' : 'reading', on ? 'I see you signing' : 'Reading your signs');
      if (this.now === 'answer') this.actions([on ? 'I am done' : 'Start by hand', () => this.byHand(), on ? 'go' : ''], ['Type instead', () => this.typeInstead(), '']);
      if (!on) this.slow = setTimeout(() => { this.waiting = []; if (this.now === 'answer') this.missed(); else this.resumeChip(); }, 15000);
    }
    /** Sign Activity Detection from the live session. */
    activity(state) {
      if (!this.sharing || this.hand) return;
      this.touch();
      if (state === 'signing') { const last = this.shutter || this.waiting?.at(-1); if (last) last.seen = true; else { this.startReading(45); if (this.shutter) this.shutter.seen = true; } }
      else if (this.shutter?.seen) this.shut();
    }
    guess(m) {
      if (this.now !== 'answer' || !this.sharing) return;
      this.touch();
      const t = this.steadyGuess(m.text);
      if (!t || t === this.lastGuess) return;
      this.lastGuess = t;
      this.caption.replaceChildren(h('small', {}, 'Reading so far'), t);
      // Some people never sit quite still. When nothing new has been read for a while, the answer is over.
      const one = this.shutter;
      if (one) { clearTimeout(one.still); one.still = setTimeout(() => { if (this.shutter === one && !one.hand) this.shut(); }, 8000); }
    }
    missed() {
      this.misses++;
      this.answer(this.slot).then(() => { if (this.now === 'answer') this.status('bad', 'I did not catch that. Sign again'); });
    }

    answered(m) {
      // Readings come back in order. But a blip we chose to ignore sometimes gets no reading at all,
      // and then a clear reading that comes late belongs to the real signing after it.
      const [first, next] = this.waiting || [];
      if (first?.ignore && next && !next.ignore && performance.now() - first.end > 3000 && m.confidence >= cfg.unsureBelow) this.waiting.shift();
      const one = this.waiting?.shift();
      if (one?.ignore) return;
      clearTimeout(this.slow);
      this.hand = false;
      // The recognizer makes up a sentence even when nobody signs. Without a sign of signing, let it go.
      const real = !one || one.hand || one.seen || (one.ms > 1800 && m.confidence >= 0.8);
      const text = real || this.now === 'check' ? tidy(m.text) : '';
      if (!real && this.now === 'answer') {
        this.stage.removeAttribute('data-hot');
        return one.ms > 3200 ? this.missed() : this.resumeChip(); // long enough to have been signing: say it was not read
      }
      if (this.now === 'check' && this.sharing) return this.hearVerdict(text, !(m.confidence < cfg.unsureBelow));
      if (this.now !== 'answer') return;
      if (!text) return this.missed();
      const got = interpret(this.field, text);
      const piece = { said: text, seg: m.segments?.length === 1 ? m.segments[0].id : null, unsure: this.blurry || (typeof m.confidence === 'number' && m.confidence < cfg.unsureBelow) };
      if (got.none) { this.misses++; return this.answer(this.slot).then(() => { this.status('bad', 'Sign again'); this.body.replaceChildren(h('p', {}, 'I read: “' + text + '”'), h('p', { role: 'alert' }, got.none)); }); }
      if (got.choices) return this.pick(text, got.choices, piece);
      if (got.free && !this.field.isName) {
        const fresh = [];
        for (const seg of m.segments?.length ? m.segments : [{ id: null, text }]) for (const s of sentences(seg.text)) fresh.push({ ...piece, said: null, seg: seg.id, text: s, say: s });
        if (!fresh.length) return this.missed();
        if (this.slot === 'more') { this.pieces.push(...fresh); return this.check(fresh); }
        if (this.slot !== null) this.pieces.splice(this.slot, 1, ...fresh.map((p) => ({ ...p, fixes: this.pieces[this.slot]?.seg })));
        else this.pieces = fresh;
        const only = this.slot !== null ? fresh : null;
        return this.check(only);
      }
      this.pieces = [{ ...piece, text: got.show, value: got.value, say: got.say, said: this.field.kind === 'line' ? null : text }];
      this.check();
    }

    pick(text, choices, piece) {
      const run = ++this.run;
      this.view('pick', 'check');
      this.playLive();
      this.status('done', 'Which one?');
      this.body.replaceChildren(h('p', {}, 'I read: “' + text + '”'), h('p', {}, h('b', {}, 'Which one do you mean?')),
        ...choices.map((c) => h('button', { type: 'button', class: 'choice', on: { click: () => { if (run === this.run) { this.pieces = [{ ...piece, text: c.show, value: c.value, say: c.say, said: text, unsure: false }]; this.check(); } } } }, c.show)));
      this.actions(['Sign again', () => this.answer(), ''], ['Type instead', () => this.typeInstead(), '']);
    }

    /* ---- step 3: the answer comes back in ASL ---- */

    check(only = null) {
      ++this.run;
      this.slot = null;
      this.view('check', 'check');
      this.draw();
      this.signBack(only);
    }

    draw() {
      const many = this.pieces.length > 1;
      this.rows = this.pieces.map((p, i) => h('div', { class: 'row' },
        p.said && p.said !== p.text ? h('span', { class: 'said' }, 'I read: “' + p.said + '”') : null,
        h('strong', {}, p.text), p.unsure ? h('em', {}, 'Not sure about this') : null,
        h('div', {},
          many ? h('button', { type: 'button', class: 'link', 'aria-label': 'Sign again: ' + p.text, on: { click: () => this.redo(i) } }, 'Sign this part again') : null,
          this.field.kind === 'choice' || this.field.kind === 'date' ? null : h('button', { type: 'button', class: 'link', 'aria-label': 'Fix the text: ' + p.text, on: { click: () => this.edit(i) } }, 'Fix the text'))));
      this.body.replaceChildren(...this.rows, this.fixed.length || this.pieces.some((p) => p.fixes || p.edited) ? this.consent() : '');
      this.actions(['Yes, write it', () => this.accept(), 'go'], [many ? 'No, sign it all again' : 'No, sign again', () => this.redo(null), ''], ['Watch again', () => this.signBack(), this.field.kind === 'long' ? '' : 'wide'], this.field.kind === 'long' ? ['Add more', () => this.answer('more'), ''] : null);
    }
    consent() {
      return h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: Boolean(this.teach), on: { change: (e) => { this.teach = e.target.checked; } } }), 'Share my fix with Sign-Speak, so it reads ASL better. My words go with it.');
    }

    async signBack(only = null) {
      const run = ++this.run;
      this.share(false);
      this.stage.removeAttribute('data-hot');
      this.status('wait', 'Getting ready to sign it back');
      if (!this.call || this.call.state === 'closed') this.connect();
      if (!(await this.whenLive(run))) return;
      this.playLive();
      const list = (only || this.pieces);
      const parts = list.flatMap((p) => sentences(p.say).map((text) => ({ text, row: this.pieces.indexOf(p) })));
      let at = -1;
      const how = await this.call.sign(parts.map((p) => p.text), (text) => {
        if (run !== this.run) return;
        at = Math.min(at + 1, parts.length - 1);
        this.status('avatar', 'This is what I read');
        this.caption.textContent = parts.length > 1 || letters(text) !== letters(this.pieces[0].text) ? text : '';
        this.rows.forEach((r, i) => r.toggleAttribute('data-now', i === parts[at].row));
      });
      if (run !== this.run || how === 'canceled') return;
      this.rows.forEach((r) => r.removeAttribute('data-now'));
      this.touch();
      if (how === 'late') this.note('The avatar did not come. Please check the words, or press Watch again.');
      this.status('done', 'Is that right?');
      if (this.stream) { this.share(true); this.waiting = []; this.watchFor(800); this.caption.replaceChildren(h('small', {}, 'Press Yes, or sign it'), 'Is that what you mean?'); this.status('turn', 'Sign YES or NO'); this.tell('check'); }
    }

    hearVerdict(text, sure = true) {
      const v = sure ? yesOrNo(text) : null;
      if (v === 'yes') return this.accept(true);
      if (v === 'no') { if (this.pieces.length === 1) return this.redo(null); this.status('turn', 'Which part is wrong?'); return this.note('Which part is wrong? Pick it below'); }
      this.status('turn', 'Sign YES or NO');
      if (text && sure) this.caption.replaceChildren(h('small', {}, 'I read: “' + text + '”'), 'Sign YES or NO, or press a button.');
    }

    redo(i) {
      const wrong = i === null ? this.pieces : [this.pieces[i]];
      for (const p of wrong) if (p.seg) rate(p.seg, 'bad'); // a rating only, no words
      if (i === null) this.fixed = this.pieces.filter((p) => p.seg).map((p) => p.seg);
      this.answer(i);
    }

    edit(i) {
      ++this.run;
      this.call?.hush();
      this.share(false);
      this.caption.textContent = '';
      this.status('done', 'Fix the text');
      const p = this.pieces[i];
      const input = h(this.field.kind === 'long' ? 'textarea' : 'input', { type: this.field.kind === 'long' ? null : 'text', 'aria-label': 'Your answer', rows: this.field.kind === 'long' ? '3' : null });
      input.value = p.text;
      const save = () => {
        const text = input.value.trim();
        if (!text) return this.redo(this.pieces.length > 1 ? i : null);
        const got = this.field.kind === 'line' || this.field.kind === 'long' ? { value: text, show: text, say: this.field.isName ? `My name is ${text}.` : text } : interpret(this.field, text);
        if (!got.value) return this.note(got.none || 'Please check this.');
        this.pieces[i] = { text: got.show, value: got.value, say: got.say, seg: p.seg, edited: got.show !== p.text };
        this.check([this.pieces[i]]);
      };
      if (input.localName === 'input') input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
      this.rows[i].replaceChildren(input);
      this.actions(['Show me in ASL', save, 'go'], ['Cancel', () => this.check(), '']);
      input.focus();
    }

    accept(bySign = false) {
      const f = this.field, value = f.kind === 'long' || (f.kind === 'line' && !f.isName) ? this.pieces.map((p) => p.text).join(' ') : this.pieces[0].value;
      writeField(f, value);
      const whole = this.pieces.map((p) => p.text).join(' ');
      for (const p of this.pieces) {
        if (p.fixes) rate(p.fixes, 'bad', this.teach && p.text);
        else if (p.edited && p.seg) rate(p.seg, 'bad', this.teach && p.text);
        else if (p.seg) rate(p.seg, 'good');
      }
      if (this.teach) for (const seg of this.fixed) rate(seg, 'bad', whole);
      this.call?.hush();
      ++this.run;
      this.view('done', 'ask');
      this.playLive();
      this.status('done', 'Written');
      const next = nextField(f);
      this.body.replaceChildren(h('p', {}, 'Your form now says:'), h('div', { class: 'row' }, h('strong', {}, this.pieces.map((p) => p.text).join(' '))), h('p', { class: 'quiet' }, 'Nothing has been sent. You can change it any time.'));
      this.actions(
        next ? ['Next: ' + next.ask, () => this.open(next, { auto: Boolean(this.stream) }), 'go wide'] : ['Done', () => this.close(), 'go wide'],
        ['Undo', () => { writeField(f, this.before); this.open(f, { auto: Boolean(this.stream) }); }, ''], next ? ['Close', () => this.close(), ''] : null);
      const run = this.run;
      // The person is standing back from the keyboard, so go on without a press.
      if (bySign && next) { this.status('done', 'Written. Next question soon'); this.auto = setTimeout(() => { if (run === this.run) this.open(next, { auto: true }); }, 2600); }
    }
  }

  function rate(segment_id, rating, correction) {
    const body = { segment_id, rating };
    if (correction) body.correction = correction;
    fetch(cfg.server + '/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }

  /* ------------------------------------------------------------------ *
   * 6. A button for every field
   * ------------------------------------------------------------------ */

  const panel = new Panel();
  const buttons = new Map();

  class FieldButton {
    constructor(field) {
      this.field = field;
      field.button = this;
      this.host = document.createElement('signfield-button');
      const r = root(this.host, BUTTON_CSS);
      this.button = h('button', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': 'Answer in ASL: ' + field.ask, title: 'Answer in ASL' }, 'ASL');
      this.button.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const now = describe(field.el) || field; now.button = this; this.field = now; panel.open(now); });
      this.ring = h('i');
      r.append(this.ring, this.button);
      (field.radios ? field.box : field.el.parentNode).insertBefore(this.host, field.radios ? null : field.el.nextSibling);
      this.place = this.place.bind(this);
      this.watch = new ResizeObserver(this.place);
      this.watch.observe(field.box);
      this.place();
    }
    place() {
      const box = this.field.box.getBoundingClientRect();
      const shown = box.width > 0 && box.height > 0;
      this.host.hidden = !shown;
      if (!shown) return;
      const at = this.host.getBoundingClientRect();
      const x = box.left - at.left, y = box.top - at.top;
      const w = this.button.offsetWidth || 48, hgt = 32;
      // Date, number and select have their own control on the right edge. Leave it free.
      const own = /^(date|number)$/.test(this.field.kind) || this.field.el.localName === 'select' ? 38 : 6;
      const pad = this.field.radios ? getComputedStyle(this.field.box) : null;
      const top = pad ? Math.max(0, parseFloat(pad.paddingTop) - 4) : this.field.kind === 'long' ? 6 : Math.max(0, (box.height - hgt) / 2);
      this.button.style.cssText = `left:${x + box.width - w - (pad ? Math.max(4, parseFloat(pad.paddingRight)) : own)}px;top:${y + top}px`;
      this.ring.style.cssText = `left:${x - 3}px;top:${y - 3}px;width:${box.width + 6}px;height:${box.height + 6}px`;
    }
    active(on) { this.host.toggleAttribute('data-active', on); this.button.setAttribute('aria-expanded', String(on)); this.place(); }
    remove() { this.watch.disconnect(); this.host.remove(); }
  }

  function scan() {
    for (const el of document.querySelectorAll('input,textarea,select')) {
      const known = buttons.get(el);
      if (known) { if (!known.host.isConnected) { known.remove(); buttons.delete(el); } else { known.place(); continue; } }
      const f = describe(el);
      if (f && visible(f.box)) buttons.set(el, new FieldButton(f));
    }
    for (const [el, b] of buttons) if (!el.isConnected) { b.remove(); buttons.delete(el); }
    for (const el of document.querySelectorAll('[data-signfield-say]')) {
      if (el.querySelector(':scope > signfield-button') || !textOf(el)) continue;
      const host = document.createElement('signfield-button');
      const r = root(host, BUTTON_CSS.replace(':host{all:initial;position:absolute!important;left:0;top:0;margin:0!important;z-index:5;width:0;height:0;display:block}', ':host{all:initial;display:inline-block;margin-left:10px!important;vertical-align:middle}').replace('button{position:absolute', 'button{position:relative'));
      const b = h('button', { type: 'button', 'aria-label': 'See this in ASL: ' + textOf(el).slice(0, 80) }, 'See in ASL');
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); panel.say(el.getAttribute('data-signfield-say') || textOf(el), b); });
      r.append(b);
      el.append(host);
    }
  }

  function nextField(f) {
    const all = [...document.querySelectorAll('input,textarea,select')].filter((e) => buttons.has(e));
    const i = all.indexOf(f.el);
    for (const el of all.slice(i + 1)) {
      const b = buttons.get(el), d = describe(el);
      if (!d || !visible(d.box) || readField(d)) continue;
      d.button = b; b.field = d;
      return d;
    }
    return null;
  }

  let soon;
  const later = () => { clearTimeout(soon); soon = setTimeout(scan, 120); };
  function begin() {
    scan();
    new MutationObserver((list) => { if (list.some((m) => m.target.localName !== 'signfield-button' && m.target.localName !== 'signfield-panel')) later(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'class', 'open'] });
    addEventListener('resize', later);
    addEventListener('load', later);
    document.fonts?.ready.then(later);
    addEventListener('pagehide', () => { panel.call?.close(); panel.call = null; });
    let away;
    document.addEventListener('visibilitychange', () => {
      clearTimeout(away);
      if (!panel.call || !panel.host || panel.host.hidden) return;
      // Nobody is looking: stop sending video at once, and hang up soon after.
      if (document.hidden) { panel.share(false); away = setTimeout(() => panel.call?.fail({ code: 'paused' }), 20000); }
      else if (panel.now === 'answer' && panel.call.state === 'live') panel.listen();
    });
  }

  window.SignField = {
    version: '1.0.0',
    config: cfg,
    scan,
    open: (el) => { const b = buttons.get(el); if (b) b.button.click(); return Boolean(b); },
    say: (text) => panel.say(text, document.activeElement),
    close: () => panel.close(),
    // for tests and for people who want to check how answers are read
    read: { interpret, readDates, scoreOptions, yesOrNo, sentences, tidy, steadyGuess, describe },
  };
  if (document.body) begin(); else addEventListener('DOMContentLoaded', begin);
})();
