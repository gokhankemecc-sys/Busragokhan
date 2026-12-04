// Ortak yardımcılar: arka plan teması ve tarihe göre sıralama
const THEMES = [
  { id: 'pembe', name: 'Pembe şafak', bg: '#f6efe6', g1: '#fbe3e3', g2: '#e9e2f6' },
  { id: 'krem', name: 'Krem', bg: '#faf5ec', g1: '#fff1d6', g2: '#f6e7cf' },
  { id: 'gul', name: 'Gül', bg: '#f9e9ec', g1: '#f7c9d2', g2: '#fbe0d6' },
  { id: 'seftali', name: 'Şeftali', bg: '#fbeee6', g1: '#ffdcc6', g2: '#ffd6dc' },
  { id: 'lavanta', name: 'Lavanta', bg: '#f1ecf8', g1: '#e6dcfa', g2: '#f6dcef' },
  { id: 'gok', name: 'Gökyüzü', bg: '#eef4f9', g1: '#d6ebfc', g2: '#e3e1fa' },
  { id: 'nane', name: 'Nane', bg: '#eef6f1', g1: '#d6f1e3', g2: '#ecf5d6' },
  { id: 'gece', name: 'Gece', bg: '#1b1922', g1: '#3d2c45', g2: '#1d2a47', dark: true },
  { id: 'bordo', name: 'Bordo', bg: '#28161d', g1: '#642536', g2: '#3d1d2c', dark: true },
  { id: 'orman', name: 'Orman', bg: '#17211d', g1: '#2c4a3a', g2: '#1f3540', dark: true }
];

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function isDarkColor(h) { const [r, g, b] = hexToRgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5; }
function shade(h, amt) { // amt > 0 açar, < 0 koyulaştırır
  return '#' + hexToRgb(h).map(c => Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt)).toString(16).padStart(2, '0')).join('');
}

// el: tema uygulanacak öğe (sitede body, panelde önizleme kutusu)
function applyTheme(el, theme, color) {
  el.removeAttribute('data-theme'); el.classList.remove('dark');
  ['--bg', '--g1', '--g2'].forEach(v => el.style.removeProperty(v));
  if (theme === 'custom' && /^#[0-9a-f]{6}$/i.test(color || '')) {
    const dark = isDarkColor(color);
    el.style.setProperty('--bg', color);
    el.style.setProperty('--g1', shade(color, dark ? 0.18 : 0.45));
    el.style.setProperty('--g2', shade(color, dark ? -0.25 : -0.06));
    if (dark) el.classList.add('dark');
  } else if (theme && theme !== 'pembe') {
    el.setAttribute('data-theme', theme);
  }
}

// En eski en başta, en yeni en sonda. Tarihi olmayan fotoğraf yüklendiği günü kullanır.
const photoKey = p => (p.date || (p.createdAt || '').slice(0, 10)) + '|' + (p.createdAt || '');
const sortPhotos = list => list.slice().sort((a, b) => photoKey(a) < photoKey(b) ? -1 : photoKey(a) > photoKey(b) ? 1 : 0);
