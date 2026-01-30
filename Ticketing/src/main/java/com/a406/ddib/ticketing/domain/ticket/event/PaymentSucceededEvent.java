package com.a406.ddib.ticketing.domain.ticket.event;

import java.time.Instant;
import java.util.List;

public record PaymentSucceededEvent(
	String eventId,
	String eventType,
	Instant occurredAt,
	String traceId,
	String orderId,
	Long paymentId,
	String paymentKey,
	Long userId,
	String tokenId,
	Long performanceId,
	Long optionId,
	List<String> seatIds,
	int amount,
	String method
) {
}
