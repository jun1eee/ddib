package com.a406.ddib.ticketing.domain.performance.docs;

public final class PerformanceExamples {

    private PerformanceExamples() {
    }

    public static final String PERFORMANCE_CREATE_REQUEST = """
            {
              "venueId": 1,
              "category": "MUSICAL",
              "title": "지킬 앤 하이드",
              "description": "최고의 뮤지컬",
              "startDate": "2026-03-01",
              "endDate": "2026-05-31",
              "bookingStartDate": "2026-01-23T10:00:00",
              "bookingEndDate": "2026-02-28T23:59:59",
              "maxTicketsPerUser": 4,
              "performanceImg": "http://example.com/poster.jpg"
            }
            """;

    public static final String PERFORMANCE_RESPONSE = """
            {
              "venueId": 1,
              "category": "MUSICAL",
              "title": "지킬 앤 하이드",
              "description": "최고의 뮤지컬",
              "startDate": "2026-03-01",
              "endDate": "2026-05-31",
              "bookingStartDate": "2026-01-23T10:00:00",
              "bookingEndDate": "2026-02-28T23:59:59",
              "maxTicketsPerUser": 4,
              "performanceImg": "http://example.com/poster.jpg"
            }
            """;
}
