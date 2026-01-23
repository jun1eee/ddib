package com.a406.ddib.ticketing.global.exception;

import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
//import org.slf4j.Logger;
//import org.slf4j.LoggerFactory;   //lombok 사용으로 제거
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.BindException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.LocalDateTime;

@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {
    //Lombok 사용으로 불필요한 코드 삭제
    //    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(CustomException.class)
    public ResponseEntity<ErrorResponse> handleCustomException(CustomException e, HttpServletRequest request) {
        log.warn("CustomException: {}", e.getMessage());
        return createErrorResponse(e.getErrorCode(), request.getRequestURI());
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> handleValidationException(MethodArgumentNotValidException e, HttpServletRequest request) {
        log.warn("Validation Failed: {}", e.getMessage());

        // 팀원의 '친절한 에러 메시지' 로직 채용
        String message = e.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(error -> error.getField() + " " + error.getDefaultMessage())
                .orElse(CommonErrorCode.INVALID_REQUEST.getMessage());
        return createErrorResponse(CommonErrorCode.INVALID_REQUEST, message, request.getRequestURI());
    }

    @ExceptionHandler(BindException.class)
    public ResponseEntity<ErrorResponse> handleBindException(BindException e, HttpServletRequest request) {
        log.warn("Binding Failed: {}", e.getMessage());
        String message = e.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(error -> error.getField() + " " + error.getDefaultMessage())
                .orElse(CommonErrorCode.INVALID_REQUEST.getMessage());
        return createErrorResponse(CommonErrorCode.INVALID_REQUEST, message, request.getRequestURI());
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleException(Exception e, HttpServletRequest request) {
        log.error("UnhandledException: ", e);
        return createErrorResponse(CommonErrorCode.INTERNAL_SERVER_ERROR, request.getRequestURI());
    }

    private ResponseEntity<ErrorResponse> createErrorResponse(ErrorCode errorCode, String path) {
        return createErrorResponse(errorCode, errorCode.getMessage(), path);
    }

    private ResponseEntity<ErrorResponse> createErrorResponse(ErrorCode errorCode, String message, String path) {
        // 팀원 스타일의 Builder 패턴을 Helper 메서드 안에 숨겨서 깔끔하게 만듦
        ErrorResponse response = ErrorResponse.builder()
                .statusCode(errorCode.getStatus())
                .errorCode(errorCode.getCode())
                .message(message)
                .path(path)
                .timestamp(LocalDateTime.now()) // 팀원 코드에 있던 시간 필드 추가
                .build();

        return ResponseEntity.status(errorCode.getStatus()).body(response);
    }}