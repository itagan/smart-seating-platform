package com.seating.venue.seating;

import java.util.UUID;

/**
 * 带 HTTP 语义的业务拒绝，作为运行时异常触发事务整体回滚。
 */
final class SeatingFailure extends RuntimeException {
    private final int status;
    private final String code;
    private final Long revision;

    SeatingFailure(int status, String code, String message, Long revision) {
        super(message);
        this.status = status;
        this.code = code;
        this.revision = revision;
    }

    int status() {
        return status;
    }

    ApiError error() {
        return error(code, getMessage(), revision, false);
    }

    static SeatingFailure invalid(String code, String message) {
        return new SeatingFailure(422, code, message, null);
    }

    static SeatingFailure missing(String code, String message) {
        return new SeatingFailure(404, code, message, null);
    }

    static ApiError error(String code, String message, Long revision, boolean retryable) {
        return new ApiError(code, message, revision, retryable, UUID.randomUUID().toString());
    }

    record ApiError(String code, String message, Long currentRevision, boolean retryable, String traceId) { }
}
