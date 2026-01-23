package com.a406.ddib.ticketing.domain.performance.model.dto;

import com.a406.ddib.ticketing.domain.performance.docs.PerformanceExamples;
import jakarta.validation.constraints.Future;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;
import io.swagger.v3.oas.annotations.media.Schema;

@Getter
@NoArgsConstructor
@Schema(description = "공연 등록 요청 DTO", example = PerformanceExamples.PERFORMANCE_CREATE_REQUEST)
public class PerformanceRequest {
    @NotNull(message = "공연장 ID는 필수입니다.")
    private Long venueId;

    @NotBlank(message = "카테고리는 필수입니다.")
    private String category;

    @NotBlank(message = "공연 제목은 필수입니다.")
    private String title;

    private String description;

    @NotNull(message = "시작일은 필수입니다.")
    @Future(message = "시작일은 현재보다 미래여야 합니다.")
    private LocalDate startDate;

    @NotNull(message = "종료일은 필수입니다.")
    @Future(message = "종료일은 현재보다 미래여야 합니다.")
    private LocalDate endDate;

    @NotNull(message = "예매 시작일은 필수입니다.")
    private LocalDateTime bookingStartDate;

    @NotNull(message = "예매 종료일은 필수입니다.")
    private LocalDateTime bookingEndDate;

    @Min(value = 1, message = "최소 1매 이상 예매 가능해야 합니다.")
    private int maxTicketsPerUser;

    private String performanceImg;
}
