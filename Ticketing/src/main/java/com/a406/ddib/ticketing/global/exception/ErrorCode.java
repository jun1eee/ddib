package com.a406.ddib.ticketing.global.exception;

public interface ErrorCode {
    String getCode();
    String getMessage();
    int getStatus();
}
