import { initDocumentTheme } from './themePresets'
import { createApp } from 'vue'
import App from './App.vue'

initDocumentTheme()
createApp(App).mount('#app')
