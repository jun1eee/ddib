package com.a406.ddib.ticketing.domain.performance.model.entity;

import com.a406.ddib.ticketing.domain.venue.model.entity.Venue;
import com.a406.ddib.ticketing.global.model.entity.BaseTimeEntity;
import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "performance")
public class Performance extends BaseTimeEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "performance_id")
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "venue_id")
    private Venue venue;

    private String category;

    private String title;

    @Column(columnDefinition = "TEXT")
    private String description;

    private LocalDate startDate;

    private LocalDate endDate;

    private LocalDateTime bookingStartDate;

    private LocalDateTime bookingEndDate;

    @Column(name = "max_tickets_per_user")
    private int maxTicketsPerUser;

    @Column(name = "performance_img")
    private String performanceImg;

    @Builder(access = AccessLevel.PRIVATE)
    private Performance(Venue venue, String category, String title, String description,
                        LocalDate startDate, LocalDate endDate, LocalDateTime bookingStartDate, LocalDateTime bookingEndDate,
                        int maxTicketsPerUser, String performanceImg) {
        this.venue = venue;
        this.category = category;
        this.title = title;
        this.description = description;
        this.startDate = startDate;
        this.endDate = endDate;
        this.bookingStartDate = bookingStartDate;
        this.bookingEndDate = bookingEndDate;
        this.maxTicketsPerUser = maxTicketsPerUser;
        this.performanceImg = performanceImg;
    }

    public static Performance create(Venue venue, String category, String title, String description,
                                     LocalDate startDate, LocalDate endDate, LocalDateTime bookingStartDate, LocalDateTime bookingEndDate,
                                     int maxTicketsPerUser, String performanceImg) {
        return Performance.builder()
                .venue(venue)
                .category(category)
                .title(title)
                .description(description)
                .startDate(startDate)
                .endDate(endDate)
                .bookingStartDate(bookingStartDate)
                .bookingEndDate(bookingEndDate)
                .maxTicketsPerUser(maxTicketsPerUser)
                .performanceImg(performanceImg)
                .build();
    }
}
