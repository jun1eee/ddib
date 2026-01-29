package com.a406.ddib.payment.domain.payment.event;

import com.a406.ddib.payment.domain.payment.entity.Payment;
import com.a406.ddib.payment.domain.payment.exception.PaymentErrorCode;
import com.a406.ddib.payment.domain.payment.exception.PaymentException;
import com.a406.ddib.payment.domain.payment.repository.PaymentRepository;
import com.a406.ddib.payment.global.event.ProcessedEvent;
import com.a406.ddib.payment.global.event.ProcessedEventRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Slf4j
@Component
@RequiredArgsConstructor
public class TicketSwappedEventConsumer {

	private static final String EVENT_TYPE = "TICKET_SWAPPED";

	private final ObjectMapper objectMapper;
	private final PaymentRepository paymentRepository;
	private final ProcessedEventRepository processedEventRepository;
	private final Clock clock;

	@KafkaListener(
		topics = "${payment.events.ticket-swapped-topic:ticket.swapped}",
		groupId = "${payment.events.ticket-swapped-group:payment}"
	)
	@Transactional
	public void handleTicketSwapped(String message) {
		TicketSwappedEvent event = parseEvent(message);
		validateEvent(event);

		String eventKey = resolveEventKey(event);
		if (processedEventRepository.existsByEventKey(eventKey)) {
			log.info("TICKET_SWAPPED already processed: eventKey={}", eventKey);
			return;
		}

		applySeatSwaps(event.mappings());
		processedEventRepository.save(
			ProcessedEvent.of(eventKey, EVENT_TYPE, Instant.now(clock))
		);

		log.info("TICKET_SWAPPED processed: eventKey={}, mappings={}", eventKey, event.mappings().size());
	}

	private TicketSwappedEvent parseEvent(String message) {
		try {
			return objectMapper.readValue(message, TicketSwappedEvent.class);
		} catch (JsonProcessingException e) {
			log.error("TICKET_SWAPPED parse failed: {}", message, e);
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
	}

	private void validateEvent(TicketSwappedEvent event) {
		if (event == null || event.mappings() == null || event.mappings().isEmpty()) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		if (event.eventType() != null && !EVENT_TYPE.equals(event.eventType())) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
	}

	private String resolveEventKey(TicketSwappedEvent event) {
		if (event.eventId() != null && !event.eventId().isBlank()) {
			return event.eventId();
		}
		if (event.swapId() != null && !event.swapId().isBlank()) {
			return "swap:" + event.swapId();
		}
		throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
	}

	private void applySeatSwaps(List<TicketSwappedEvent.Mapping> mappings) {
		for (TicketSwappedEvent.Mapping mapping : mappings) {
			Payment fromPayment = paymentRepository.findById(mapping.fromPaymentId())
				.orElseThrow(() -> new PaymentException(PaymentErrorCode.ORDER_NOT_FOUND));
			Payment toPayment = paymentRepository.findById(mapping.toPaymentId())
				.orElseThrow(() -> new PaymentException(PaymentErrorCode.ORDER_NOT_FOUND));

			fromPayment.swapSeatId(mapping.fromSeatId(), mapping.toSeatId());
			toPayment.swapSeatId(mapping.toSeatId(), mapping.fromSeatId());

			paymentRepository.save(fromPayment);
			paymentRepository.save(toPayment);
		}
	}
}
