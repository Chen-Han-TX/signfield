// The demo page itself. Nothing in here is needed to use SignField on another site.
const $ = (s) => document.querySelector(s);
const form = $('#form');

// The picture: sixteen windows, one for each apartment. The list below does the same job for keyboards.
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, at, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) n.setAttribute(k, v); n.append(...kids); return n; };
const building = $('#building'), unit = $('#unit');
{
  const ink = '#18222b', brick = '#9e3f30', dark = '#87332a', stone = '#f0e6d6';
  const wall = svg('g', {}, svg('path', { d: 'M20 40H400V330H20z', fill: brick, stroke: ink, 'stroke-width': 3 }));
  for (let row = 0; row < 28; row++) for (let i = 0; i < 9; i++) {
    if ((row * 7 + i * 5) % 11 < 4) wall.append(svg('path', { d: `M${28 + i * 41 + (row % 2) * 18} ${52 + row * 10}h17`, stroke: dark, 'stroke-width': 3 }));
  }
  building.append(wall, svg('path', { d: 'M10 40V26H26V14H394V26H410V40z', fill: stone, stroke: ink, 'stroke-width': 3, 'stroke-linejoin': 'round' }));
  for (let x = 40; x < 390; x += 22) building.append(svg('path', { d: `M${x} 27v12`, stroke: ink, 'stroke-width': 2 }));
  for (let floor = 4; floor >= 1; floor--) for (let i = 0; i < 4; i++) {
    const name = floor + 'ABCD'[i], x = 46 + i * 88 + (i > 1 ? 20 : 0), y = 58 + (4 - floor) * 66;
    if (floor === 1 && (i === 1 || i === 2)) { /* ground floor middle is still an apartment, beside the door */ }
    const g = svg('g', { class: 'w', 'data-unit': name },
      svg('path', { d: `M${x - 5} ${y - 7}h54v8h-54z`, fill: stone, stroke: ink, 'stroke-width': 2 }),
      svg('rect', { class: 'pane', x, y, width: 44, height: 40, fill: '#bcd2d6', stroke: ink, 'stroke-width': 2.5 }),
      svg('path', { d: `M${x + 22} ${y}v40M${x} ${y + 18}h44`, stroke: ink, 'stroke-width': 2, fill: 'none' }),
      svg('path', { d: `M${x - 5} ${y + 40}h54v6h-54z`, fill: stone, stroke: ink, 'stroke-width': 2 }));
    const label = svg('text', { x: x + 3, y: y + 14 }); label.textContent = name; g.append(label);
    g.addEventListener('click', () => { unit.value = name; unit.dispatchEvent(new Event('change', { bubbles: true })); });
    building.append(g);
  }
  // door, between the two middle windows
  building.append(svg('path', { d: 'M193 330V262q17-20 34 0V330z', fill: ink }), svg('path', { d: 'M199 330V268q11-12 22 0V330z', fill: '#2f5b57' }), svg('circle', { cx: 217, cy: 300, r: 2, fill: stone }));
  for (let f = 1; f <= 4; f++) for (const c of 'ABCD') unit.append(new Option('Apartment ' + f + c, f + c));
}
unit.addEventListener('change', () => document.querySelectorAll('#building .w').forEach((g) => g.toggleAttribute('data-on', g.dataset.unit === unit.value)));

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
form.started.max = day(0); form.started.min = day(-365);
form.visit.min = day(1); form.visit.max = day(28);

const MISSING = {
  problem: 'Please tell us what is broken.', room: 'Please choose a room.', started: 'Please tell us when it started.', visit: 'Please choose a day for the visit.',
  entry: 'Please tell us if we can come in.', contact: 'Please choose how we should contact you.', who: 'Please tell us your name.', unit: 'Please choose your apartment.',
};
const cellOf = (name) => (form.elements[name].length && !form.elements[name].options ? form.elements[name][0] : form.elements[name]).closest('.cell');
function complain(name, text) {
  const cell = cellOf(name);
  cell.querySelector('.err')?.remove();
  if (!text) return;
  const p = document.createElement('p');
  p.className = 'err'; p.id = name + '-err'; p.textContent = text; p.setAttribute('data-signfield-say', text);
  cell.append(p);
}
form.addEventListener('input', (e) => complain(e.target.name, ''));

const human = (v) => new Date(v + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(form));
  let first = null;
  for (const [name, text] of Object.entries(MISSING)) { const bad = !v[name]; complain(name, bad ? text : ''); if (bad && !first) first = name; }
  for (const name of ['started', 'visit']) if (v[name] && !form[name].validity.valid) { complain(name, name === 'visit' ? 'Please choose a day in the next four weeks.' : 'Please choose today or an earlier day.'); first ??= name; }
  if (first) { cellOf(first).querySelector('input,select,textarea').focus(); return; }
  const contact = { text: 'text message', email: 'email', video: 'video call' }[v.contact];
  $('#summary').textContent = `We will come on ${human(v.visit)}. ${v.entry === 'yes' ? 'We will come in if you are not home.' : 'We will wait until you are home.'} We will contact you by ${contact}.`;
  $('#lines').replaceChildren(...[['What is broken', v.problem], ['Room', v.room], ['Started', human(v.started)], ['Visit', human(v.visit)], ['If you are out', v.entry === 'yes' ? 'Come in' : 'Wait for me'], ['Contact by', contact + (v.phone ? ', ' + v.phone : '')], ['Name', v.who], ['Apartment', v.unit]].flatMap(([k, x]) => { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = x; return [a, b]; }));
  SignField.close();
  form.hidden = true;
  $('#receipt').hidden = false;
  $('#receipt').focus();
  $('#receipt').scrollIntoView({ block: 'center' });
});
$('#over').addEventListener('click', () => { form.reset(); unit.dispatchEvent(new Event('change')); form.hidden = false; $('#receipt').hidden = true; form.problem.focus(); });

const lib = new URL('signfield.js', location.href).href;
$('#snippet').textContent = `<script src="${lib}"></script>`;
$('#mark').href = `javascript:(()=>{const s=document.createElement('script');s.src=${JSON.stringify(lib)};document.body.append(s)})()`;
$('#mark').addEventListener('click', (e) => { e.preventDefault(); $('#mark').textContent = 'Drag me to your bookmarks bar'; });

$('#sample').addEventListener('change', (e) => (e.target.checked ? SampleSigner.on() : SampleSigner.off()));

// Offline mode (npm run demo): a hidden page plays the part of Sign-Speak.
fetch('api/health').then((r) => r.json()).then((x) => {
  if (!x.mock) return;
  $('#mock').hidden = false;
  if (new URLSearchParams(location.search).has('noworker')) return; // the tests bring their own
  const f = document.createElement('iframe');
  f.src = `http://${location.hostname}:${x.mock_port || 8788}/mock/worker.html`;
  f.title = 'Offline stand-in'; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;border:0;opacity:.01;pointer-events:none';
  document.body.append(f);
}).catch(() => {});
