package com.a406.ddib.payment.domain.payment.event;

import java.time.Instant;
import java.util.List;

public record TicketSwappedEvent(
	String eventId,
	String eventType,
	Instant occurredAt,
	String traceId,
	String swapId,
	Long performanceId,
	Long optionId,
	List<Mapping> mappings
) {
	public record Mapping(
		Long fromPaymentId,
		Long toPaymentId,
		Long fromUserId,
		Long toUserId,
		String fromSeatId,
		String toSeatId
	) {
	}
}
