(() => {
  const stored =
    localStorage.getItem('lookout-theme') || localStorage.getItem('pm2-gui-theme')
  const dark =
    stored === 'dark' ||
    (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  const accent =
    localStorage.getItem('lookout-accent') || localStorage.getItem('pm2-gui-accent')
  if (accent && /^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(accent)) {
    const hex = accent.startsWith('#') ? accent : '#' + accent
    document.documentElement.style.setProperty('--accent', hex)
  }
})()
