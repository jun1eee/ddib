package com.a406.ddib.ticketing.domain.performance.exception;

import com.a406.ddib.ticketing.global.exception.ErrorCode;
import lombok.Getter;
import lombok.RequiredArgsConstructor;

@Getter
@RequiredArgsConstructor
public enum PerformanceErrorCode implements ErrorCode {
    PERFORMANCE_NOT_FOUND("P1001", "공연을 찾을 수 없습니다.", 404);

    private final String code;
    private final String message;
    private final int status;
}
