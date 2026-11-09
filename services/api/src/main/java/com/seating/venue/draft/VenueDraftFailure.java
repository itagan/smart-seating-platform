package com.seating.venue.draft;

final class VenueDraftFailure extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int status;
    private final String code;
    private final Long currentRevision;

    VenueDraftFailure(int status, String code, String message, Long currentRevision) {
        super(message);
        this.status = status;
        this.code = code;
        this.currentRevision = currentRevision;
    }

    int status() {
        return status;
    }

    String code() {
        return code;
    }

    Long currentRevision() {
        return currentRevision;
    }
}
