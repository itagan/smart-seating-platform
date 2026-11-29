package com.seating.venue.draft;

import com.seating.venue.draft.VenueDraftContracts.HistoryItem;
import com.seating.venue.draft.VenueDraftContracts.HistoryStatus;
import com.seating.venue.draft.VenueHistoryContracts.Direction;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * 只保存历史栈指针和标签；恢复快照仍来自不可变审计，不建立第二份可写几何。
 * 写入调用方必须先锁草稿，使游标、分支截断及新操作与草稿事务一致。
 */
@Repository
class VenueHistoryRepository {
    /**
     * 复用核心事务的数据访问入口，不在仓储自行提交或切换连接。
     */
    private final JdbcTemplate jdbc;

    VenueHistoryRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 单步按钮继续只引用紧邻游标的原操作，保持旧命令契约不变。
     */
    HistoryStatus status(String eventId, String draftId, long cursor) {
        return new HistoryStatus(item(eventId, draftId, cursor).orElse(null),
                item(eventId, draftId, cursor + 1).orElse(null));
    }

    /**
     * 游标零表示初始房间，不对应可撤销的编辑条目。
     */
    private Optional<HistoryItem> item(String eventId, String draftId, long position) {
        if (position < 1) {
            return Optional.empty();
        }
        return jdbc.query("""
                SELECT command_id, label FROM venue_edit_history
                WHERE event_id = ? AND draft_id = ? AND position = ?
                """, (rs, index) -> new HistoryItem(rs.getString(1), rs.getString(2)), eventId, draftId, position)
                .stream().findFirst();
    }

    /**
     * 审计缺失时不退回当前文档，也不假造历史快照。
     */
    Optional<Entry> entry(String eventId, String draftId, long position) {
        return jdbc.query("""
                SELECT h.command_id, a.before_document, a.after_document
                FROM venue_edit_history h
                JOIN scene_audit a ON a.event_id = h.event_id AND a.draft_id = h.draft_id AND a.command_id = h.command_id
                WHERE h.event_id = ? AND h.draft_id = ? AND h.position = ?
                """, (rs, index) -> new Entry(rs.getString(1), rs.getString(2), rs.getString(3)), eventId, draftId, position)
                .stream().findFirst();
    }

    /**
     * 新编辑只截断重做指针；旧审计和幂等回执继续可查询。
     */
    void append(String eventId, String draftId, long position, String commandId, String label) {
        jdbc.update("DELETE FROM venue_edit_history WHERE event_id = ? AND draft_id = ? AND position >= ?",
                eventId, draftId, position);
        jdbc.update("""
                INSERT INTO venue_edit_history(event_id, draft_id, position, command_id, label) VALUES (?,?,?,?,?)
                """, eventId, draftId, position, commandId, label);
    }

    record Entry(String commandId, String before, String after) { }

    /**
     * 在当前栈内按稳定操作身份定位；被新分支截断的旧审计不能充当可恢复检查点。
     */
    Optional<Long> position(String eventId, String draftId, String commandId) {
        return jdbc.query("SELECT position FROM venue_edit_history WHERE event_id = ? AND draft_id = ? AND command_id = ?",
                (rs, index) -> rs.getLong(1), eventId, draftId, commandId).stream().findFirst();
    }

    /**
     * 轻量列表不读取几何；方向只在枚举分支内选择固定SQL片段，不接受客户端SQL。
     * limit由用例限制，额外一行用于判定下一页。
     */
    List<Row> page(String eventId, String draftId, long cursor, Direction direction, long boundary, int limit) {
        String condition = direction == Direction.UNDO ? "position <= ? AND position < ? ORDER BY position DESC"
                : "position > ? AND position > ? ORDER BY position ASC";
        return jdbc.query("SELECT position, command_id, label FROM venue_edit_history WHERE event_id = ? AND draft_id = ? AND "
                        + condition + " LIMIT ?", (rs, index) -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3)),
                eventId, draftId, cursor, boundary, limit);
    }

    /**
     * 先在历史索引上取一页位置及命令，避免 MySQL 将大幅面审计 JSON 放进排序缓冲。
     * 最外层连接只读取该页快照，应用侧按位置排序。缺审计时保留位置缺口，由调用方拒绝整笔回退。
     */
    List<PositionedEntry> entries(String eventId, String draftId, long from, long target, Direction direction) {
        String order = direction == Direction.UNDO ? "DESC" : "ASC";
        return jdbc.query("""
                SELECT h.position, h.command_id, a.before_document, a.after_document
                FROM (
                    SELECT event_id, draft_id, position, command_id
                    FROM venue_edit_history
                    WHERE event_id = ? AND draft_id = ? AND position BETWEEN ? AND ?
                    ORDER BY position %s LIMIT 16
                ) h JOIN scene_audit a
                  ON a.event_id = h.event_id AND a.draft_id = h.draft_id AND a.command_id = h.command_id
                """.formatted(order), (rs, index) -> new PositionedEntry(rs.getLong(1), rs.getString(2),
                rs.getString(3), rs.getString(4)), eventId, draftId, Math.min(from, target), Math.max(from, target))
                .stream().sorted(direction == Direction.UNDO
                        ? Comparator.comparingLong(PositionedEntry::position).reversed()
                        : Comparator.comparingLong(PositionedEntry::position))
                .toList();
    }

    /**
     * 列表位置仅用于服务端分页和计算步数，不作为客户端恢复授权。
     */
    record Row(long position, String commandId, String label) { }

    /**
     * 带连续位置的审计快照对；仅在持有草稿行锁的恢复用例中消费。
     */
    record PositionedEntry(long position, String commandId, String before, String after) { }
}
