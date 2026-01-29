package com.a406.ddib.payment.global.outbox.event;

import java.time.Instant;

public record OutboxEvent(
	String eventId,
	OutboxEventType eventType,
	String aggregateId,
	String payload,
	String topic,
	Instant occurredAt,
	String traceId
) {
	public String eventTypeCode() {
		return eventType.code();
	}
}
