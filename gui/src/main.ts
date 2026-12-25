import { createApp } from 'vue'
import App from './App.vue'
import Studio from './studio/Studio.vue'
import { windows } from './native'

// Import Vuetify
import 'vuetify/styles'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import '@mdi/font/css/materialdesignicons.css' // Import MDI icon styles

// Import i18n
import i18n from './i18n'
import { usePanelManager } from './composables/usePanelManager'

const vuetify = createVuetify({
  components,
  directives,
  icons: {
    defaultSet: 'mdi', // Set default icon set to mdi
  },
  // Add theme configuration for dark mode support
  theme: {
    defaultTheme: 'light',
    themes: {
      light: {
        dark: false,
        colors: {
          primary: '#1976D2',
          secondary: '#424242',
          accent: '#82B1FF',
          error: '#FF5252',
          info: '#2196F3',
          success: '#4CAF50',
          warning: '#FF9800',
          background: '#F5F5F5',
          surface: '#FFFFFF',
          button: '#FFFFFF',
          'on-background': '#000000',
          'on-surface': '#000000',
        },
      },
      dark: {
        dark: true,
        colors: {
          primary: '#2196F3',
          secondary: '#424242',
          accent: '#FF4081',
          error: '#FF5252',
          info: '#2196F3',
          success: '#4CAF50',
          warning: '#FF9800',
          background: '#202020',
          surface: '#121212',
          button: '#1A1A1A',
          'on-background': '#FFFFFF',
          'on-surface': '#FFFFFF',
        },
      },
    },
  },
})

// 经典工具只在 Mac 端手动打开，默认工作台使用按棋种隔离的分析会话。
const classic = !windows && sessionStorage.getItem('jq-classic') === '1'
const app = createApp(classic ? App : Studio)

// Initialize i18n
app.use(i18n)

// Initialize Vuetify
app.use(vuetify)

// Initialize panel manager
if (classic) usePanelManager().initialize()
// 只在经典界面显示返回双棋工作台的入口。
if (classic && !windows) {
  const back = document.createElement('button')
  back.textContent = '返回双棋'
  back.style.cssText =
    'position:fixed;left:12px;bottom:10px;z-index:1990;padding:6px 12px;background:#086851;color:white;font-size:13px;border-radius:8px'
  back.onclick = () => {
    sessionStorage.removeItem('jq-classic')
    location.reload()
  }
  document.body.appendChild(back)
}

// Mount the app
app.mount('#app')
