package com.a406.ddib.payment.global.outbox.service;

import com.a406.ddib.payment.global.outbox.entity.Outbox;
import com.a406.ddib.payment.global.outbox.event.OutboxEvent;
import com.a406.ddib.payment.global.outbox.event.OutboxEventType;
import com.a406.ddib.payment.global.outbox.repository.OutboxRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;

@Slf4j
public abstract class AbstractOutboxEventPublisher {

	private final OutboxRepository outboxRepository;
	private final ObjectMapper objectMapper;
	private final Clock clock;

	protected AbstractOutboxEventPublisher(
		OutboxRepository outboxRepository,
		ObjectMapper objectMapper,
		Clock clock
	) {
		this.outboxRepository = outboxRepository;
		this.objectMapper = objectMapper;
		this.clock = clock;
	}

	protected void saveOutbox(
		OutboxEventType eventType,
		String aggregateId,
		Object event,
		String topic
	) {
		String eventId = nextEventId();
		Instant occurredAt = Instant.now(clock);

		try {
			String payload = objectMapper.writeValueAsString(event);
			OutboxEvent outboxEvent = new OutboxEvent(
				eventId,
				eventType,
				aggregateId,
				payload,
				topic,
				occurredAt,
				traceId()
			);
			Outbox outbox = Outbox.from(outboxEvent);
			outboxRepository.save(outbox);
			log.debug("Outbox 저장 완료: eventId={}, type={}, aggregateId={}", eventId, eventType, aggregateId);
		} catch (JsonProcessingException e) {
			log.error("이벤트 직렬화 실패: eventType={}, aggregateId={}", eventType, aggregateId, e);
			throw new RuntimeException("이벤트 직렬화 실패", e);
		}
	}

	protected Instant now() {
		return Instant.now(clock);
	}

	protected String nextEventId() {
		return UUID.randomUUID().toString();
	}

	protected String traceId() {
		String traceId = MDC.get("traceId");
		if (traceId == null || traceId.isBlank()) {
			traceId = MDC.get("X-Trace-Id");
		}
		return traceId;
	}
}
