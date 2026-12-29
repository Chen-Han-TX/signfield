// Walks the whole path in a real Chrome: question, signing, sign-back, correction, writing. Real WebRTC, scripted reading.
// Run one: node test/flow.mjs redo     See it: HEADED=1 node test/flow.mjs
import assert from 'node:assert/strict';
import { setup, visit, sleep } from './lib.mjs';
const t = await setup({ env: { CREDIT_CAP: '330' } });
const only = process.argv[2];
const S = (text, confidence = 0.95) => ({ text, confidence });
const answerASL = async (p, field) => { await p.open(field); await p.press('Answer in ASL'); };
const signed = async () => (await t.log()).filter((x) => x.at === 'signed').map((x) => x.text);

const tests = {
  async 'full: a whole form, answered in ASL'() {
    const p = await visit(t);
    await answerASL(p, '#problem');
    await p.says('I see you signing');
    assert.equal(await p.value('#problem'), '', 'nothing is written while signing');
    await p.says('This is what I read', 25000);
    assert.equal(await p.value('#problem'), '', 'nothing is written before a yes');
    assert.equal(await p.panel((r) => r.querySelector('footer').hasAttribute('data-on')), false, 'camera is paused during sign-back');
    await p.press('Yes, write it');
    assert.equal(await p.value('#problem'), 'The kitchen sink is leaking and there is water on the floor.');
    await p.press('Next: Which room');
    for (const [field, want] of [['#room', 'Kitchen'], ['#started', null], ['#visit', null]]) {
      await p.says('This is what I read', 30000);
      await p.press('Yes, write it');
      const v = await p.value(field); assert.ok(v, field); if (want) assert.equal(v, want);
      await p.press('Next:');
    }
    for (const name of ['entry', 'contact']) { await p.until((r) => r.querySelector('.stage').dataset.view === 'check', 30000); await p.press('Yes, write it'); assert.ok(await p.page.evaluate((n) => document.forms[0].elements[n].value, name)); if (name === 'entry') await p.press('Next:'); }
    const f = await p.page.evaluate(() => Object.fromEntries(new FormData(document.forms[0])));
    assert.equal(f.entry, 'yes'); assert.equal(f.contact, 'text');
    const y = new Date(); y.setDate(y.getDate() - 1); assert.equal(new Date(f.started + 'T12:00').toDateString(), y.toDateString());
    assert.equal(new Date(f.visit + 'T12:00').getDay(), 5);
    assert.ok((await signed()).includes('The day after Thursday.'), 'the avatar signs the date that will be written, not the sentence');
    assert.ok(!(await signed()).some((x) => /friday/i.test(x)), 'the avatar never signs FRIDAY as one sign');
    assert.ok(!(await p.page.evaluate(() => document.querySelector('#receipt').offsetHeight)), 'the form was not submitted');
    assert.equal((await t.log()).filter((x) => x.at === 'call').length, 1, 'one call for the whole form');
    assert.deepEqual(p.errors, []);
    await p.done();
  },

  async 'redo: only the wrong part is signed again'() {
    await t.script({ answers: [{ ...S('The heater in the bedroom does not work. Tom made a loud noise at night.'), segments: ['The heater in the bedroom does not work.', 'Tom made a loud noise at night.'] }, S('It makes a loud noise at night.')] });
    const p = await visit(t);
    await answerASL(p, '#problem');
    await p.says('Sign YES or NO', 30000);
    await p.panel((r) => [...r.querySelectorAll('.link')].filter((b) => b.textContent === 'Sign this part again')[1].click());
    await p.says('Sign only this part again');
    await p.says('Tom made a loud noise at night.');
    await p.shot('redo-part');
    const before = (await signed()).length;
    await p.until((r) => r.querySelector('.stage').dataset.view === 'check', 30000);
    await p.says('Sign YES or NO', 20000);
    assert.deepEqual((await signed()).slice(before), ['It makes a loud noise at night.'], 'only the new part is signed back');
    await p.panel((r) => r.querySelector('.tick input').click());
    await p.press('Yes, write it');
    assert.equal(await p.value('#problem'), 'The heater in the bedroom does not work. It makes a loud noise at night.');
    await sleep(300);
    const fb = (await t.log()).filter((x) => x.at === 'feedback');
    assert.equal(fb[0].rating, 'bad'); assert.equal(fb[0].correction, undefined);
    assert.ok(fb.some((x) => x.rating === 'bad' && x.correction === 'It makes a loud noise at night.' && x.segment_id === fb[0].segment_id), 'the fix goes with the segment that was wrong');
    await p.done();
  },

  async 'words stay private unless the box is ticked'() {
    await t.script({ answers: [S('My dog name is Tom.')] });
    const p = await visit(t);
    await answerASL(p, '#problem');
    await p.says('Sign YES or NO', 30000);
    await p.press('Fix the text');
    await p.panel((r) => { r.querySelector('textarea').value = 'My door will not lock.'; });
    await p.press('Show me in ASL');
    await p.says('Sign YES or NO', 20000);
    assert.ok((await signed()).includes('My door will not lock.'));
    await p.press('Yes, write it'); await sleep(300);
    assert.equal(await p.value('#problem'), 'My door will not lock.');
    const fb = (await t.log()).filter((x) => x.at === 'feedback');
    assert.ok(fb.length && fb.every((x) => x.correction === undefined));
    await p.done();
  },

  async 'saturday: a confident mistake is caught, then fixed'() {
    await t.script({ answers: [S('You can come on Saturday morning.', 0.98), S('No, that is wrong.'), S('You can come on Friday morning.', 0.97), S('Yes, that is right.')] });
    const p = await visit(t);
    await answerASL(p, '#visit');
    await p.says('Saturday, ', 25000); await p.says('Sign YES or NO', 20000);
    await p.shot('saturday');
    await p.page.evaluate(() => SampleSigner.play('yes')); // any movement; the script says "No, that is wrong."
    await p.until((r) => r.querySelector('.stage').dataset.view === 'answer', 20000);
    assert.equal(await p.value('#visit'), '');
    await p.says('Friday, ', 30000); await p.says('Sign YES or NO', 20000); assert.match((await signed()).at(-1), /^The date is \w+ \d+\.$/);
    await p.page.evaluate(() => SampleSigner.play('yes'));
    await p.says('Written', 20000);
    assert.equal(new Date(await p.value('#visit') + 'T12:00').getDay(), 5);
    await p.says('Can we come in if you are not home?', 8000); // goes on by itself after a signed yes
    await p.done();
  },

  async 'unsure: low confidence is said out loud'() {
    await t.script({ answers: [S('I live in Boston.', 0.46)] });
    const p = await visit(t); await answerASL(p, '#problem');
    await p.says('Not sure about this', 25000); await p.shot('unsure'); await p.done();
  },
  async 'choices: when it is not clear, it asks'() {
    await t.script({ answers: [S('Friday or Monday.')] });
    const p = await visit(t); await answerASL(p, '#visit');
    await p.says('Which one do you mean?', 25000); await p.shot('choices');
    await p.panel((r) => r.querySelectorAll('.choice')[1].click());
    await p.press('Yes, write it', 15000);
    assert.equal(new Date(await p.value('#visit') + 'T12:00').getDay(), 1); await p.done();
  },
  async 'empty: nothing read, says how to do better'() {
    await t.script({ answers: [{ text: '', confidence: null }, S('The door is stuck.')] });
    const p = await visit(t); await answerASL(p, '#problem');
    await p.says('I did not catch that', 25000); await p.says('It helps to sign a full sentence'); await p.shot('empty');
    await p.page.evaluate(() => SampleSigner.play('problem'));
    await p.says('The door is stuck.', 25000); await p.done();
  },
  async 'queue: shows the place in line, and waits to turn the camera on'() {
    await t.script({ queue: [3, 2, 1] });
    const p = await visit(t); await answerASL(p, '#problem');
    await p.says('In line: number', 8000); await p.shot('queue');
    assert.equal(await p.panel((r) => r.querySelector('footer').hasAttribute('data-on')), false);
    await p.says('Sign YES or NO', 40000); await p.done();
  },
  async 'drop: the network dies while signing, it comes back'() {
    await t.script({ answers: [S('The sink is leaking.')] });
    const p = await visit(t); await answerASL(p, '#problem');
    await p.says('I see you signing', 15000);
    await t.cause({ type: 'drop' });
    await p.says('Trying again', 25000); await p.shot('drop');
    await p.says('Please sign that again', 15000);
    await p.says('The sink is leaking.', 30000); await p.press('Yes, write it');
    assert.equal(await p.value('#problem'), 'The sink is leaking.'); await p.done();
  },
  async 'drop during sign-back: the answer is kept'() {
    await t.script({ answers: [S('The sink is leaking and the floor is wet and I need help today.')] });
    const p = await visit(t); await answerASL(p, '#problem');
    await p.says('This is what I read', 25000);
    await t.cause({ type: 'end', reason: 'worker_error', code: 'internal_error' });
    await p.says('Trying again', 10000); await p.says('The sink is leaking');
    await p.says('Sign YES or NO', 25000); await p.done();
  },
  async 'slow line: it says the video is blurry, and is not sure'() {
    await t.script({ answers: [S('The sink is leaking.', 0.99)] });
    const p = await visit(t);
    await p.page.evaluate(() => { let n = 0; RTCPeerConnection.prototype.getStats = async () => new Map([['o', { type: 'outbound-rtp', kind: 'video', timestamp: (n += 1500), bytesSent: n * 4, frameHeight: 240, qualityLimitationReason: 'bandwidth' }]]); });
    await answerASL(p, '#problem');
    await p.says('Your video is blurry', 20000); await p.shot('slow');
    await p.says('Not sure about this', 25000); await p.done();
  },
  async 'credits run out before, and during'() {
    await t.script({ mint: { status: 402, code: 'insufficient_credits' } });
    let p = await visit(t); await p.open('#problem'); await p.says('out of credits', 10000); await p.shot('credits');
    await p.press('Type instead'); assert.equal(await p.page.evaluate(() => document.activeElement.id), 'problem'); await p.done();
    await t.script({ answers: [S('The sink is leaking.')] });
    p = await visit(t); await answerASL(p, '#problem'); await p.says('This is what I read', 25000);
    await t.cause({ type: 'end', reason: 'quota_exceeded', code: 'insufficient_credits' });
    await p.says('out of credits', 8000); await p.press('Yes, write it');
    assert.equal(await p.value('#problem'), 'The sink is leaking.', 'an answer already on screen is not lost'); await p.done();
  },
  async 'busy server: a 503 is tried again with the same secret'() {
    await t.script({ call: { status: 503, code: 'overloaded', once: true } });
    const p = await visit(t); await answerASL(p, '#problem'); await p.says('Sign YES or NO', 30000);
    assert.equal((await t.log()).filter((x) => x.at === 'mint').length, 1); await p.done();
  },
  async 'no camera, or blocked'() {
    await t.script({});
    const p = await visit(t, '/?noworker', { sample: false });
    await p.page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')); });
    await answerASL(p, '#problem'); await p.says('The camera is blocked'); await p.shot('blocked');
    await p.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => { window.grant = resolve; });
    });
    await p.press('Try again');
    assert.equal(await p.page.evaluate(async () => {
      SignField.close();
      const stream = document.createElement('canvas').captureStream();
      window.grant(stream);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return stream.active;
    }), false, 'late permission must not leave the camera running');
    await p.done();
  },
  async 'idle: hangs up by itself, and goes on when asked'() {
    await t.script({});
    const p = await visit(t); await p.page.evaluate(() => { SignField.config.idleSeconds = 2; });
    await p.open('#problem'); await p.says('SignField paused', 15000); await sleep(300);
    assert.ok((await t.log()).some((x) => x.at === 'hangup'), 'hung up');
    await p.page.evaluate(() => { SignField.config.idleSeconds = 45; });
    await p.press('Go on'); await p.press('Answer in ASL'); await p.says('Sign YES or NO', 30000); await p.done();
  },
  async 'close: camera stops at once, the call ends soon'() {
    await t.script({});
    const p = await visit(t); await p.page.evaluate(() => { SignField.config.warmSeconds = 1; });
    await answerASL(p, '#problem'); await p.says('I see you signing', 15000);
    await p.page.keyboard.press('Escape');
    if (!(await p.page.evaluate(() => document.querySelector('signfield-panel').hidden))) await p.press('Close');
    await sleep(1800);
    assert.ok((await t.log()).some((x) => x.at === 'hangup'));
    assert.equal(await p.page.evaluate(() => document.activeElement.localName), 'signfield-button', 'focus goes back'); await p.done();
  },
  async 'another site: one script line, old loud styles, nothing moves'() {
    await t.script({ answers: [S('I will go to the one on Riverside.'), S('I need large print books.')] });
    const p = await visit(t, '/library.html', { sample: false });
    const layout = () => p.page.evaluate(() => JSON.stringify([...document.querySelectorAll('input,select,textarea,td,button,p')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); })));
    const withIt = await layout();
    assert.equal(await p.page.evaluate(() => document.querySelectorAll('signfield-button').length), 5, 'name, email, branch, borrow, notes; not the password');
    await p.shot('library');
    await p.page.evaluate(() => document.querySelectorAll('signfield-button').forEach((b) => { b.style.setProperty('display', 'none', 'important'); }));
    assert.equal(await layout(), withIt, 'the page looks the same with and without SignField');
    await p.page.evaluate(() => document.querySelectorAll('signfield-button').forEach((b) => b.style.removeProperty('display')));
    await p.page.addScriptTag({ url: 'sample-signer.js' });
    await p.page.evaluate(() => { SampleSigner.on(); document.addEventListener('signfield:turn', (e) => { if (e.detail.step === 'answer') setTimeout(() => SampleSigner.play('room'), 1500); }); });
    await answerASL(p, '#b');
    await p.says('Which branch will you use?'); await p.says('Riverside', 30000); await p.says('This is what I read', 20000); await p.shot('library-check'); await p.press('Yes, write it');
    assert.equal(await p.value('#b'), 'Riverside'); assert.deepEqual(p.errors, []); await p.done();
  },
  async 'spelled words: it says typing is safer'() {
    await t.script({});
    const p = await visit(t); await p.open('#who'); await p.says('Spelled names are often read wrong'); await p.says('Your turn next', 15000); await p.shot('name'); await p.press('Type it');
    assert.equal(await p.page.evaluate(() => document.activeElement.id), 'who'); await p.done();
  },
  async 'keyboard only'() {
    await t.script({});
    const p = await visit(t);
    await p.page.focus('#problem'); await p.page.keyboard.press('Tab'); await p.page.keyboard.press('Enter');
    await p.until((r) => r?.querySelector('.stage').dataset.view === 'ask');
    const focus = () => p.panel((r) => r.activeElement?.textContent.trim());
    for (let i = 0; i < 4 && (await focus()) !== 'Answer in ASL'; i++) await p.page.keyboard.press('Tab');
    assert.equal(await focus(), 'Answer in ASL'); await p.page.keyboard.press('Enter');
    await p.says('Sign YES or NO', 30000);
    for (let i = 0; i < 8 && (await focus()) !== 'Yes, write it'; i++) await p.page.keyboard.press('Tab');
    await p.page.keyboard.press('Enter');
    assert.ok(await p.value('#problem')); await p.page.keyboard.press('Escape');
    assert.equal(await p.page.evaluate(() => document.querySelector('signfield-panel').hidden), true); await p.done();
  },
  async 'missed: the avatar is asked again when it does not come'() {
    await t.script({ answers: [S('It is in the kitchen.')] });
    const p = await visit(t);
    await answerASL(p, '#room');
    await p.says('I see you signing', 20000); await t.cause({ type: 'deaf' });
    await p.until((r) => r.querySelector('.stage').dataset.view === 'check', 30000);
    await p.says('This is what I read', 20000); await p.says('Sign YES or NO', 20000);
    assert.ok(!(await p.text()).includes('did not come'));
    const pip = await p.panel((r) => { const a = r.querySelector('.pip').getBoundingClientRect(), b = r.querySelector('canvas').getBoundingClientRect(); return { w: a.width, gap: a.left - b.right }; });
    assert.ok(pip.w > 180 && pip.gap > -20, 'your own picture is big when it is your turn, and does not hide the avatar ' + JSON.stringify(pip));
    await p.done();
  },
  async 'errors and the receipt can be seen in ASL'() {
    await t.script({});
    const p = await visit(t);
    await p.page.click('button[type=submit]'); await sleep(400);
    await p.page.evaluate(() => document.querySelector('#problem-err signfield-button').shadowRoot.querySelector('button').click());
    await p.until((r) => /Signing/.test(r?.querySelector('.chip').textContent), 15000); await sleep(700); await p.shot('error-asl');
    await p.until((r) => /Done/.test(r?.querySelector('.chip').textContent), 15000);
    assert.ok((await signed()).includes('Please tell us what is broken.'));
    assert.deepEqual((await t.log()).find((x) => x.at === 'mint').session.modalities, ['slg'], 'no recognition is paid for'); await p.done();
  },
};
let bad = 0, ran = 0, failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  ran++; await t.script({});
  const at = Date.now();
  try { let stop; await Promise.race([fn(), new Promise((_, no) => { stop = setTimeout(() => no(new Error('Chrome stopped answering')), 300000); })]).finally(() => clearTimeout(stop)); console.log(`ok   ${name}  (${((Date.now() - at) / 1000).toFixed(0)} s)`); } catch (e) { bad++; console.log(`FAIL ${name}\n     ${e.message.slice(0, 700).replaceAll('\n', '\n     ')}`); }
  if (bad > failed) { failed = bad; for (const c of t.open) for (const g of await c.pages()) console.log('     sample: ' + JSON.stringify(await g.evaluate(() => window.SampleSigner?.state).catch((e) => e.message))); console.log('     why: ' + await t.why()); }
  await t.clean();
}
console.log(`${ran - bad} of ${ran} passed`);
await t.stop();
process.exit(bad ? 1 : 0);
