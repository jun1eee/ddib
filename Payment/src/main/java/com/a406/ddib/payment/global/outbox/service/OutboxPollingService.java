package com.a406.ddib.payment.global.outbox.service;

import com.a406.ddib.payment.global.outbox.OutboxStatus;
import com.a406.ddib.payment.global.outbox.config.OutboxProperties;
import com.a406.ddib.payment.global.outbox.entity.Outbox;
import com.a406.ddib.payment.global.outbox.repository.OutboxRepository;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.header.Headers;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Slf4j
@Service
@ConditionalOnProperty(name = "outbox.enabled", havingValue = "true", matchIfMissing = true)
public class OutboxPollingService {

	private static final int SEND_TIMEOUT_SECONDS = 5;

	private final OutboxRepository outboxRepository;
	private final KafkaTemplate<String, String> kafkaTemplate;
	private final MeterRegistry meterRegistry;
	private final OutboxProperties properties;
	private final Clock clock;
	private final String instanceId;
	private final TransactionTemplate claimTx;
	private final TransactionTemplate updateTx;

	public OutboxPollingService(
		OutboxRepository outboxRepository,
		KafkaTemplate<String, String> kafkaTemplate,
		MeterRegistry meterRegistry,
		OutboxProperties properties,
		PlatformTransactionManager transactionManager,
		Clock clock
	) {
		this.outboxRepository = outboxRepository;
		this.kafkaTemplate = kafkaTemplate;
		this.meterRegistry = meterRegistry;
		this.properties = properties;
		this.clock = clock;
		this.instanceId = UUID.randomUUID().toString();
		this.claimTx = new TransactionTemplate(transactionManager);
		this.updateTx = new TransactionTemplate(transactionManager);
		this.updateTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

		log.info("OutboxPollingService 초기화: instanceId={}, batchSize={}, maxRetryCount={}",
			instanceId, properties.getBatchSize(), properties.getMaxRetryCount());
	}

	@Scheduled(fixedDelayString = "${outbox.polling-interval-ms:1000}")
	public void processOutbox() {
		try {
			processClaimedEvents();
		} catch (Exception e) {
			log.error("Outbox 처리 중 오류 발생", e);
		}
	}

	public void processClaimedEvents() {
		ClaimBatch batch = claimTx.execute(status -> claimBatchIdsInternal());
		if (batch == null) {
			return;
		}
		if (batch.ids().isEmpty()) {
			return;
		}

		List<Outbox> claimedEvents = outboxRepository.findClaimedEvents(
			batch.ids(),
			instanceId,
			OutboxStatus.PROCESSING
		);

		for (Outbox outbox : claimedEvents) {
			processEvent(outbox);
		}
	}

	private ClaimBatch claimBatchIdsInternal() {
		Instant now = Instant.now(clock);
		Instant expiredTime = now.minus(Duration.ofMinutes(properties.getClaimExpiryMinutes()));

		List<Long> ids = outboxRepository.findClaimCandidateIds(
			OutboxStatus.PENDING,
			OutboxStatus.PROCESSING,
			expiredTime,
			PageRequest.of(0, properties.getBatchSize())
		);

		if (ids.isEmpty()) {
			return new ClaimBatch(now, List.of());
		}

		int claimedCount = outboxRepository.claimByIds(
			ids,
			instanceId,
			now,
			expiredTime,
			OutboxStatus.PENDING,
			OutboxStatus.PROCESSING
		);

		if (claimedCount == 0) {
			return new ClaimBatch(now, List.of());
		}

		log.debug("Outbox claim 완료: instanceId={}, count={}", instanceId, claimedCount);
		return new ClaimBatch(now, ids);
	}

	private void processEvent(Outbox outbox) {
		try {
			ProducerRecord<String, String> record = createProducerRecord(outbox);

			CompletableFuture<SendResult<String, String>> future = kafkaTemplate.send(record);
			future.get(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS);

			markSent(outbox.getId());

		} catch (Exception e) {
			handleSendFailure(outbox, e);
		}
	}

	private ProducerRecord<String, String> createProducerRecord(Outbox outbox) {
		Headers headers = new RecordHeaders();
		addHeader(headers, "eventId", outbox.getEventId());
		addHeader(headers, "eventType", outbox.getEventType().code());
		addHeader(headers, "traceId", outbox.getTraceId());
		addHeader(headers, "occurredAt", outbox.getCreatedAt().toString());

		return new ProducerRecord<>(
			outbox.getTopic(),
			null,
			outbox.getAggregateId(),
			outbox.getPayload(),
			headers
		);
	}

	private void addHeader(Headers headers, String key, String value) {
		if (value != null) {
			headers.add(key, value.getBytes(StandardCharsets.UTF_8));
		}
	}

	private void handleSendFailure(Outbox outbox, Exception e) {
		log.warn("Kafka 전송 실패: eventId={}, error={}", outbox.getEventId(), e.getMessage());
		markFailed(outbox.getId(), e.getMessage());
	}

	@Scheduled(cron = "${outbox.cleanup-cron:0 0 3 * * ?}")
	@Transactional
	public void cleanupSentEvents() {
		Instant threshold = Instant.now(clock).minus(Duration.ofHours(properties.getRetentionHours()));
		int deleted = outboxRepository.deleteSentEventsBefore(threshold, OutboxStatus.SENT);
		log.info("Outbox 정리 완료: deletedCount={}", deleted);
		meterRegistry.counter("outbox.cleanup.deleted").increment(deleted);
	}

	public long getPendingCount() {
		return outboxRepository.countByStatus(OutboxStatus.PENDING);
	}

	public long getFailedCount() {
		return outboxRepository.countByStatus(OutboxStatus.FAILED);
	}

	public void markSent(Long outboxId) {
		updateTx.execute(status -> {
			outboxRepository.findById(outboxId).ifPresent(outbox -> {
				outbox.markSent(Instant.now(clock));
				outboxRepository.save(outbox);
				meterRegistry.counter("outbox.sent", "eventType", outbox.getEventType().code()).increment();
				log.debug("Kafka 전송 성공: eventId={}, topic={}", outbox.getEventId(), outbox.getTopic());
			});
			return null;
		});
	}

	public void markFailed(Long outboxId, String errorMessage) {
		updateTx.execute(status -> {
			outboxRepository.findById(outboxId).ifPresent(outbox -> {
				outbox.incrementRetry(errorMessage);
				if (outbox.isMaxRetryExceeded(properties.getMaxRetryCount())) {
					outbox.markFailed();
					log.error("Outbox 최대 재시도 초과: eventId={}, retryCount={}",
						outbox.getEventId(), outbox.getRetryCount());
					meterRegistry.counter("outbox.failed", "eventType", outbox.getEventType().code()).increment();
				} else {
					meterRegistry.counter("outbox.retry", "eventType", outbox.getEventType().code()).increment();
				}
				outboxRepository.save(outbox);
			});
			return null;
		});
	}

	public record ClaimBatch(Instant claimedAt, List<Long> ids) {
	}
}
