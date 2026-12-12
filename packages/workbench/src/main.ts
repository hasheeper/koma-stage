import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import Launcher from './Launcher.vue'

const query=new URLSearchParams(location.search)
const play=query.has('inspector') || query.has('session') || ['play','runtime'].includes(query.get('view') ?? '')
createApp(play ? App : Launcher).mount('#app')
