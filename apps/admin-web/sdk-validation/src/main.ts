import { createApp } from 'vue';
import '../../src/atomic.css';
import '../../src/styles.css';
import Comparison from './Comparison.vue';
import { sample } from './sample';

/**
 * 只在验证入口模拟陈旧引用，验证失败后可以回到完好快照。
 */
const plan =
  location.search === '?invalid' ? { ...sample, people: [] } : sample;
if (new URLSearchParams(location.search).has('edit')) {
  void import('./EditLab.vue').then(({ default: Lab }) =>
    createApp(Lab).mount('#root'),
  );
} else createApp(Comparison, { plan }).mount('#root');
