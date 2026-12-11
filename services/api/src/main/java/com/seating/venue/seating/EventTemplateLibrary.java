package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 个人活动模板只引用同一来源活动中的两条不可变版本。
 * 桌席键保存在场馆版本，规则参数保存在个人预设；组合本身无需复制人员或席位。
 */
@Service
class EventTemplateLibrary {
    record Save(String commandId, String name, int baseVersion, String roomId, int roomVersion,
                String presetName, int presetVersion) { }

    record Version(String name, int version, String roomId, String roomName, int roomVersion,
                   String presetName, int presetVersion, JsonNode bindings) { }

    private final SeatingService seating;
    private final EventTemplateRepository repository;

    EventTemplateLibrary(SeatingService seating, EventTemplateRepository repository) {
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
        Version version = new Version(name, current + 1, input.roomId(), sources.roomName(), input.roomVersion(),
                input.presetName(), input.presetVersion(), SeatingJson.tree(SeatingJson.write(bindings)));
        repository.append(event, actor, key, hash, version);
        return version;
    }
}
