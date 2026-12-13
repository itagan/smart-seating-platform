/** 正式会场键盘微调键位判定；只读键位常量，不持有场景或历史。 */
export type NudgeKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export function isNudgeKey(key: string): key is NudgeKey {
  return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key);
}
