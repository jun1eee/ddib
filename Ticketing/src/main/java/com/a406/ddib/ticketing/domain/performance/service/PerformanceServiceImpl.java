package com.a406.ddib.ticketing.domain.performance.service;

import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceRequest;
import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceResponse;
import com.a406.ddib.ticketing.domain.performance.model.entity.Performance;
import com.a406.ddib.ticketing.domain.performance.exception.PerformanceErrorCode;
import com.a406.ddib.ticketing.domain.performance.model.repository.PerformanceRepository;
import com.a406.ddib.ticketing.domain.venue.model.entity.Venue;
import com.a406.ddib.ticketing.domain.venue.exception.VenueErrorCode;
import com.a406.ddib.ticketing.domain.venue.model.repository.VenueRepository;
import com.a406.ddib.ticketing.global.exception.CustomException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class PerformanceServiceImpl implements PerformanceService {

    private final PerformanceRepository performanceRepository;
    private final VenueRepository venueRepository;

    @Override
    @Transactional
    public PerformanceResponse createPerformance(PerformanceRequest request) {
        Venue venue = venueRepository.findById(request.getVenueId())
                .orElseThrow(() -> new CustomException(VenueErrorCode.VENUE_NOT_FOUND));

        Performance performance = Performance.create(
                venue,
                request.getCategory(),
                request.getTitle(),
                request.getDescription(),
                request.getStartDate(),
                request.getEndDate(),
                request.getBookingStartDate(),
                request.getBookingEndDate(),
                request.getMaxTicketsPerUser(),
                request.getPerformanceImg()
        );

        Performance savedPerformance = performanceRepository.save(performance);

        return PerformanceResponse.from(savedPerformance, "UNKNOWN");
    }

    @Override
    public PerformanceResponse getPerformance(Long performanceId) {
        Performance performance = performanceRepository.findById(performanceId)
                .orElseThrow(() -> new CustomException(PerformanceErrorCode.PERFORMANCE_NOT_FOUND));

        return PerformanceResponse.from(performance, determineStatus(performance));
    }

    @Override
    public List<PerformanceResponse> getAllPerformances() {
        return performanceRepository.findAll().stream()
                .map(p -> PerformanceResponse.from(p, determineStatus(p)))
                .collect(Collectors.toList());
    }

    @Override
    public List<PerformanceResponse> getAvailablePerformances() {
        return performanceRepository.findAvailablePerformances(LocalDateTime.now()).stream()
                .map(p -> PerformanceResponse.from(p, "AVAILABLE"))
                .collect(Collectors.toList());
    }

    @Override
    public List<PerformanceResponse> getOpeningSoonPerformances() {
        return performanceRepository.findOpeningSoonPerformances(LocalDateTime.now()).stream()
                .map(p -> PerformanceResponse.from(p, "OPENING_SOON"))
                .collect(Collectors.toList());
    }

    @Override
    public List<PerformanceResponse> getEndedPerformances() {
        return performanceRepository.findEndedPerformances(LocalDate.now()).stream()
                .map(p -> PerformanceResponse.from(p, "ENDED"))
                .collect(Collectors.toList());
    }

    private String determineStatus(Performance p) {
        LocalDateTime now = LocalDateTime.now();
        LocalDate today = LocalDate.now();

        if (p.getEndDate().isBefore(today)) {
            return "ENDED";
        } else if (p.getBookingStartDate().isAfter(now)) {
            return "OPENING_SOON";
        } else if (!p.getBookingStartDate().isAfter(now) && !p.getBookingEndDate().isBefore(now)) {
            return "AVAILABLE";
        }
        return "UNKNOWN";
    }
}
