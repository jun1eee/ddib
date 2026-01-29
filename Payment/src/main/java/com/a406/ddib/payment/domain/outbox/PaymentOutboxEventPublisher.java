package com.a406.ddib.payment.domain.outbox;

import com.a406.ddib.payment.domain.payment.entity.Payment;
import com.a406.ddib.payment.domain.payment.event.PaymentCanceledEvent;
import com.a406.ddib.payment.domain.payment.event.PaymentEventPublisher;
import com.a406.ddib.payment.domain.payment.event.PaymentEventType;
import com.a406.ddib.payment.domain.payment.event.PaymentExpiredEvent;
import com.a406.ddib.payment.domain.payment.event.PaymentFailedEvent;
import com.a406.ddib.payment.domain.payment.event.PaymentInvalidatedEvent;
import com.a406.ddib.payment.domain.payment.event.PaymentInvalidatedReason;
import com.a406.ddib.payment.domain.payment.event.PaymentSucceededEvent;
import com.a406.ddib.payment.global.outbox.repository.OutboxRepository;
import com.a406.ddib.payment.global.outbox.service.AbstractOutboxEventPublisher;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import lombok.extern.slf4j.Slf4j;

@Slf4j
public class PaymentOutboxEventPublisher extends AbstractOutboxEventPublisher implements PaymentEventPublisher {

	private final PaymentTopicConfig topicConfig;

	public PaymentOutboxEventPublisher(
		OutboxRepository outboxRepository,
		ObjectMapper objectMapper,
		Clock clock,
		PaymentTopicConfig topicConfig
	) {
		super(outboxRepository, objectMapper, clock);
		this.topicConfig = topicConfig;
	}

	@Override
	public void publishPaymentSucceeded(Payment payment) {
		PaymentSucceededEvent event = PaymentSucceededEvent.from(
			payment, nextEventId(), now(), traceId()
		);
		saveOutbox(PaymentEventType.SUCCEEDED, payment.getOrderId(), event, topicConfig.getSucceededTopic());
	}

	@Override
	public void publishPaymentFailed(Payment payment, String reason) {
		PaymentFailedEvent event = PaymentFailedEvent.from(
			payment, reason, nextEventId(), now(), traceId()
		);
		saveOutbox(PaymentEventType.FAILED, payment.getOrderId(), event, topicConfig.getFailedTopic());
	}

	@Override
	public void publishPaymentInvalidated(Payment payment, PaymentInvalidatedReason reason) {
		PaymentInvalidatedEvent event = PaymentInvalidatedEvent.from(
			payment, reason, nextEventId(), now(), traceId()
		);
		saveOutbox(PaymentEventType.INVALIDATED, payment.getOrderId(), event, topicConfig.getInvalidatedTopic());
	}

	@Override
	public void publishPaymentExpired(Payment payment) {
		PaymentExpiredEvent event = PaymentExpiredEvent.from(
			payment, nextEventId(), now(), traceId()
		);
		saveOutbox(PaymentEventType.EXPIRED, payment.getOrderId(), event, topicConfig.getExpiredTopic());
	}

	@Override
	public void publishPaymentCanceled(Payment payment, String reason) {
		PaymentCanceledEvent event = PaymentCanceledEvent.from(
			payment, reason, nextEventId(), now(), traceId()
		);
		saveOutbox(PaymentEventType.CANCELED, payment.getOrderId(), event, topicConfig.getCanceledTopic());
	}
}
