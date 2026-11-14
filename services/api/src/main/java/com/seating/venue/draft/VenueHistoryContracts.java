package com.seating.venue.draft;

import java.util.List;

/**
 * 历史检查点的HTTP边界：只暴露操作身份与展示元数据，不向客户端下发恢复快照。
 * 历史位置由仓储持有，草稿业务修订始终单调递增，两者不得混用。
 */
public final class VenueHistoryContracts {
    private VenueHistoryContracts() { }

    /**
     * 栈上的移动方向；不是业务修订增减方向。
     */
    public enum Direction { UNDO, REDO }

    /**
     * 当前确认修订下的检查点：commandId是原操作的稳定身份，steps仅供展示。
     */
    public record Checkpoint(String commandId, String label, long steps) { }

    /**
     * 一个方向的有界元数据页；nextBoundary是十进制不透明分页标记。
     * 客户端须继续携带同一revision，不能将旧页拼入新的草稿修订。
     */
    public record Page(long revision, Direction direction, List<Checkpoint> items, String nextBoundary) { }

    /**
     * 恢复到某个原操作的边界：UNDO包含撤销该操作，REDO包含重做该操作。
     * 一次请求只有一个命令身份、一个事务和一次新业务修订；快照完全由服务端选择。
     */
    public record Restore(String type, String commandId, Long baseRevision, String targetCommandId,
                          Direction direction) implements VenueDraftContracts.DraftCommand { }
}
