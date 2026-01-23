package com.a406.ddib.ticketing.domain.performance.model.dto;

import com.a406.ddib.ticketing.domain.performance.docs.PerformanceExamples;
import com.a406.ddib.ticketing.domain.performance.model.entity.Performance;
import lombok.Builder;
import lombok.Getter;

import java.time.LocalDate;
import java.time.LocalDateTime;
import io.swagger.v3.oas.annotations.media.Schema;

@Getter
@Builder
@Schema(description = "공연 응답 DTO", example = PerformanceExamples.PERFORMANCE_RESPONSE)
public class PerformanceResponse {

    private Long performanceId;
    private Long venueId;
    private String venueName;
    private String category;
    private String title;
    private String description;
    private LocalDate startDate;
    private LocalDate endDate;
    private LocalDateTime bookingStartDate;
    private LocalDateTime bookingEndDate;
    private int maxTicketsPerUser;
    private String performanceImg;
    private String status; // AVAILABLE, OPENING_SOON, ENDED

    public static PerformanceResponse from(Performance performance, String status) {
        return PerformanceResponse.builder()
                .performanceId(performance.getId())
                .venueId(performance.getVenue().getId())
                .venueName(performance.getVenue().getName())
                .category(performance.getCategory())
                .title(performance.getTitle())
                .description(performance.getDescription())
                .startDate(performance.getStartDate())
                .endDate(performance.getEndDate())
                .bookingStartDate(performance.getBookingStartDate())
                .bookingEndDate(performance.getBookingEndDate())
                .maxTicketsPerUser(performance.getMaxTicketsPerUser())
                .performanceImg(performance.getPerformanceImg())
                .status(status)
                .build();
    }
}
