import presetModoUi, { modoUiContent } from '@justanarthur/modo-ui/unocss'
import { defineConfig, presetWind4 } from 'unocss'

export default defineConfig({
  presets: [presetWind4(), presetModoUi()],
  content: {
    filesystem: ['app/**/*.tsx', 'src/**/*.tsx', 'node_modules/@justanarthur/modo-ui-standards/dist/**/*.js'],
    inline: [modoUiContent],
  },
})
