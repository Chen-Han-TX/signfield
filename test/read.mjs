// How sentences become form values. Runs in a real Chrome, because that is where the code lives.
import { launch } from './lib.mjs';
import { startServer } from '../server/node.js';
const site = await startServer({ port: 0, env: { SIGN_SPEAK_API_KEY: 'none' } });
const browser = await launch();
const page = await browser.newPage();
await page.goto(`http://localhost:${site.port}/`);
await page.waitForFunction(() => window.SignField);
let bad = 0, n = 0;
const same = (name, got, want) => { n++; if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${name}\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`); } };

// Tuesday, December 29, 2026
const read = (sel, text) => page.evaluate((s, t) => {
  const f = SignField.read.describe(document.querySelector(s)); const now = new Date(2026, 11, 29, 21, 0);
  if (f.kind === 'date') { f.min = s === '#visit' ? new Date(2026, 11, 30) : new Date(2025, 11, 29); f.max = s === '#visit' ? new Date(2027, 0, 26) : new Date(2026, 11, 29); f.past = s === '#started'; }
  const r = SignField.read.interpret(f, t, now); return r.value ?? (r.choices ? r.choices.map((c) => c.value) : r.none ? 'none' : r.empty ? 'empty' : r);
}, sel, text);

for (const [t, w] of [
  ['It started yesterday morning.', '2026-12-28'], ['He started yesterday morning.', '2026-12-28'], ['The day before yesterday.', '2026-12-27'], ['Three days ago.', '2026-12-26'], ['It started two weeks ago.', '2026-12-15'],
  ['Last Friday.', '2026-12-25'], ['On Sunday.', '2026-12-27'], ['Today.', '2026-12-29'], ['This morning.', '2026-12-29'], ['December 20th.', '2026-12-20'], ['Tuesday.', '2026-12-22'], ['A month ago.', '2026-11-29'], ['The 24th.', '2026-12-24'],
  ['The sink is broken.', 'none'], ['Tomorrow.', 'none'],
]) same('started: ' + t, await read('#started', t), w);
for (const [t, w] of [
  ['You can come on Friday morning.', '2027-01-01'], ['Tomorrow after 3:00 in the afternoon.', '2026-12-30'], ['The day after tomorrow.', '2026-12-31'], ['January 5.', '2027-01-05'], ['January five', '2027-01-05'], ['January twenty first is good.', '2027-01-21'],
  ['The 5th of January.', '2027-01-05'], ['1/12', '2027-01-12'], ['Next Friday.', ['2027-01-01', '2027-01-08']], ['Friday or Monday.', ['2027-01-01', '2027-01-04']], ['In three days.', '2027-01-01'], ['The day after Thursday.', '2027-01-01'], ['The day before Saturday.', '2027-01-01'], ['The day after Sunday.', '2027-01-04'], ['Any day but Monday.', 'none'], ['Not next Friday.', 'none'], ['Not Friday.', 'none'], ['Except tomorrow.', 'none'], ['Not Wednesday, Friday.', '2027-01-01'], ['Yesterday.', 'none'], ['Any time.', 'none'], ['Tuesday', '2027-01-05'],
]) same('visit: ' + t, await read('#visit', t), w);
for (const [t, w] of [['It is in the kitchen.', 'Kitchen'], ['Kitchen', 'Kitchen'], ["It's in the bathroom, near the toilet.", 'Bathroom'], ['The bedroom.', 'Bedroom'], ['Not the kitchen, the bathroom.', 'Bathroom'], ['The living room.', 'Living room'], ['The washing machine in the laundry room.', 'Shared area'],
  ['Anything but Kitchen.', ['Kitchen', 'Bathroom', 'Bedroom', 'Living room', 'Shared area']], ['I like pizza.', ['Kitchen', 'Bathroom', 'Bedroom', 'Living room', 'Shared area']]]) same('room: ' + t, await read('#room', t), w);
for (const [t, w] of [['Yes, you can come in when I am not home.', 'yes'], ["Yes, you can come in when I'm not home.", 'yes'], ["Please wait until I'm home.", 'no'], ['No, please wait until I am home.', 'no'], ["No, don't come in.", 'no'], ['Yes.', 'yes'], ['No.', 'no'], ['Sure, use your key.', 'yes'], ['Only when I am home.', 'no'], ['Only come in when I am there.', ['yes', 'no']], ['Yes, but wait until I am home.', ['yes', 'no']], ['Yes or no.', ['yes', 'no']], ['The dog is brown.', ['yes', 'no']]]) same('entry: ' + t, await read('[name=entry]', t), w);
for (const [t, w] of [['Please text me. Do not call me.', 'text'], ['Please text me, do not call me.', 'text'], ['Email is best.', 'email'], ['Send me an email.', 'email'], ['Call me on my video phone.', 'video'], ['VP.', 'video'], ['Email me, not text.', 'email'], ["Please text me, don't call me.", 'text'], ["I don't call, I text.", 'text'], ["My cell phone didn't call me.", ['text', 'email', 'video']], ['Call me.', ['text', 'email', 'video']]]) same('contact: ' + t, await read('[name=contact]', t), w);
for (const [t, w] of [['My name is Dana Ries.', 'Dana Ries'], ["Hello, I'm Dana Reyes.", 'Dana Reyes'], ['Dana Reyes', 'Dana Reyes'], ['No.', 'none']]) same('name: ' + t, await read('#who', t), w);
for (const [t, w] of [['585 555 0142', '585-555-0142'], ['five eight five five five five zero one four two', '585-555-0142'], ['My number is 5550142.', '5550142'], ['Call me.', 'none']]) same('phone: ' + t, await read('#phone', t), w);
same('credits are not an answer', await read('#problem', 'Captioned by aslcaptions.com'), 'empty');
same('a made-up helpline is not an answer', await read('#problem', 'You can also call 1-800-273-8255 or text 1-800-283-82'), 'empty');
same('credits are cut out', await read('#problem', 'The sink leaks. Captioned by aslcaptions.com'), 'The sink leaks.');

for (const t of ['-3', 'two or three', 'one hundred', '.5', '2.5']) {
  same('number: ' + t, await page.evaluate((s) => SignField.read.interpret({ kind: 'number' }, s).value ?? null, t), t === '2.5' ? '2.5' : null);
}

for (const t of ['February 29, 2027', '2/29/2027', 'February 29, 2028']) {
  same('calendar: ' + t, await page.evaluate((s) => SignField.read.interpret({ kind: 'date' }, s).value ?? null, t), t.endsWith('2028') ? '2028-02-29' : null);
}

const verdict = (t) => page.evaluate((x) => SignField.read.yesOrNo(x), t);
for (const [t, w] of [['Yes.', 'yes'], ["That's it.", 'yes'], ['Yes, that is right.', 'yes'], ["That's right.", 'yes'], ['Correct.', 'yes'], ['No.', 'no'], ['No, that is wrong.', 'no'], ["That's not right.", 'no'], ['Yes, but Monday.', null], ['Right now.', null], ['Yes or no?', 'no'], ['Yes, no.', 'no'], ['', null], ['The sink is leaking.', null], ['Yes, but the heater in my bedroom is broken too.', null], ['Right now I am at home with my dog.', null]]) same('verdict: ' + t, await verdict(t), w);

same('noise never shows, agreement does', await page.evaluate(() => { const g = SignField.read.steadyGuess(); return ['Captioned by aslcaptions.com', 'Music playing, ending.', 'fucking two', 'Kitchen.', 'Kitchen.', 'The kitchen is wet.'].map(g); }), [null, null, null, null, 'Kitchen.', 'The kitchen is wet.']);

// Which fields get a button, and which never do.
same('fields', await page.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend', `<div id="z"><label>Password <input type="password"></label><label>Card number <input name="card"></label><label>Social Security number <input></label><label>City <input id="city"></label>
    <input id="cc" autocomplete="cc-number"><label>Agree <input type="checkbox"></label><label>File <input type="file"></label><label>Color <select id="color"><option>Red</option></select></label><input readonly value="x"><div data-signfield="off"><label>Off <input></label></div></div>`);
  SignField.scan(); return [...document.querySelectorAll('#z signfield-button')].map((b) => b.shadowRoot.querySelector('button').getAttribute('aria-label'));
}), ['Answer in ASL: City?', 'Answer in ASL: Color?']);

console.log(`${n - bad} of ${n} readings are right`);
await browser.close(); site.server.close(); site.server.closeAllConnections();
process.exit(bad ? 1 : 0);
