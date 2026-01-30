package com.a406.ddib.ticketing.global.event;

import com.a406.ddib.ticketing.global.model.entity.BaseTimeEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "processed_event", uniqueConstraints = {
	@UniqueConstraint(name = "uk_processed_event_key", columnNames = "event_key")
})
public class ProcessedEvent extends BaseTimeEntity {

	@Id
	@GeneratedValue(strategy = GenerationType.IDENTITY)
	@Column(name = "processed_event_id")
	private Long id;

	@Column(name = "event_key", nullable = false, length = 100)
	private String eventKey;

	@Column(name = "event_type", nullable = false, length = 50)
	private String eventType;

	@Column(name = "processed_at", nullable = false)
	private Instant processedAt;

	private ProcessedEvent(String eventKey, String eventType, Instant processedAt) {
		this.eventKey = eventKey;
		this.eventType = eventType;
		this.processedAt = processedAt;
	}

	public static ProcessedEvent of(String eventKey, String eventType, Instant processedAt) {
		return new ProcessedEvent(eventKey, eventType, processedAt);
	}
}
