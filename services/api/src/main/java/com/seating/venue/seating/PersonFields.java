package com.seating.venue.seating;

import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 活动内的文本列以列名为键。列名变更须迁移所有方案引用，跨活动须重新映射。
 * 每行都携带完整列集，允许整列暂时为空，避免从非空样本推断列是否存在。
 */
final class PersonFields {
    private static final String PREFIX = "custom:";
    private static final int MAX_COLUMNS = 12;
    private static final int MAX_LENGTH = 120;
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9一-鿿][A-Za-z0-9一-鿿_-]{0,23}");
    private static final Set<String> BUILT_IN = Set.of("department", "title", "vipLevel", "status");
    private static final Set<String> RESERVED = Set.of("编号", "姓名", "部门", "职务", "嘉宾等级", "VIP等级",
            "状态", "personId", "externalId", "name", "constructor", "prototype");

    private PersonFields() { }

    /** 服务端对直连请求执行相同校验，禁止错列或与固定字段重名。 */
    static void validateRow(Map<String, String> fields, Set<String> columns, int row) {
        if (fields.size() > MAX_COLUMNS || !fields.keySet().equals(columns)) {
            throw invalid(row, "自定义列需与首行一致，最多 12 列");
        }
        fields.forEach((name, value) -> {
            if (!NAME.matcher(name).matches() || RESERVED.contains(name) || BUILT_IN.contains(name)) {
                throw invalid(row, "自定义列名无效或重复：" + name);
            }
            if (value == null || value.length() > MAX_LENGTH || !value.equals(value.strip())
                    || value.chars().anyMatch(Character::isISOControl)) {
                throw invalid(row, "请核对「" + name + "」的文本，最多 120 字且不能含控制字符");
            }
        });
    }

    private static SeatingFailure invalid(int row, String detail) {
        return SeatingFailure.invalid("INVALID_EVENT_CANDIDATE", "名单第 " + row + " 行：" + detail);
    }

    /** 仅能读取本场明确登记的列，不能把任意 JSON 路径当人员属性。 */
    static boolean accepts(String field, Set<String> columns) {
        return BUILT_IN.contains(field) || (field.startsWith(PREFIX) && columns.contains(field.substring(PREFIX.length())));
    }

    /** 自定义列缺失时返回 null。包括不等于在内的所有操作符均跳过缺值，固定列沿用旧语义。 */
    static String read(SeatingContracts.Person person, String field) {
        return switch (field) {
            case "department" -> person.department();
            case "title" -> person.title();
            case "vipLevel" -> person.vipLevel();
            case "status" -> person.status();
            default -> {
                String value = field.startsWith(PREFIX) ? person.customFields().get(field.substring(PREFIX.length())) : null;
                yield value == null || value.isBlank() ? null : value;
            }
        };
    }
}
