package com.a406.ddib.payment.global.outbox.event;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;

@Slf4j
public class OutboxEventTypeRegistry {

	private static final Map<String, OutboxEventType> REGISTRY = new ConcurrentHashMap<>();

	private OutboxEventTypeRegistry() {
	}

	public static void register(Class<? extends Enum<?>> enumClass) {
		if (!OutboxEventType.class.isAssignableFrom(enumClass)) {
			throw new IllegalArgumentException(
				enumClass.getName() + "은(는) OutboxEventType을 구현해야 합니다."
			);
		}

		for (Enum<?> enumConstant : enumClass.getEnumConstants()) {
			OutboxEventType eventType = (OutboxEventType) enumConstant;
			String code = eventType.code();

			OutboxEventType existing = REGISTRY.get(code);
			if (existing != null) {
				throw new IllegalStateException(
					String.format("OutboxEventType code 충돌: code='%s'가 이미 '%s'에 등록되어 있습니다. 충돌 enum: '%s'",
						code, existing.getClass().getName(), enumClass.getName())
				);
			}

			REGISTRY.put(code, eventType);
			log.info("OutboxEventType 등록: code={}, enum={}", code, enumClass.getSimpleName());
		}
	}

	public static OutboxEventType resolve(String code) {
		OutboxEventType eventType = REGISTRY.get(code);
		if (eventType == null) {
			throw new IllegalArgumentException("등록되지 않은 OutboxEventType: " + code);
		}
		return eventType;
	}

	public static boolean contains(String code) {
		return REGISTRY.containsKey(code);
	}

	public static void clear() {
		REGISTRY.clear();
	}

	public static int size() {
		return REGISTRY.size();
	}
}
