package com.a406.ddib.ticketing.domain.ticket.model.repository;

import com.a406.ddib.ticketing.domain.ticket.model.entity.Ticket;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface TicketRepository extends JpaRepository<Ticket, Long> {

    // 단건 락 조회
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from Ticket t where t.id = :id")
    Optional<Ticket> findByIdForUpdate(@Param("id") Long id);

    // 다건 락 조회 - 교환 로직에서 사용
    // 여러 ID를 한 번에 조회하면서 동시에 락
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from Ticket t where t.id in :ids order by t.id asc")
    List<Ticket> findAllByIdForUpdate(@Param("ids") List<Long> ids);

	boolean existsByPerformanceIdAndSeatId(Long performanceId, Long seatId);
}
