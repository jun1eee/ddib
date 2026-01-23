package com.a406.ddib.ticketing.domain.performance.model.repository;

import com.a406.ddib.ticketing.domain.performance.model.entity.Performance;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

public interface PerformanceRepository extends JpaRepository<Performance, Long> {

    // 예매 가능: bookingStartDate <= now <= bookingEndDate
    @Query("SELECT p FROM Performance p WHERE p.bookingStartDate <= :now AND p.bookingEndDate >= :now")
    List<Performance> findAvailablePerformances(@Param("now") LocalDateTime now);

    // 오픈 예정: now < bookingStartDate
    @Query("SELECT p FROM Performance p WHERE p.bookingStartDate > :now")
    List<Performance> findOpeningSoonPerformances(@Param("now") LocalDateTime now);

    // 종료된 공연: now > endDate
    @Query("SELECT p FROM Performance p WHERE p.endDate < :today")
    List<Performance> findEndedPerformances(@Param("today") LocalDate today);
}
