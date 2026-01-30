package com.a406.ddib.ticketing.domain.ticket.event;

import com.a406.ddib.ticketing.domain.ticket.service.TicketIssueService;
import com.a406.ddib.ticketing.global.event.ProcessedEvent;
import com.a406.ddib.ticketing.global.event.ProcessedEventRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Slf4j
@Component
@RequiredArgsConstructor
public class PaymentSucceededEventConsumer {

	private static final String EVENT_TYPE = "PAYMENT_SUCCEEDED";

	private final ObjectMapper objectMapper;
	private final TicketIssueService ticketIssueService;
	private final ProcessedEventRepository processedEventRepository;
	private final Clock clock;

	@KafkaListener(
		topics = "${ticketing.events.payment-succeeded-topic:payment.succeeded}",
		groupId = "${ticketing.events.payment-succeeded-group:ticketing}"
	)
	@Transactional
	public void handlePaymentSucceeded(String message) {
		PaymentSucceededEvent event = parseEvent(message);
		validateEvent(event);

		String eventKey = resolveEventKey(event);
		if (processedEventRepository.existsByEventKey(eventKey)) {
			log.info("PAYMENT_SUCCEEDED already processed: eventKey={}", eventKey);
			return;
		}

		int issued = ticketIssueService.issueTickets(event);
		processedEventRepository.save(
			ProcessedEvent.of(eventKey, EVENT_TYPE, Instant.now(clock))
		);

		log.info("PAYMENT_SUCCEEDED processed: eventKey={}, issued={}", eventKey, issued);
	}

	private PaymentSucceededEvent parseEvent(String message) {
		try {
			return objectMapper.readValue(message, PaymentSucceededEvent.class);
		} catch (JsonProcessingException e) {
			log.error("PAYMENT_SUCCEEDED parse failed: {}", message, e);
			throw new IllegalArgumentException("Invalid payload");
		}
	}

	private void validateEvent(PaymentSucceededEvent event) {
		if (event == null || event.seatIds() == null || event.seatIds().isEmpty()) {
			throw new IllegalArgumentException("seatIds required");
		}
		if (event.eventType() != null && !EVENT_TYPE.equals(event.eventType())) {
			throw new IllegalArgumentException("eventType mismatch");
		}
	}

	private String resolveEventKey(PaymentSucceededEvent event) {
		if (event.eventId() != null && !event.eventId().isBlank()) {
			return event.eventId();
		}
		if (event.orderId() != null && !event.orderId().isBlank()) {
			return "order:" + event.orderId();
		}
		throw new IllegalArgumentException("eventId/orderId missing");
	}
}
