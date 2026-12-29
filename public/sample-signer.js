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
  async function play(name) {
    const next = load(name);
    next.onended = () => { playing = false; };
    clip = next;
    await next.play().then(() => { playing = true; }, () => {});
  }
  document.addEventListener('signfield:turn', (e) => {
    if (!active || e.detail.step !== 'answer') return;
    const name = e.detail.field.dataset.sample || e.detail.field.closest('[data-sample]')?.dataset.sample;
    if (!name) return;
    const at = (turns[name] = (turns[name] || 0) + 1);
    clearTimeout(timer);
    timer = setTimeout(() => play(at % 2 === 0 && canvas.dataset.second === name ? name + '-2' : name), 1200);
  });

  return {
    play,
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
