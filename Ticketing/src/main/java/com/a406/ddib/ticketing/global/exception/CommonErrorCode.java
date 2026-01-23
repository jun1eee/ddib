package com.a406.ddib.ticketing.global.exception;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

@Getter
@RequiredArgsConstructor
public enum CommonErrorCode implements ErrorCode {
    INTERNAL_SERVER_ERROR("C1000", "서버 내부 오류", 500),
    INVALID_REQUEST("C1001", "잘못된 요청", 400),
    UNAUTHORIZED("C1002", "인증 필요", 401),
    FORBIDDEN("C1003", "접근 불가", 403);

    private final String code;
    private final String message;
    private final int status;
}
