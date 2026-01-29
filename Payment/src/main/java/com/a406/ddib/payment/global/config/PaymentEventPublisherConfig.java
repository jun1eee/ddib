package com.a406.ddib.payment.global.config;

import com.a406.ddib.payment.domain.outbox.PaymentOutboxEventPublisher;
import com.a406.ddib.payment.domain.outbox.PaymentTopicConfig;
import com.a406.ddib.payment.domain.payment.event.NoOpPaymentEventPublisher;
import com.a406.ddib.payment.domain.payment.event.PaymentEventPublisher;
import com.a406.ddib.payment.global.outbox.repository.OutboxRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class PaymentEventPublisherConfig {

	@Bean
	@ConditionalOnProperty(name = "outbox.enabled", havingValue = "true", matchIfMissing = true)
	public PaymentEventPublisher outboxPaymentEventPublisher(
		OutboxRepository outboxRepository,
		ObjectMapper objectMapper,
		PaymentTopicConfig topicConfig,
		Clock clock
	) {
		return new PaymentOutboxEventPublisher(outboxRepository, objectMapper, clock, topicConfig);
	}

	@Bean
	@ConditionalOnProperty(name = "outbox.enabled", havingValue = "false")
	public PaymentEventPublisher noOpPaymentEventPublisher() {
		return new NoOpPaymentEventPublisher();
	}
}
