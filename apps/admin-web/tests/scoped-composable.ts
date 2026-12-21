import { effectScope } from 'vue';
import { onTestFinished } from 'vitest';

/**
 * 为没有挂载组件的用例提供独立的生命周期。
 * 每次创建的会话均随当前用例结束而释放，触发真实的监听和自动保存清理。
 */
export function scopedComposable<Args extends unknown[], Result>(
  setup: (...args: Args) => Result,
) {
  return (...args: Args): Result => {
    const scope = effectScope();
    onTestFinished(() => scope.stop());
    return scope.run(() => setup(...args))!;
  };
}
