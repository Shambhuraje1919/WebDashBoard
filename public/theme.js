// Set day / night before the first paint (no white flash). Saved choice, else the phone's setting.
try {
  var t = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = t;
  if (t === 'dark') document.querySelector('meta[name=theme-color]').setAttribute('content', '#0B1024');
} catch (e) {}
