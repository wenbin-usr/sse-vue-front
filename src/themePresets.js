export const THEME_STORAGE_KEY = 'sse-vue-theme'

export const themes = [
  { id: 'slate', label: '深色 · 蓝灰' },
  { id: 'light', label: '浅色' },
  { id: 'ocean', label: '深色 · 青' },
  { id: 'violet', label: '深色 · 紫' },
  { id: 'ember', label: '深色 · 橙' },
]

export function initDocumentTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved && themes.some((t) => t.id === saved)) {
      document.documentElement.dataset.theme = saved
      return saved
    }
  } catch (_) {
    /* ignore */
  }
  document.documentElement.dataset.theme = 'slate'
  return 'slate'
}

export function setTheme(id) {
  if (!themes.some((t) => t.id === id)) return
  document.documentElement.dataset.theme = id
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id)
  } catch (_) {
    /* ignore */
  }
}
