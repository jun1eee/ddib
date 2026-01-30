package com.a406.ddib.ticketing.domain.performance.model.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

import com.a406.ddib.ticketing.domain.performance.model.entity.SeatTypePrice;

public interface SeatTypePriceRepository extends JpaRepository<SeatTypePrice, Long> {
    List<SeatTypePrice> findAllByPerformanceId(Long performanceId);

	Optional<SeatTypePrice> findByPerformanceIdAndSeatLabel(Long performanceId, String seatLabel);
}
