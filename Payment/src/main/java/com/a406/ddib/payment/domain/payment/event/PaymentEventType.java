package com.a406.ddib.payment.domain.payment.event;

import com.a406.ddib.payment.global.outbox.event.OutboxEventType;

public enum PaymentEventType implements OutboxEventType {
	SUCCEEDED,
	FAILED,
	INVALIDATED,
	EXPIRED,
	CANCELED;

	@Override
	public String code() {
		return name();
	}
}
