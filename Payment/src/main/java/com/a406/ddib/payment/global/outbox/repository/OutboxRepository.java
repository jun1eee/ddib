package com.a406.ddib.payment.global.outbox.repository;

import com.a406.ddib.payment.global.outbox.OutboxStatus;
import com.a406.ddib.payment.global.outbox.entity.Outbox;
import java.time.Instant;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface OutboxRepository extends JpaRepository<Outbox, Long> {

	@Query("""
		SELECT o.id FROM Outbox o
		WHERE o.status = :pendingStatus
		   OR (o.status = :processingStatus AND o.claimedAt < :expiredTime)
		ORDER BY o.createdAt ASC
		""")
	List<Long> findClaimCandidateIds(
		@Param("pendingStatus") OutboxStatus pendingStatus,
		@Param("processingStatus") OutboxStatus processingStatus,
		@Param("expiredTime") Instant expiredTime,
		Pageable pageable
	);

	@Modifying
	@Query("""
		UPDATE Outbox o
		SET o.status = :processingStatus,
		    o.claimedBy = :instanceId,
		    o.claimedAt = :now
		WHERE o.id IN :ids
		  AND (
		    o.status = :pendingStatus
		    OR (o.status = :processingStatus AND o.claimedAt < :expiredTime)
		  )
		""")
	int claimByIds(
		@Param("ids") List<Long> ids,
		@Param("instanceId") String instanceId,
		@Param("now") Instant now,
		@Param("expiredTime") Instant expiredTime,
		@Param("pendingStatus") OutboxStatus pendingStatus,
		@Param("processingStatus") OutboxStatus processingStatus
	);

	@Query("""
		SELECT o FROM Outbox o
		WHERE o.id IN :ids
		  AND o.status = :processingStatus
		  AND o.claimedBy = :instanceId
		ORDER BY o.createdAt ASC
		""")
	List<Outbox> findClaimedEvents(
		@Param("ids") List<Long> ids,
		@Param("instanceId") String instanceId,
		@Param("processingStatus") OutboxStatus processingStatus
	);

	@Modifying
	@Query("""
		DELETE FROM Outbox o
		WHERE o.status = :sentStatus AND o.sentAt < :threshold
		""")
	int deleteSentEventsBefore(
		@Param("threshold") Instant threshold,
		@Param("sentStatus") OutboxStatus sentStatus
	);

	@Query("SELECT COUNT(o) FROM Outbox o WHERE o.status = :status")
	long countByStatus(@Param("status") OutboxStatus status);
}
