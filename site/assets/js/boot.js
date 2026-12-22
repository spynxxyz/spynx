/* SPYNX boot (sync, in <head>): motion + density classes before first paint, so reveal targets never flash. */
(function () {
  var d = document.documentElement;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) d.classList.add('js-motion');
  d.classList.add('js');
  try { if (localStorage.getItem('sx:density') === 'compact') d.classList.add('is-compact-root'); } catch (e) {}
  // the lab power-up plays once per session
  try { if (sessionStorage.getItem('sx:lab')) d.classList.add('lab-seen'); } catch (e) {}
  // safety: if GSAP never starts (blocked script, old browser), show everything after 2.5 s
  setTimeout(function () { if (!window.__sxMotionReady) d.classList.remove('js-motion'); }, 2500);
})();
