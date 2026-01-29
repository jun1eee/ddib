package com.a406.ddib.payment.global.outbox.event;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

@Converter
public class OutboxEventTypeConverter implements AttributeConverter<OutboxEventType, String> {

	@Override
	public String convertToDatabaseColumn(OutboxEventType attribute) {
		return attribute != null ? attribute.code() : null;
	}

	@Override
	public OutboxEventType convertToEntityAttribute(String dbData) {
		if (dbData == null) {
			return null;
		}
		return OutboxEventTypeRegistry.resolve(dbData);
	}
}
