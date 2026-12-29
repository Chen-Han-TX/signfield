// For people who want to try SignField but do not sign, and for the automatic tests.
// It stands in for the camera with short clips of a Sign-Speak avatar. No person is shown.
// The clips go through the same live recognition as a real camera, so they can be read wrong too.
window.SampleSigner = (() => {
  const W = 640, H = 480, base = new URL('clips/signer/', document.currentScript.src);
  const media = navigator.mediaDevices;
  const real = media?.getUserMedia?.bind(media);
  let active = false, canvas, g, idle, clip, timer, playing = false, turns = {};

  const load = (name) => { const v = document.createElement('video'); v.muted = v.playsInline = true; v.crossOrigin = 'anonymous'; v.preload = 'auto'; v.src = new URL(name + '.mp4', base); return v; };
  function paint() {
    const v = playing && clip.readyState > 1 ? clip : idle;
    if (v.readyState > 1) g.drawImage(v, 0, 0, W, H);
  }
  async function play(name, retry = true) {
    const next = load(name);
    next.onended = () => { if (clip === next) playing = false; };
    clip = next;
    await Promise.race([next.play().then(() => { if (clip === next) playing = true; }, () => {}), new Promise((r) => setTimeout(r, 3000))]);
    if (clip === next && !playing && retry) return play(name, false); // a busy computer can stall a video
  }
  document.addEventListener('signfield:turn', (e) => {
    if (!active || e.detail.step !== 'answer') return;
    // "a b" means: a on the first try, b after that. A person also changes the sentence when it was read wrong.
    const names = (e.detail.field.dataset.sample || e.detail.field.closest('[data-sample]')?.dataset.sample || '').split(' ').filter(Boolean);
    if (!names.length) return;
    const tries = (turns[names[0]] = (turns[names[0]] || 0) + 1);
    const name = names[Math.min(tries, names.length) - 1];
    clearTimeout(timer);
    timer = setTimeout(() => play(name), 1200);
  });

  return {
    play: (name) => play(name),
    get state() { return { playing, clip: clip && [clip.src.split('/').pop(), clip.currentTime, clip.paused, clip.readyState], idle: idle && [idle.currentTime, idle.paused] }; },
    on() {
      active = true;
      turns = {};
      if (!canvas) {
        canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
        g = canvas.getContext('2d', { alpha: false });
        idle = load('idle'); idle.loop = true; idle.play().catch(() => {});
        setInterval(paint, 33);
      }
      media.getUserMedia = async () => { idle.play().catch(() => {}); paint(); return canvas.captureStream(30); };
      if (window.SignField) SignField.config.cameraName = 'Sample signer. This is an avatar, not a person.';
    },
    off() {
      active = false;
      if (real) media.getUserMedia = real;
      if (window.SignField) SignField.config.cameraName = '';
    },
  };
})();
