package com.a406.ddib.payment.global.event;

import org.springframework.data.jpa.repository.JpaRepository;

public interface ProcessedEventRepository extends JpaRepository<ProcessedEvent, Long> {
	boolean existsByEventKey(String eventKey);
}
