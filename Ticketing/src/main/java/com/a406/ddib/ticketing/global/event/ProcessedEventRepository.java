package com.a406.ddib.ticketing.global.event;

import org.springframework.data.jpa.repository.JpaRepository;

public interface ProcessedEventRepository extends JpaRepository<ProcessedEvent, Long> {
	boolean existsByEventKey(String eventKey);
}
