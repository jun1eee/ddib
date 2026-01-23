package com.a406.ddib.ticketing.domain.performance.service;

import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceRequest;
import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceResponse;

import java.util.List;

public interface PerformanceService {
    PerformanceResponse createPerformance(PerformanceRequest request);
    PerformanceResponse getPerformance(Long performanceId);
    List<PerformanceResponse> getAllPerformances();

    List<PerformanceResponse> getAvailablePerformances();
    List<PerformanceResponse> getOpeningSoonPerformances();
    List<PerformanceResponse> getEndedPerformances();
}
