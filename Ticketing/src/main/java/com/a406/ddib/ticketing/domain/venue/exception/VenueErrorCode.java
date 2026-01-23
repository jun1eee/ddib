package com.a406.ddib.ticketing.domain.venue.exception;

import com.a406.ddib.ticketing.global.exception.ErrorCode;
import lombok.Getter;
import lombok.RequiredArgsConstructor;

@Getter
@RequiredArgsConstructor
public enum VenueErrorCode implements ErrorCode {
    VENUE_NOT_FOUND("V1001", "공연장을 찾을 수 없습니다.", 404);

    private final String code;
    private final String message;
    private final int status;
}
