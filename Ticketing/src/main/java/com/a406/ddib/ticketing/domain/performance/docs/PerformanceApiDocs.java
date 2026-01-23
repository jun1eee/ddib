package com.a406.ddib.ticketing.domain.performance.docs;

import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceRequest;
import com.a406.ddib.ticketing.domain.performance.model.dto.PerformanceResponse;
import com.a406.ddib.ticketing.global.docs.annotation.ApiDoc;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;

import java.util.List;

public interface PerformanceApiDocs {

    @ApiDoc(summary = "공연 등록", description = "새로운 공연을 등록합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<PerformanceResponse> createPerformance(@RequestBody PerformanceRequest request);

    @ApiDoc(summary = "공연 상세 조회", description = "공연 ID로 공연 정보를 조회합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<PerformanceResponse> getPerformance(@PathVariable Long performanceId);

    @ApiDoc(summary = "공연 목록 조회", description = "모든 공연 목록을 조회합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<List<PerformanceResponse>> getAllPerformances();

    @ApiDoc(summary = "예매 가능 공연 목록 조회", description = "현재 예매 가능한 공연 목록을 조회합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<List<PerformanceResponse>> getAvailablePerformances();

    @ApiDoc(summary = "오픈 예정 공연 목록 조회", description = "티켓 오픈 예정인 공연 목록을 조회합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<List<PerformanceResponse>> getOpeningSoonPerformances();

    @ApiDoc(summary = "종료된 공연 목록 조회", description = "예매 또는 공연이 종료된 목록을 조회합니다.", responseSchema = PerformanceResponse.class)
    ResponseEntity<List<PerformanceResponse>> getEndedPerformances();
}
