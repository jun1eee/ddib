package com.a406.ddib.ticketing.domain.performance.controller;

import com.a406.ddib.ticketing.domain.performance.docs.PerformanceApiDocs;
import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceRequest;
import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceResponse;
import com.a406.ddib.ticketing.domain.performance.service.PerformanceService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/event")
@RequiredArgsConstructor
public class PerformanceController implements PerformanceApiDocs {

    private final PerformanceService performanceService;

    @Override
    @PostMapping
    public ResponseEntity<PerformanceResponse> createPerformance(@Valid @RequestBody PerformanceRequest request) {
        PerformanceResponse response = performanceService.createPerformance(request);
        return ResponseEntity.ok(response);
    }

    @Override
    @GetMapping("/{performanceId}")
    public ResponseEntity<PerformanceResponse> getPerformance(@PathVariable Long performanceId) {
        PerformanceResponse response = performanceService.getPerformance(performanceId);
        return ResponseEntity.ok(response);
    }

    @Override
    @GetMapping
    public ResponseEntity<List<PerformanceResponse>> getAllPerformances() {
        List<PerformanceResponse> responses = performanceService.getAllPerformances();
        return ResponseEntity.ok(responses);
    }

    @Override
    @GetMapping("/available")
    public ResponseEntity<List<PerformanceResponse>> getAvailablePerformances() {
        List<PerformanceResponse> responses = performanceService.getAvailablePerformances();
        return ResponseEntity.ok(responses);
    }

    @Override
    @GetMapping("/opening-soon")
    public ResponseEntity<List<PerformanceResponse>> getOpeningSoonPerformances() {
        List<PerformanceResponse> responses = performanceService.getOpeningSoonPerformances();
        return ResponseEntity.ok(responses);
    }

    @Override
    @GetMapping("/ended")
    public ResponseEntity<List<PerformanceResponse>> getEndedPerformances() {
        List<PerformanceResponse> responses = performanceService.getEndedPerformances();
        return ResponseEntity.ok(responses);
    }
}
