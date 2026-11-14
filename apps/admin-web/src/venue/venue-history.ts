/**
 * 历史方向描述栈上的动作，不表示草稿修订倒退；服务端修订始终单调递增。
 */
export type HistoryDirection = 'UNDO' | 'REDO';

/**
 * 服务端当前修订下的可信检查点。稳定commandId标识原操作，steps仅供展示。
 * 客户端不保存历史几何，也不把列表序号当作恢复目标。
 */
export type HistoryCheckpoint = Readonly<{ commandId: string; label: string; steps: number }>;

/**
 * 单个方向的历史页。boundary是服务端不透明分页标记，前端不做数值运算。
 * 页面必须绑定打开时的确认修订，过期响应不能覆盖当前输入或其他草稿。
 */
export type HistoryPage = Readonly<{
  revision: number;
  direction: HistoryDirection;
  items: readonly HistoryCheckpoint[];
  nextBoundary: string | null;
}>;
