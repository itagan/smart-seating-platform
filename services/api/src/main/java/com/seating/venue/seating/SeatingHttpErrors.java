package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;

/** 活动内操作与首场开通共用错误契约，数据库异常不泄露名单、账号或 SQL。 */
abstract class SeatingHttpErrors {
    @ExceptionHandler(SeatingFailure.class)
    ResponseEntity<SeatingFailure.ApiError> rejected(SeatingFailure error) {
        return ResponseEntity.status(error.status()).body(error.error());
    }

    @ExceptionHandler(JsonProcessingException.class)
    ResponseEntity<SeatingFailure.ApiError> invalidJson() {
        return ResponseEntity.unprocessableEntity()
                .body(SeatingFailure.error("INVALID_JSON", "请求字段、类型或结构不受支持", null, false));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<SeatingFailure.ApiError> unavailable() {
        return ResponseEntity.status(503)
                .body(SeatingFailure.error("DATABASE_UNAVAILABLE", "保存结果待确认，请先查回命令", null, true));
    }
}
