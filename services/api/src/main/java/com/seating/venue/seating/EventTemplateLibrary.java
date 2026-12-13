package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueTemplateService;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueTemplateSnapshot;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 个人活动模板只引用同一来源活动中的两条不可变版本。
 * 桌席键保存在场馆版本，规则参数保存在个人预设；组合本身无需复制人员或席位。
 */
@Service
class EventTemplateLibrary {
    record Save(String commandId, String name, int baseVersion, String roomId, int roomVersion,
                String presetName, int presetVersion) { }

    /**
     * 固定版本的名义席数仅用于选择模板。缺少席位键的旧数据保持未知，实际可排人数由预检决定。
     */
    record Version(String name, int version, String roomId, String roomName, int roomVersion, Integer seatCount,
                   String presetName, int presetVersion, JsonNode bindings) { }

    record Selection(String name, int version) { }
    record Reference(String ruleId, String ruleName, String path, String kind, String targetId) { }
    record Preview(String previewId, Version template, VenueSceneDocument document, List<Reference> references) { }

    private final VenueTemplateService rooms;
    private final SeatingService seating;
    private final EventTemplateRepository repository;

    EventTemplateLibrary(SeatingService seating, EventTemplateRepository repository, VenueTemplateService rooms) {
        this.rooms = rooms;
        this.seating = seating;
        this.repository = repository;
    }

    /**
     * 每次查询重新检查成员访问资格，只列出本人保存的组合。
     */
    @Transactional(readOnly = true)
    public List<Version> list(String event, String actor) {
        seating.authorize(event, actor, false);
        return repository.list(event, actor);
    }

    /**
     * 一个只读事务固定两条来源。候选用新的房间、桌席身份，关闭时无需撤销。
     * 只有保存时已核对的模板局部键可以自动映射，其他参数保留待指定。
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Preview preview(String event, String actor, String body) throws JsonProcessingException {
        seating.authorize(event, actor, false);
        Selection selection = SeatingJson.request(body, Selection.class);
        return instantiate(event, actor, selection, UUID.randomUUID().toString());
    }

    /** 重放相同候选时按固定来源和种子重建身份，避免接受客户端提供的任意几何。 */
    Preview instantiate(String event, String actor, Selection selection, String previewId) {
        Version template = repository.find(event, actor, selection.name(), selection.version()).orElseThrow(() ->
                SeatingFailure.missing("EVENT_TEMPLATE_NOT_FOUND", "所选个人活动模板版本不可用"));
        VenueTemplateSnapshot snapshot = rooms.version(event, template.roomId(), template.roomVersion(), actor).snapshot();
        String seed = SeatingJson.hash(List.of(event, actor, template.name(), template.version(), previewId));
        AtomicInteger sequence = new AtomicInteger();
        VenueSceneDocument document = snapshot.instantiateRoom(() -> UUID.nameUUIDFromBytes(
                (seed + ":" + sequence.getAndIncrement()).getBytes(StandardCharsets.UTF_8)).toString(), template.roomName());
        var keys = snapshot.roomInstanceKeys(document);
        Map<String, String> tables = targets(keys.entities());
        Map<String, String> seats = targets(keys.seats());
        List<Reference> references = new ArrayList<>();
        for (JsonNode binding : template.bindings()) {
            String kind = binding.path("kind").asText();
            String key = binding.path("sourceKey").textValue();
            String target = switch (kind) {
                case "SEAT" -> seats.get(key);
                case "TABLE" -> tables.get(key);
                default -> null;
            };
            references.add(new Reference(binding.path("ruleId").asText(), binding.path("ruleName").asText(),
                    binding.path("path").asText(), kind, target));
        }
        return new Preview(previewId, template, document, List.copyOf(references));
    }

    /** 多个对象对应同一来源键时保留未映射，交给运营选择。 */
    private static Map<String, String> targets(Map<String, String> keys) {
        Map<String, String> result = new HashMap<>();
        keys.forEach((target, key) -> result.compute(key, (ignored, previous) -> previous == null ? target : ""));
        result.values().removeIf(String::isEmpty);
        return result;
    }

    /**
     * 活动锁串行化同名版本追加。先检查回执，确保迟到的重试仍能取回原版本。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public Version save(String event, String actor, String key, String body) throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        Save input = SeatingJson.request(body, Save.class);
        SeatingService.requireKey(key, input.commandId());
        String name = input.name() == null ? "" : input.name().strip();
        if (name.isEmpty() || name.length() > 80 || input.baseVersion() < 0) {
            throw SeatingFailure.invalid("INVALID_TEMPLATE", "请填写 1 至 80 字的组合名称并核对版本");
        }
        String hash = SeatingJson.hash(input);
        var replay = repository.receipt(event, actor, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().hash())) {
                throw SeatingFailure.invalid("IDEMPOTENCY_KEY_REUSED", "命令已用于另一组合模板");
            }
            return replay.get().version();
        }
        var sources = repository.sources(event, actor, input).orElseThrow(() ->
                SeatingFailure.invalid("INVALID_TEMPLATE_SOURCE", "请重新选择可读取的场馆模板和个人规则预设版本"));
        int current = repository.latest(event, actor, name);
        if (input.baseVersion() != current) {
            throw new SeatingFailure(409, "TEMPLATE_CHANGED", "同名模板已有新版本，请重新核对", (long) current);
        }
        var bindings = EventTemplateBindings.describe(sources.preset(), sources.keys(), sources.sameDraft());
        JsonNode seats = sources.keys().path("seats");
        Integer seatCount = seats.isObject() ? seats.size() : null;
        Version version = new Version(name, current + 1, input.roomId(), sources.roomName(), input.roomVersion(),
                seatCount, input.presetName(), input.presetVersion(), SeatingJson.tree(SeatingJson.write(bindings)));
        repository.append(event, actor, key, hash, version);
        return version;
    }
}
